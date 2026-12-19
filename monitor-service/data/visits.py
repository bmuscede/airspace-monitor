"""
What kind of visit a contact was, judged against the home airport.

One function decides it for both a live contact and a stored row, which gets
it as a SQLite function (HistoryStore registers visit_kind on each query), so
the Logbook and the Overview's totals can never disagree about a visit.
"""
from typing import FrozenSet, Optional

ARRIVAL = "arrival"
DEPARTURE = "departure"
OVERFLIGHT = "overflight"
LOCAL = "local"

# A visit with no route at all, no airline and never above this many feet is
# local flying: circuits, training, a sightseeing loop. Airliners whose route
# lookup failed fly well above it and stay overflights.
LOCAL_CEILING_FT = 5000


def home_codes(icao: Optional[str], resolved_code: Optional[str] = None) -> FrozenSet[str]:
    """
    Every code a contact might carry for the home airport.

    Contacts carry the IATA code where an airport has one (YOW) and the ICAO
    code where it does not (CNP3), so both count. `resolved_code` is what
    the reference store says routes call it. Until it is known (no FlightAware
    key, or not resolved yet), Canada's and the contiguous US's ICAO codes give
    the IATA code away by dropping the leading C or K, which covers most
    homes without a lookup.
    """
    icao = (icao or "").strip().upper()
    if not icao:
        return frozenset()
    codes = {icao}
    if resolved_code:
        codes.add(resolved_code.strip().upper())
    elif len(icao) == 4 and icao[0] in "CK" and icao[1:].isalpha():
        codes.add(icao[1:])
    return frozenset(codes)


def visit_kind(origin: Optional[str], destination: Optional[str], operator: Optional[str],
               max_altitude: Optional[int], home: FrozenSet[str]) -> str:
    """arrival, departure, overflight or local, for one visit."""
    from_home = origin is not None and origin in home
    to_home = destination is not None and destination in home
    if from_home and to_home:
        return LOCAL
    if to_home:
        return ARRIVAL
    if from_home:
        return DEPARTURE
    if origin is not None and origin == destination:
        # Out and back somewhere else: a sightseeing loop from a nearby field.
        return LOCAL
    if origin is None and destination is None and operator is None and (max_altitude or 0) <= LOCAL_CEILING_FT:
        return LOCAL
    return OVERFLIGHT


def live_contact_id(hex_code: str, first_seen: float) -> int:
    """
    An id for an open contact that has no row yet: negative, so it can never
    collide with a rowid, and the same on every request for the same visit.
    It becomes the rowid once the contact is written.
    """
    try:
        airframe = int(hex_code, 16) & 0xFFFFFF
    except (TypeError, ValueError):
        airframe = 0
    # Fits in 53 bits, so JavaScript reads it exactly.
    return -(((int(first_seen) & 0xFFFFFFF) << 24) | airframe) - 1
