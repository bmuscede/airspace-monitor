import math
import time
from dataclasses import dataclass, field
from datetime import datetime
from enum import Enum
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote

import requests

from models import UNKNOWN
from utils.logs import GetLogger

# What the identifier handed to LookupRoute is.
IDENT_FLIGHT = "flight"              # a callsign / flight number, e.g. ACA857
IDENT_REGISTRATION = "registration"  # a tail number, e.g. C-FRSA

# A request that has not answered in this long is abandoned. Lookups run on the
# hardware thread, so without a timeout we miht freeze the display.
REQUEST_TIMEOUT_SECONDS = 10

# A flight whose departure is further than this from now (either way) is not
# the one we've detected, so it is not used when nothing is airborne.
MAX_DEPARTURE_GAP_SECONDS = 12 * 3600

# A flight that took off longer ago than this and never recorded a landing is a
# possible hole in the data so don't record it.
MAX_AIRBORNE_SECONDS = 20 * 3600

# Departure times to judge a flight by, most trustworthy first.
_DEPARTURE_FIELDS = ("actual_off", "estimated_off", "scheduled_off",
                     "actual_out", "estimated_out", "scheduled_out")

class LookupStatus(Enum):
    # FlightAware answered and found the flight.
    FOUND = "found"
    # FlightAware answered, and has no route for this ident right now. Asking
    # again about the same ident during the same visit will not change that.
    NOT_FOUND = "not_found"
    # No answer: network trouble, a timeout, rate limiting, a server error, or
    # no API key. Worth asking again later.
    ERROR = "error"

@dataclass
class Route:
    origin: str = UNKNOWN
    destination: str = UNKNOWN
    origin_city: str = UNKNOWN
    origin_name: str = UNKNOWN
    destination_city: str = UNKNOWN
    destination_name: str = UNKNOWN
    # The ICAO flight ident FlightAware has for the flight (ACA857), which is
    # how a registration lookup tells us the flight number.
    flight: str = UNKNOWN

    @property
    def known(self) -> bool:
        return self.origin != UNKNOWN or self.destination != UNKNOWN


@dataclass
class RouteLookup:
    status: LookupStatus
    route: Optional[Route] = field(default=None)


def normalise_registration(registration: str) -> str:
    """FlightAware writes tail numbers without the dash: C-FRSA is CFRSA."""
    return "".join(ch for ch in (registration or "").upper() if ch.isalnum())


def _text(value: Any) -> str:
    """A field from the payload, or UNKNOWN for null / blank / missing."""
    if isinstance(value, str) and value.strip():
        return value.strip()
    return UNKNOWN


def _airport_code(airport: Optional[Dict[str, Any]]) -> str:
    """
    The airport's IATA code (YYZ), or its ICAO code (CYYZ) when it has none.

    Plenty of airports, most small fields among them, have no IATA code. Only
    reading code_iata turned every one of those into "???" even though
    FlightAware knew exactly where the flight was going.
    """
    if not isinstance(airport, dict):
        return UNKNOWN
    for key in ("code_iata", "code_icao"):
        code = _text(airport.get(key))
        if code != UNKNOWN:
            return code
    return UNKNOWN


def _timestamp(value: Any) -> Optional[float]:
    """An AeroAPI ISO 8601 time ("2026-12-14T15:20:00Z") as epoch seconds."""
    if not isinstance(value, str) or not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _is_airborne(flight: Dict[str, Any], now: float) -> bool:
    off = _timestamp(flight.get("actual_off"))
    if off is not None and not flight.get("actual_on"):
        return now - off <= MAX_AIRBORNE_SECONDS
    progress = flight.get("progress_percent")
    return isinstance(progress, (int, float)) and 0 < progress < 100


def select_flight(flights: List[Any], now: float) -> Optional[Dict[str, Any]]:
    """
    Picks the flight we are most likely hearing out of an AeroAPI result.

    /flights/{ident} answers with every flight for the ident over several days,
    scheduled ones included. Taking the first entry, which is what this used
    to do, could pick tomorrow's flight or another leg flown under the same
    number. Prefer the one that is in the air; failing that, the one departing
    nearest to now.
    """
    usable = [f for f in flights if isinstance(f, dict) and not f.get("cancelled")]

    airborne = [f for f in usable if _is_airborne(f, now)]
    if airborne:
        return max(airborne, key=lambda f: _timestamp(f.get("actual_off")) or 0.0)

    best: Optional[Dict[str, Any]] = None
    best_gap = math.inf
    for flight in usable:
        departure = next((t for t in (_timestamp(flight.get(k)) for k in _DEPARTURE_FIELDS) if t is not None), None)
        if departure is None:
            continue
        gap = abs(departure - now)
        if gap <= MAX_DEPARTURE_GAP_SECONDS and gap < best_gap:
            best, best_gap = flight, gap
    return best


def route_from_flight(flight: Dict[str, Any]) -> Route:
    """The parts of one AeroAPI flight object the displays use."""
    # AeroAPI sends origin/destination as null as often as it leaves them out.
    origin = flight.get("origin") if isinstance(flight.get("origin"), dict) else {}
    destination = flight.get("destination") if isinstance(flight.get("destination"), dict) else {}

    # The ICAO form (ACA857) is what ADS-B callsigns and the airline colour
    # table use; plain `ident` is the fallback.
    ident = _text(flight.get("ident_icao"))
    if ident == UNKNOWN:
        ident = _text(flight.get("ident"))

    return Route(
        origin=_airport_code(origin),
        destination=_airport_code(destination),
        origin_city=_text(origin.get("city")),
        origin_name=_text(origin.get("name")),
        destination_city=_text(destination.get("city")),
        destination_name=_text(destination.get("name")),
        flight=ident,
    )


class FlightAwareClient:
    def __init__(self, apiKey: str = "", apiURL: str = "", cacheTTL: int = 3600):
        self.logger = GetLogger("FlightAware")

        self.apiKey = apiKey
        self.apiURL = apiURL
        self.cacheTTL = cacheTTL
        
        # (ident type, ident) -> (Route, expiry). Only routes that were found
        # are cached; misses are remembered per visit by the caller instead.
        self.routeCache: Dict[Tuple[str, str], Tuple[Route, float]] = {}
        
        if not self.apiKey:
            self.logger.warning("No API key provided, all lookups will be empty...")

    def LookupRoute(self, ident: str, identType: str = IDENT_FLIGHT,
                    now: Optional[float] = None) -> RouteLookup:
        """
        Resolves the route of the flight a callsign or a registration is flying.

        Returns FOUND with the route, NOT_FOUND when FlightAware answered but
        has nothing usable for this ident right now, or ERROR when there was no
        answer to be had (worth retrying later).
        """
        now = time.time() if now is None else now
        if identType == IDENT_REGISTRATION:
            ident = normalise_registration(ident)
        else:
            ident = (ident or "").strip().upper()
        if not ident or ident == UNKNOWN:
            return RouteLookup(LookupStatus.NOT_FOUND)
        
        key = (identType, ident)
        cached = self.routeCache.get(key)
        if cached is not None:
            route, expiry = cached
            if now < expiry:
                self.logger.debug(f"Cache hit for {identType} {ident}: {route.origin} -> {route.destination}.")
                return RouteLookup(LookupStatus.FOUND, route)
            del self.routeCache[key]
        
        if not self.apiKey:
            return RouteLookup(LookupStatus.ERROR)
        if not self.apiURL:
            return RouteLookup(LookupStatus.ERROR)
        
        params = {"ident_type": "registration"} if identType == IDENT_REGISTRATION else None
        try:
            response = requests.get(
                f"{self.apiURL}/flights/{quote(ident, safe='')}",
                headers={"x-apikey": self.apiKey},
                params=params,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
        except Exception as e:
            self.logger.warning(f"FlightAware lookup for {identType} {ident} failed: {e}")
            return RouteLookup(LookupStatus.ERROR)

        status = response.status_code
        if status == 429 or status >= 500:
            self.logger.warning(f"FlightAware answered {status} for {identType} {ident}; will retry later.")
            return RouteLookup(LookupStatus.ERROR)
        if status >= 400:
            # A malformed or unknown ident. Asking again will not change it.
            self.logger.info(f"FlightAware has no flights for {identType} {ident} ({status}).")
            return RouteLookup(LookupStatus.NOT_FOUND)
        
        try:
            data = response.json()
        except ValueError as e:
            self.logger.warning(f"FlightAware sent an unreadable answer for {identType} {ident}: {e}")
            return RouteLookup(LookupStatus.ERROR)

        flights = data.get("flights") if isinstance(data, dict) else None
        flight = select_flight(flights or [], now)
        route = route_from_flight(flight) if flight is not None else None
        if route is None or not route.known:
            self.logger.info(f"FlightAware has no current route for {identType} {ident}.")
            return RouteLookup(LookupStatus.NOT_FOUND)

        self.routeCache[key] = (route, now + self.cacheTTL)
        self.logger.info(f"Found {identType} {ident}: {route.flight} {route.origin} -> {route.destination}.")
        return RouteLookup(LookupStatus.FOUND, route)


    def GetNearbyFlights(self, lat: float, lon: float, radius_nm: float) -> List[Dict[str, Any]]:
        """
        Simulates an antenna by querying FlightAware for flights
        within a bounding box around the home coordinates.
        """
        if not self.apiKey:
            return []

        if not self.apiURL:
            self.logger.error("No FlightAware API URL configured.")
            return []

        # Convert radius from nautical miles to degrees for the bounding box.
        lat_offset = radius_nm / 60.0
        lon_offset = radius_nm / (60.0 * math.cos(math.radians(lat)))
        min_lat = lat - lat_offset
        max_lat = lat + lat_offset
        min_lon = lon - lon_offset
        max_lon = lon + lon_offset

        # Create the bounding box using the -latlong keyword.
        # We MUST wrap the four coordinates in literal double quotes so FlightAware parses them as one block.
        search_query = f'-latlong "{min_lat} {min_lon} {max_lat} {max_lon}"'
        search_query += " -filter airline"
        params = {
            "query": search_query
        }
        headers = {"x-apikey": self.apiKey}

        try:
            response = requests.get(f"{self.apiURL}/flights/search", headers=headers, params=params,
                                    timeout=REQUEST_TIMEOUT_SECONDS)
            response.raise_for_status()
            data = response.json()
            return data.get("flights", [])
        except Exception as e:
            self.logger.error(f"Radar sweep failed: {e}")
            return []
