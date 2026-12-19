import json
import os
import signal
import threading
import time
import uvicorn
from typing import List, Optional

from controller.display_gate import (
    DEFAULT_REFRESH_SECONDS,
    DEFAULT_TELEMETRY_REFRESH_SECONDS,
    DisplayGate,
)
from controller.enrichment import RouteEnricher
from controller.reference import AIRPORT, ReferenceResolver
from controller.state import SystemState
from controller.tracker import ContactTracker, DEFAULT_DISPLAY_HOLD_SECONDS
from data.aircraft_database import AircraftDatabase, DEFAULT_DB_URL
from data.flightaware import FlightAwareClient, LookupStatus, ReferenceLookup
from data.history import HistoryStore
from data.history_reports import HistoryReports
from data.map_tiles import DEFAULT_TILE_URL, TileCache
from data.network import NetworkStatus
from data.reference import ReferenceStore
from data.visits import home_codes
from data.openweathermap import OpenweathermapClient
from display.dev_display import DevDisplay
from utils.config import ConfigManager, SecondsSetting
from utils.logs import GetLiveLogFiles, GetLogger, SetLogLevel
from utils.paths import AIRCRAFT_DB_PATH, AIRCRAFT_DB_UPDATE_PATH, HISTORY_DB_PATH, MAP_TILE_DIR
from utils.utils import haversine, bearing
from utils.version import ReadCodeVersion
from models import (
    Aircraft,
    StateInformation,
    SystemStateSnapshot,
    UNKNOWN,
)


# Path to the readsb aircraft JSON feed.
AIRCRAFT_JSON_PATH = "/run/readsb/aircraft.json"

# Sleep intervals.
DEV_MODE_SLEEP=30
RPI_MODE_SLEEP=2

# How long a non-hardware thread will wait for the hardware loop to drain and
# flush before giving up on a clean shutdown.
SHUTDOWN_TIMEOUT_SECONDS = 10.0

class Controller:
    def __init__(self, configDir: str, devMode: bool = False):
        self.logger = GetLogger("Controller")
        self.devMode = devMode

        # What is running, and since when, for Settings > System.
        self.startedAt = time.time()
        self.codeVersion = ReadCodeVersion()

        # Initialize the core libraries.
        self.configManager = ConfigManager(configDir)

        # Logging comes up before the config file is read, so apply the
        # configured level now that we have one.
        SetLogLevel(self.configManager.Get("log_level", "INFO"))

        self.state = SystemState()
        self.tracker = ContactTracker(
            contact_gap_seconds=self.configManager.Get("history.contact_gap_seconds", 300),
            display_hold_seconds=self._display_hold_seconds(),
        )

        # Paced by one gate so the E-Ink and the split-flap change together.
        self.displayGate = DisplayGate()
        self._apply_display_settings()

        # Loaded in the background: half a million rows take a while on a Pi,
        # and lookups simply come back unknown until they are in.
        self.aircraftDB = AircraftDatabase(
            AIRCRAFT_DB_PATH,
            updatePath=AIRCRAFT_DB_UPDATE_PATH,
            url=self.configManager.Get("aircraft_database.url", DEFAULT_DB_URL),
            background=True,
        )
        self.flightAwareClient = FlightAwareClient(
            apiKey=self.configManager.Get("flightaware.api_key", ""),
            apiURL=self.configManager.Get("flightaware.url", ""),
            cacheTTL=self.configManager.Get("flightaware.cache_ttl", 3600),
        )
        self.weatherClient = OpenweathermapClient(
            api_key=self.configManager.Get("openweathermap.api_key", ""),
            api_url=self.configManager.Get("openweathermap.url", ""),
            weather_ttl=self.configManager.Get("openweathermap.cache_ttl", 3600),
        )

        # What the Pi is connected to, for Settings > Network.
        self.network = NetworkStatus()

        # The dashboard's map tiles, fetched once each and kept on the Pi.
        self.mapTiles = TileCache(MAP_TILE_DIR, url=self.configManager.Get("map.tile_url", DEFAULT_TILE_URL))

        # Persistence. Subscribes to the tracker rather than being called by
        # it — the tracker has no idea this exists.
        self.history = HistoryStore(
            db_path=HISTORY_DB_PATH,
            flush_seconds=self.configManager.Get("history.flush_seconds", 300),
            retention_days=self.configManager.Get("history.retention_days", 90),
            contacts_provider=lambda: self.tracker.contacts,
        )
        self.tracker.subscribe(self.history.handle_event)
        self.historyReports = HistoryReports(self.history)

        # Names behind the codes, kept in the same database. Opened after
        # HistoryStore, which sets aside a database from another schema version.
        self.referenceStore = ReferenceStore(HISTORY_DB_PATH)

        # Route lookups: once per visit, by callsign and then by registration.
        # Each answer also names both airports for the reference store.
        self.routeEnricher = RouteEnricher(self.flightAwareClient, self.tracker, reference=self.referenceStore)
        self.tracker.subscribe(self.routeEnricher.handle_event)

        # Airline and aircraft type names: once per code, on a thread of its own.
        self.referenceResolver = ReferenceResolver(self.flightAwareClient, self.referenceStore)
        self.tracker.subscribe(self.referenceResolver.handle_event)
        self.referenceResolver.Want(AIRPORT, self.configManager.Get("radar.home_airport", ""))

        # Shutdown coordination. Shutdown() can arrive from a signal handler,
        # FastAPI's shutdown event, or /api/shutdown, so it has to be
        # idempotent and safe from any thread.
        self._shutdown_lock = threading.RLock()
        self._shutdown_requested = False
        self._finalized = False
        self._shutdown_complete = threading.Event()
        self._wake = threading.Event()
        self._hardware_thread = None

        # Display drivers.
        # Use DevDisplay when running without hardware.
        # This allows us to run on non-Raspberry Pi hardware.
        if self.devMode:
            self.logger.info("Running in development mode...")
            self._devDisplay = DevDisplay(mode="E-Ink")
            self.eink = self._devDisplay
            self.splitflap = self._devDisplay
        else:
            from display.eink_display import EInkDisplay
            from display.splitflap_display import SplitFlapDisplay
            self._devDisplay = None
            self.eink = EInkDisplay(self.configManager)
            self.splitflap = SplitFlapDisplay(self.configManager)

    def Start(self) -> None:
        """
        Starts the FastAPI web server and the hardware monitoring thread.

        The web server runs in a daemon thread so that when the main
        thread (hardware loop) exits, the process shuts down cleanly.
        """
        self.logger.info("Starting Airspace Monitor controller...")

        # Hand the API's routes a reference to this controller.
        import controller.api
        controller.api.AttachController(self)

        self._install_signal_handlers()

        # Airline and aircraft type lookups run beside the hardware loop.
        self.referenceResolver.Start()

        # Start the FastAPI server in a background daemon thread.
        web_thread = threading.Thread(target=self._start_webserver, daemon=True)
        web_thread.start()

        # Run the hardware loop on the main thread.
        # This blocks forever until systemRunning is set to False.
        self._hardware_loop()

    def _install_signal_handlers(self) -> None:
        """
        Routes SIGTERM and SIGINT into the same clean shutdown path.

        systemctl restart sends SIGTERM, so this covers both the systemd path
        and our own /api/restart-service button. The handler only asks for
        shutdown — the hardware loop does the actual flush on its own thread,
        which keeps us out of SQLite reentrancy.
        """
        def handler(signum, _frame):
            self.logger.info(f"Received signal {signum}. Shutting down...")
            self.Shutdown()

        for sig in (signal.SIGTERM, signal.SIGINT):
            try:
                signal.signal(sig, handler)
            except (ValueError, OSError, AttributeError) as e:
                # Not the main thread, or the platform lacks the signal.
                self.logger.warning(f"Could not install handler for signal {sig}: {e}")

    def _start_webserver(self) -> None:
        """Runs the FastAPI/Uvicorn server on port 8000."""
        self.logger.info("Starting web server on 0.0.0.0:8000...")
        import controller.api
        uvicorn.run(controller.api.app, host="0.0.0.0", port=8000, log_level="warning")

    def _hardware_loop(self) -> None:
        """
        Continuously polls dump1090 for aircraft data, enriches it,
        advances the contact tracker, and pushes to the active display.
        """
        self.logger.info("Hardware loop started.")
        self._hardware_thread = threading.current_thread()
        self.state.system_running = True

        while self.state.system_running:
            try:
                # Read the list of aircraft detected in the current area.
                aircraft_list = self._read_aircraft() if not self.devMode else self._read_aircraft_dev()

                # Use the local DB to get other aircraft information.
                for ac in aircraft_list:
                    if ac.type == UNKNOWN:
                        info = self.aircraftDB.GetAircraftInfo(ac.hex)
                        ac.type = info.get("type", UNKNOWN)
                        ac.reg = info.get("reg", UNKNOWN)

                # Pick up display timing changed from the dashboard.
                self._apply_display_settings()

                # Advance the air picture. This opens and closes contacts and
                # dispatches events to HistoryStore and the RouteEnricher,
                # which is where route lookups are triggered.
                self.tracker.update(aircraft_list)
                self.state.last_update = self.tracker.last_update

                # Housekeeping: backstop flush and the daily retention pass.
                # Two timestamp comparisons unless something is actually due.
                self.history.Tick()
                # Saves any airport, airline or type learned since the last
                # cycle; nothing at all once they are all known.
                self.referenceStore.Tick()
                
                # Push to the active display, at the pace the gate allows.
                self._push_to_display(self.displayGate.select(self.tracker.current_display_target))

                # Figure out our sleep time.
                # Sleep for longer in dev mode versus regular hardware run.
                sleepTime = DEV_MODE_SLEEP if self.devMode else RPI_MODE_SLEEP

                # Event.wait rather than time.sleep so a shutdown request does
                # not have to sit through a full dev-mode cycle.
                if self._wake.wait(sleepTime):
                    self._wake.clear()

            except Exception as e:
                self.logger.error(f"Hardware loop error: {e}")
                if self._wake.wait(5):
                    self._wake.clear()

        self.logger.info("Hardware loop stopped.")

        # The loop owns the database connection, so it also owns the final
        # flush. Every other shutdown route just asks and waits.
        self._finalize()

    def _display_hold_seconds(self) -> float:
        return SecondsSetting(self.configManager.Get("display.hold_seconds"), DEFAULT_DISPLAY_HOLD_SECONDS)
        
    def _apply_display_settings(self) -> None:
        """
        Copies the display timing out of config.json. Runs every cycle, so a
        change saved from the dashboard takes effect without a restart.
        """
        self.tracker.display_hold_seconds = self._display_hold_seconds()
        self.displayGate.refresh_seconds = SecondsSetting(
            self.configManager.Get("display.refresh_seconds"), DEFAULT_REFRESH_SECONDS)
        self.displayGate.telemetry_refresh_seconds = SecondsSetting(
            self.configManager.Get("display.telemetry_refresh_seconds"), DEFAULT_TELEMETRY_REFRESH_SECONDS)

    def _read_aircraft(self) -> List[Aircraft]:
        """
        Reads /run/readsb/aircraft.json, parses it, calculates
        distance/bearing from home, and filters to aircraft within range.

        Returns a normalised list of aircraft dicts.
        """
        try:
            with open(AIRCRAFT_JSON_PATH, 'r') as f:
                data = json.load(f)
        except FileNotFoundError:
            self.state.readsb_connected = False
            return []
        except Exception as e:
            self.logger.error(f"Error reading aircraft.json: {e}")
            self.state.readsb_connected = False
            return []

        self.state.readsb_connected = True

        home_lat = self.configManager.Get("radar.home_lat", 0.0)
        home_lon = self.configManager.Get("radar.home_lon", 0.0)
        max_range = self.configManager.Get("radar.max_range_nm", 50)

        aircraft_list = []
        for ac in data.get("aircraft", []):
            lat = ac.get("lat")
            lon = ac.get("lon")

            # Skip aircraft without position data — we can't calculate distance.
            if lat is None or lon is None:
                continue

            dist = haversine(home_lat, home_lon, lat, lon)
            bear = bearing(home_lat, home_lon, lat, lon)

            # Filter to aircraft within our configured radar range.
            if dist > max_range:
                continue

            # Normalise the raw dump1090 fields into our standard shape.
            flight_raw = ac.get("flight", "").strip()
            aircraft_list.append(Aircraft(
                hex=ac.get("hex", "").strip().lower(),
                flight=flight_raw if flight_raw else UNKNOWN,
                altitude=ac.get("alt_baro", 0) or 0,
                speed=ac.get("gs", 0) or 0,
                heading=ac.get("track", 0) or 0,
                lat=lat,
                lon=lon,
                distance=round(dist, 1),
                bearing=bear,
                origin=UNKNOWN,
                destination=UNKNOWN,
                type=UNKNOWN,
                reg=UNKNOWN,
            ))

        # Sort by distance so closest is first.
        aircraft_list.sort(key=lambda x: x.distance)
        return aircraft_list

    def _read_aircraft_dev(self) -> List[Aircraft]:
        """
        Development mode simulation.
        Queries FlightAware API for nearby flights instead of
        relying on local radio hardware.

        Returns a normalised list of aircraft dicts.
        """
        home_lat = self.configManager.Get("radar.home_lat", 0.0)
        home_lon = self.configManager.Get("radar.home_lon", 0.0)
        max_range = self.configManager.Get("radar.max_range_nm", 50)

        # DEBUG, not INFO: this fired on every single cycle and was the single
        # largest contributor to the log write stream in dev mode.
        self.logger.debug(f"Simulating radar sweep via FlightAware ({max_range} NM)...")
        raw_flights = self.flightAwareClient.GetNearbyFlights(home_lat, home_lon, max_range)

        aircraft_list = []
        for ac in raw_flights:
            # FlightAware search API returns positional data inside 'last_position' or root depending on the endpoint
            pos = ac.get("last_position", {})
            lat = pos.get("latitude") if pos else ac.get("latitude")
            lon = pos.get("longitude") if pos else ac.get("longitude")

            if lat is None or lon is None:
                continue

            dist = haversine(home_lat, home_lon, lat, lon)
            bear = bearing(home_lat, home_lon, lat, lon)

            if dist > max_range:
                continue

            ident = ac.get("ident", "").strip()
            if not ident:
                ident = ac.get("registration", "").strip()

            # AeroAPI altitude is often returned in 100s of feet (FL)
            alt_raw = pos.get("altitude") if pos else ac.get("altitude")
            alt = (alt_raw * 100) if alt_raw else 0

            spd_raw = pos.get("groundspeed") if pos else ac.get("groundspeed")
            hdg_raw = pos.get("heading") if pos else ac.get("heading")

            aircraft_list.append(Aircraft(
                hex=ac.get("hexid", "").strip().lower(),
                flight=ident if ident else UNKNOWN,
                altitude=alt,
                speed=spd_raw or 0,
                heading=hdg_raw or 0,
                lat=lat,
                lon=lon,
                distance=round(dist, 1),
                bearing=bear,
                origin=UNKNOWN,
                destination=UNKNOWN,
                type=ac.get("aircraft_type", UNKNOWN),
                reg=ac.get("registration", UNKNOWN),
            ))

        aircraft_list.sort(key=lambda x: x.distance)
        self.state.readsb_connected = True
        return aircraft_list

    def _push_to_display(self, aircraft: Optional[Aircraft]) -> None:
        """
        Sends the current aircraft to the active display driver.
        """
        mode = self.state.display_mode
        driver = self.eink if mode == "E-Ink" else self.splitflap

        if aircraft is None:
            # Fetch the weather information.
            home_lat = self.configManager.Get("radar.home_lat", 0.0)
            home_lon = self.configManager.Get("radar.home_lon", 0.0)
            forecast = self.weatherClient.get_forecast(home_lat, home_lon)

            # Pass bundle information to write no flight.
            # daily_seen/total_seen come from HistoryStore's cached counters,
            # never a live SQL query — this runs on every hardware cycle.
            state_info = StateInformation(
                readsb_connected=self.state.readsb_connected,
                range=self.configManager.Get("radar.max_range_nm", 50),
                uptime=self.state.uptime,
                daily_seen=self.history.daily_seen,
                total_seen=self.history.total_seen
            )
            driver.write_no_flight(state_info, forecast)
            return

        driver.write_flight_data(aircraft)

    def GetAircraft(self) -> List[Aircraft]:
        """Returns all aircraft currently tracked (for the dashboard)."""
        return self.tracker.all_aircraft

    def GetState(self) -> dict:
        """
        Returns a snapshot of the full system state.

        Composed here rather than in SystemState: the system half and the
        aircraft half now live in two different objects, and this is the only
        place that knows about both. The wire shape is unchanged.
        """
        system = self.state.snapshot()
        snapshot = SystemStateSnapshot(
            systemRunning=system["systemRunning"],
            displayMode=system["displayMode"],
            currentAircraft=self.tracker.current_display_target,
            closestAircraft=self.tracker.closest_aircraft,
            aircraftCount=self.tracker.aircraft_count,
            lastUpdate=system["lastUpdate"],
            readsbConnected=system["readsbConnected"],
        )
        return snapshot.model_dump()

    def GetHistoryContacts(self, before=None, before_id=None, limit: int = 50) -> dict:
        """Recent completed contacts, newest first, keyset-paginated."""
        return self.history.GetContacts(before=before, before_id=before_id, limit=limit)

    def ResolveAirport(self, icao: str):
        """
        An airport by ICAO code: from the reference store when it has been
        seen, else straight from FlightAware, which then fills the store.
        Returns the ReferenceLookup. Called from API threads, never the
        hardware loop.
        """
        known = self.referenceStore.AirportByIcao(icao)
        if known is not None:
            return ReferenceLookup(LookupStatus.FOUND, known)
        result = self.flightAwareClient.LookupAirport(icao)
        if result.status is LookupStatus.FOUND:
            self.referenceStore.NoteAirport(result.record)
        return result

    def HomeCodes(self):
        """Every code a contact might carry for the home airport (data/visits.py home_codes)."""
        icao = self.configManager.Get("radar.home_airport", "")
        airport = self.referenceStore.AirportByIcao(icao) if icao else None
        return home_codes(icao, airport.code if airport else None)

    def GetHistoryDays(self, count: int) -> list:
        """Contacts and aircraft per local day for the last `count` days, oldest first."""
        return self.history.GetDays(count, live=self.tracker.contacts)

    def GetDayContacts(self, day) -> list:
        """Every visit that started on a local date, open ones included."""
        return self.history.GetDayContacts(day, live=self.tracker.contacts, home=self.HomeCodes())

    def GetAircraftVisits(self, hex_code: str, limit: int) -> dict:
        """One airframe's visits, newest first, with the total held."""
        return self.history.GetAircraftVisits(hex_code, limit, live=self.tracker.contacts, home=self.HomeCodes())

    def SplitFlap(self):
        """The split-flap display, or None in development mode, where DevDisplay stands in for it."""
        return None if self.devMode else self.splitflap

    def ReconfigureSplitFlap(self) -> None:
        """
        Rebuilds the split-flap driver from the saved config, off the caller's
        thread: closing the serial port waits for the driver's I/O thread.
        """
        display = self.SplitFlap()
        if display is None:
            return
        threading.Thread(target=display.Reconfigure, name="splitflap-reconfigure", daemon=True).start()

    def GetSystemInfo(self) -> dict:
        """Code version, start time, the aircraft database in use, and the log and history sizes."""
        def size(paths):
            total = 0
            for path in paths:
                try:
                    total += os.path.getsize(path)
                except OSError:
                    pass
            return total

        return {
            "version": self.codeVersion,
            "started_at": self.startedAt,
            "aircraft_db": self.aircraftDB.Info(),
            "live_log_bytes": size(GetLiveLogFiles()),
            # The WAL holds recent writes until a checkpoint folds them in.
            "history_db_bytes": size([HISTORY_DB_PATH, HISTORY_DB_PATH + "-wal"]),
        }

    def _report(self, name: str, *args, **kwargs):
        """One of HistoryReports' aggregates, with the open contacts and home airport filled in."""
        return getattr(self.historyReports, name)(*args, live=self.tracker.contacts, home=self.HomeCodes(), **kwargs)

    def GetHistorySummary(self, range_key: str) -> dict:
        return self._report("Summary", range_key)

    def GetHistorySeries(self, range_key: str) -> dict:
        return self._report("Series", range_key)

    def GetHistoryBreakdown(self, range_key: str) -> dict:
        return self._report("Breakdown", range_key, max_range_nm=self.configManager.Get("radar.max_range_nm", 50))

    def GetHistoryHeatmap(self, days: int) -> dict:
        return self._report("Heatmap", days)

    def GetOperators(self, range_key: str) -> dict:
        return self._report("Operators", range_key)

    def GetRegulars(self, days: int, per_operator: int, limit: int) -> list:
        return self._report("Regulars", days, per_operator, limit)

    def GetRareTypes(self, days: int, max_visits: int, limit: int) -> list:
        return self._report("RareTypes", days, max_visits, limit)

    def GetHistoryStats(self, range_key: str = "today") -> dict:
        """Aggregate history stats for a time range, computed in SQL."""
        stats = self.history.GetStats(range_key)
        stats["distinct_aircraft_ever"] = self.history.distinct_aircraft_ever
        return stats

    def ToggleDisplayMode(self) -> str:
        """Switches between E-Ink and Split-Flap. Returns the new mode."""
        new_mode = self.state.toggle_display_mode()
        self.logger.info(f"Display mode switched to {new_mode}.")

        # If running in no-display mode, tell the dev display which display to act as.
        if self._devDisplay is not None:
            self._devDisplay.set_mode(new_mode)

        return new_mode

    def Shutdown(self, timeout: float = SHUTDOWN_TIMEOUT_SECONDS) -> None:
        """
        Gracefully shuts down the hardware loop and flushes open contacts.

        Idempotent, and safe to call from any thread. The actual flush always
        happens on the hardware thread — SQLite connections are thread-affine,
        and a signal handler finalising inline could re-enter the writer
        mid-statement. Callers from other threads wait for the drain instead.
        """
        with self._shutdown_lock:
            already_requested = self._shutdown_requested
            self._shutdown_requested = True

        if not already_requested:
            self.logger.info("Shutdown requested.")

        self.state.system_running = False
        self._wake.set()

        # The hardware loop finalises itself on the way out.
        if self._hardware_thread is None or threading.current_thread() is self._hardware_thread:
            return

        if not self._shutdown_complete.wait(timeout):
            self.logger.warning(
                f"Hardware loop did not finish flushing within {timeout}s."
            )

    def _finalize(self) -> None:
        """
        Closes open contacts and the database. Runs exactly once, on the
        hardware thread.
        """
        with self._shutdown_lock:
            if self._finalized:
                return
            self._finalized = True

        try:
            # Emits ContactClosed for every open contact, which is what gets
            # them persisted with closed = 1 rather than lost.
            closed = self.tracker.close_all()
            if closed:
                self.logger.info(f"Flushed {len(closed)} open contact(s) on shutdown.")
        except Exception as e:
            self.logger.error(f"Error closing contacts on shutdown: {e}")

        try:
            self.history.Close()
        except Exception as e:
            self.logger.error(f"Error closing history store: {e}")

        try:
            self.referenceResolver.Stop()
            self.referenceStore.Close()
        except Exception as e:
            self.logger.error(f"Error closing the reference store: {e}")

        # Release the split-flap's serial port. Only the real driver holds one;
        # DevDisplay and the E-Ink driver have nothing to close.
        close_display = getattr(self.splitflap, "Close", None)
        if close_display is not None:
            try:
                close_display()
            except Exception as e:
                self.logger.error(f"Error closing the split-flap display: {e}")

        self._shutdown_complete.set()
        self.logger.info("Shutdown complete.")
