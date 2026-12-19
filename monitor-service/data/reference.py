"""
The names behind the codes in flights and contacts: airports, airlines and
aircraft types.

Everything here comes from FlightAware. Airports arrive for free with every
route lookup; airlines and aircraft types are asked for once per code by
controller/reference.py. All of it is kept in history.db so each code costs
one lookup over the life of the appliance, and held in memory so the API never
waits on SQL to answer /api/reference.
"""
import os
import sqlite3
import threading
import time
from dataclasses import dataclass, replace
from typing import Callable, Dict, Optional, TypeVar

from utils.logs import GetLogger

# A lookup that found nothing is asked again after this long: FlightAware
# adds airlines and types, and a code it did not know may have been a typo in
# someone's transponder that has since been fixed.
RECHECK_MISSING_SECONDS = 30 * 24 * 60 * 60

SCHEMA_STATEMENTS = [
    # `code` is the code contacts carry: IATA where the airport has one (YOW),
    # ICAO where it does not (CNP3).
    """
    CREATE TABLE IF NOT EXISTS airports (
        code        TEXT PRIMARY KEY,
        icao        TEXT,
        iata        TEXT,
        name        TEXT,
        city        TEXT,
        updated_at  REAL NOT NULL
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_airports_icao ON airports(icao)",
    # A row whose name is NULL records that FlightAware did not know the code,
    # so it is not asked again until checked_at is RECHECK_MISSING_SECONDS old.
    """
    CREATE TABLE IF NOT EXISTS airlines (
        code        TEXT PRIMARY KEY,
        name        TEXT,
        short_name  TEXT,
        callsign    TEXT,
        country     TEXT,
        checked_at  REAL NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS aircraft_types (
        code         TEXT PRIMARY KEY,
        manufacturer TEXT,
        model        TEXT,
        description  TEXT,
        checked_at   REAL NOT NULL
    )
    """,
]


@dataclass(frozen=True)
class AirportRecord:
    code: str
    icao: Optional[str] = None
    iata: Optional[str] = None
    name: Optional[str] = None
    city: Optional[str] = None


@dataclass(frozen=True)
class AirlineRecord:
    """An airline or other operator, by ICAO designator. name is None when FlightAware did not know it."""
    code: str
    name: Optional[str] = None
    short_name: Optional[str] = None
    callsign: Optional[str] = None
    country: Optional[str] = None
    checked_at: float = 0.0

    @property
    def display_name(self) -> Optional[str]:
        """What people call it: "Jazz" rather than "Jazz Aviation LP" when FlightAware has both."""
        return self.short_name or self.name


@dataclass(frozen=True)
class AircraftTypeRecord:
    """An aircraft type, by ICAO designator. model is None when FlightAware did not know it."""
    code: str
    manufacturer: Optional[str] = None
    model: Optional[str] = None
    description: Optional[str] = None
    checked_at: float = 0.0

    @property
    def display_name(self) -> Optional[str]:
        """"Boeing 787-9 Dreamliner"."""
        if not self.model:
            return None
        if self.manufacturer and not self.model.lower().startswith(self.manufacturer.lower()):
            return f"{self.manufacturer} {self.model}"
        return self.model


R = TypeVar("R")


class ReferenceStore:
    """
    Airports, airlines and aircraft types: in memory for reads, in history.db
    so they survive restarts.

    Note*() can be called from any thread and only touch memory. Whatever
    changed is written by Tick(), which the hardware loop calls every cycle,
    so the writer connection belongs to the hardware thread as HistoryStore's
    does, and an unchanged record never costs a write: once the airports and
    airlines nearby have all been seen, this writes nothing at all.
    """

    def __init__(self, db_path: str, clock: Callable[[], float] = time.time, logger=None):
        self.logger = logger if logger is not None else GetLogger("ReferenceStore")
        self.db_path = db_path
        self._clock = clock

        self._lock = threading.RLock()
        self._airports: Dict[str, AirportRecord] = {}
        self._airlines: Dict[str, AirlineRecord] = {}
        self._types: Dict[str, AircraftTypeRecord] = {}
        self._pending_airports: Dict[str, AirportRecord] = {}
        self._pending_airlines: Dict[str, AirlineRecord] = {}
        self._pending_types: Dict[str, AircraftTypeRecord] = {}

        self._writer: Optional[sqlite3.Connection] = None
        self._closed = False

        directory = os.path.dirname(os.path.abspath(self.db_path))
        if directory:
            os.makedirs(directory, exist_ok=True)
        self._initialise()

    # --- Setup ---

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.execute("PRAGMA busy_timeout=5000")
        return connection

    def _initialise(self) -> None:
        """Creates the tables and loads every row, on a throwaway connection."""
        connection = self._connect()
        try:
            with connection:
                for statement in SCHEMA_STATEMENTS:
                    connection.execute(statement)
            for row in connection.execute("SELECT code, icao, iata, name, city FROM airports"):
                self._airports[row["code"]] = AirportRecord(**dict(row))
            for row in connection.execute("SELECT code, name, short_name, callsign, country, checked_at FROM airlines"):
                self._airlines[row["code"]] = AirlineRecord(**dict(row))
            for row in connection.execute("SELECT code, manufacturer, model, description, checked_at FROM aircraft_types"):
                self._types[row["code"]] = AircraftTypeRecord(**dict(row))
        finally:
            connection.close()
        self.logger.info(
            f"Reference data ready: {len(self._airports)} airports, {len(self._airlines)} airlines, "
            f"{len(self._types)} aircraft types."
        )

    # --- Updates, from any thread ---

    def NoteAirport(self, airport: AirportRecord) -> None:
        """
        Records what a route lookup said about an airport. Fields it left
        blank keep what we already knew, so a sparse answer never erases a
        fuller earlier one.
        """
        if not airport.code:
            return
        with self._lock:
            known = self._airports.get(airport.code)
            merged = _merge(known, airport) if known else airport
            if merged != known:
                self._airports[airport.code] = merged
                self._pending_airports[airport.code] = merged

    def NoteAirline(self, airline: AirlineRecord) -> None:
        self._note(self._airlines, self._pending_airlines, replace(airline, checked_at=self._clock()))

    def NoteAircraftType(self, aircraft_type: AircraftTypeRecord) -> None:
        self._note(self._types, self._pending_types, replace(aircraft_type, checked_at=self._clock()))

    def _note(self, records: Dict[str, R], pending: Dict[str, R], record: R) -> None:
        with self._lock:
            records[record.code] = record
            pending[record.code] = record

    # --- Persistence, on the hardware thread ---

    def Tick(self) -> int:
        """Writes whatever changed since the last call. Returns the number of rows written."""
        with self._lock:
            if self._closed or not (self._pending_airports or self._pending_airlines or self._pending_types):
                return 0
            airports = list(self._pending_airports.values())
            airlines = list(self._pending_airlines.values())
            types = list(self._pending_types.values())
            self._pending_airports.clear()
            self._pending_airlines.clear()
            self._pending_types.clear()

        try:
            if self._writer is None:
                self._writer = self._connect()
            with self._writer:
                self._writer.executemany(_UPSERT_AIRPORT, [(a.code, a.icao, a.iata, a.name, a.city, self._clock()) for a in airports])
                self._writer.executemany(
                    _UPSERT_AIRLINE, [(a.code, a.name, a.short_name, a.callsign, a.country, a.checked_at) for a in airlines]
                )
                self._writer.executemany(
                    _UPSERT_TYPE, [(t.code, t.manufacturer, t.model, t.description, t.checked_at) for t in types]
                )
        except Exception as e:
            self.logger.error(f"Failed to save reference data: {e}")
            # Put them back so the next cycle tries again, unless something newer arrived meanwhile.
            with self._lock:
                for a in airports:
                    self._pending_airports.setdefault(a.code, a)
                for a in airlines:
                    self._pending_airlines.setdefault(a.code, a)
                for t in types:
                    self._pending_types.setdefault(t.code, t)
            return 0
        return len(airports) + len(airlines) + len(types)

    def Close(self) -> None:
        """Writes anything outstanding and closes. Call from the hardware thread."""
        self.Tick()
        with self._lock:
            self._closed = True
            if self._writer is not None:
                try:
                    self._writer.close()
                except Exception as e:
                    self.logger.error(f"Error closing the reference database: {e}")
                self._writer = None

    # --- Reads, from any thread ---

    def Airports(self) -> Dict[str, AirportRecord]:
        with self._lock:
            return dict(self._airports)

    def Airlines(self) -> Dict[str, AirlineRecord]:
        with self._lock:
            return dict(self._airlines)

    def AircraftTypes(self) -> Dict[str, AircraftTypeRecord]:
        with self._lock:
            return dict(self._types)

    def AirportByIcao(self, icao: str) -> Optional[AirportRecord]:
        icao = (icao or "").strip().upper()
        if not icao:
            return None
        with self._lock:
            return next((a for a in self._airports.values() if a.icao == icao), None)

    def NeedsAirline(self, code: str) -> bool:
        """True when this airline has never been asked about, or a miss is due to be asked again."""
        return self._needs(self._airlines.get(code), lambda r: r.name is None)

    def NeedsAircraftType(self, code: str) -> bool:
        return self._needs(self._types.get(code), lambda r: r.model is None)

    def _needs(self, record, missing: Callable) -> bool:
        if record is None:
            return True
        return missing(record) and self._clock() - record.checked_at >= RECHECK_MISSING_SECONDS


def _merge(known: AirportRecord, update: AirportRecord) -> AirportRecord:
    """`update`'s fields, falling back to `known`'s where `update` has none."""
    return AirportRecord(
        code=known.code,
        icao=update.icao or known.icao,
        iata=update.iata or known.iata,
        name=update.name or known.name,
        city=update.city or known.city,
    )


_UPSERT_AIRPORT = """
INSERT INTO airports (code, icao, iata, name, city, updated_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(code) DO UPDATE SET
    icao = excluded.icao, iata = excluded.iata, name = excluded.name,
    city = excluded.city, updated_at = excluded.updated_at
"""

_UPSERT_AIRLINE = """
INSERT INTO airlines (code, name, short_name, callsign, country, checked_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(code) DO UPDATE SET
    name = excluded.name, short_name = excluded.short_name, callsign = excluded.callsign,
    country = excluded.country, checked_at = excluded.checked_at
"""

_UPSERT_TYPE = """
INSERT INTO aircraft_types (code, manufacturer, model, description, checked_at) VALUES (?, ?, ?, ?, ?)
ON CONFLICT(code) DO UPDATE SET
    manufacturer = excluded.manufacturer, model = excluded.model,
    description = excluded.description, checked_at = excluded.checked_at
"""
