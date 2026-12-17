"""
Wire shapes for the History and Aircraft pages (/api/history/*).

Mirrors the History and Aircraft sections of monitor-dashboard/src/api/types.ts.
Times are epoch seconds, dates are the receiver's local YYYY-MM-DD, and null
means "not known" rather than zero.
"""
import time
from typing import List, Literal, Optional, Tuple

from pydantic import BaseModel

HistoryRange = Literal["today", "7d", "30d", "90d"]

# How a visit related to the home field: landing there, leaving it, passing
# over at cruise, or local flying (circuits, training, sightseeing).
VisitKind = Literal["arrival", "departure", "overflight", "local"]


class HistoryContact(BaseModel):
    """One visit, from first heard to last: a contacts row plus operator and kind."""
    id: int
    hex: str
    flight: Optional[str] = None
    registration: Optional[str] = None
    aircraft_type: Optional[str] = None
    # ICAO airline designator, or null for private and training flights.
    operator: Optional[str] = None
    origin: Optional[str] = None
    destination: Optional[str] = None
    first_seen: float
    last_seen: float
    closest_nm: float
    closest_bearing: Optional[float] = None
    min_altitude: Optional[int] = None
    max_altitude: Optional[int] = None
    max_speed: Optional[int] = None
    # False while the aircraft is still in range.
    closed: bool
    kind: VisitKind


class HistoryDay(BaseModel):
    """One day in the Logbook and Timeline day strip."""
    date: str
    contact_count: int
    aircraft_count: int
    # When the receiver went quiet that day, if it did.
    outage_from: Optional[float] = None


class AircraftVisits(BaseModel):
    hex: str
    # Every retained visit by this airframe.
    total: int = 0
    # Newest first.
    visits: List[HistoryContact] = []


class MostVisited(BaseModel):
    hex: str
    registration: Optional[str] = None
    aircraft_type: Optional[str] = None
    operator: Optional[str] = None
    visits: int


class HistoryRecords(BaseModel):
    closest: Optional[HistoryContact] = None
    highest: Optional[HistoryContact] = None
    fastest: Optional[HistoryContact] = None
    longest: Optional[HistoryContact] = None
    most_visits: Optional[MostVisited] = None


class HistorySummary(BaseModel):
    """The headline numbers and records for a period."""
    range: HistoryRange
    since: float
    until: float
    contact_count: int = 0
    # The same span just before; for `today`, last week's same weekday up to now.
    previous_contact_count: Optional[int] = None
    aircraft_count: int = 0
    # Aircraft seen more than once in the period.
    repeat_aircraft_count: int = 0
    # Contacts per day, oldest first; per hour so far for `today`.
    contact_series: List[int] = []
    # Distinct aircraft per day, oldest first; null for `today`.
    aircraft_series: Optional[List[int]] = None
    busiest_hour: Optional[int] = None
    busiest_hour_count: int = 0
    median_visit_minutes: Optional[float] = None
    # Share of contacts that were overflights, 0 to 1.
    overflight_share: float = 0.0
    records: HistoryRecords = HistoryRecords()

    @classmethod
    def empty(cls, range: HistoryRange) -> "HistorySummary":
        now = time.time()
        return cls(range=range, since=now, until=now)


class HistorySeriesPoint(BaseModel):
    # Start of the bucket.
    start: float
    count: int
    # Set on a day the receiver went quiet.
    outage_from: Optional[float] = None


class HistorySeries(BaseModel):
    """Contacts by hour (today) or by day (longer periods)."""
    range: HistoryRange
    unit: Literal["hour", "day"]
    points: List[HistorySeriesPoint] = []
    # An average over comparable full buckets, for the reference line.
    average: float = 0.0

    @classmethod
    def empty(cls, range: HistoryRange) -> "HistorySeries":
        return cls(range=range, unit="hour" if range == "today" else "day")


class RankedCount(BaseModel):
    # null groups the contacts with no code (private flights, for operators).
    code: Optional[str] = None
    contacts: int


class RouteCount(BaseModel):
    # The pair in either order; counted both ways.
    airports: Tuple[str, str]
    contacts: int


class ClosenessBand(BaseModel):
    min_nm: float
    max_nm: float
    contacts: int


class HistoryBreakdown(BaseModel):
    """Who flew, in what, how close, and between where, for a period."""
    range: HistoryRange
    contact_count: int = 0
    # Top operators, most contacts first.
    operators: List[RankedCount] = []
    operator_count: int = 0
    types: List[RankedCount] = []
    type_count: int = 0
    closeness: List[ClosenessBand] = []
    routes: List[RouteCount] = []


class HistoryHeatmap(BaseModel):
    """Average contacts by weekday and hour over the last `days` full days."""
    days: int
    # [weekday, 0 = Sunday][hour 0-23].
    averages: List[List[float]]

    @classmethod
    def empty(cls, days: int) -> "HistoryHeatmap":
        return cls(days=days, averages=[[0.0] * 24 for _ in range(7)])


class TypeVisits(BaseModel):
    aircraft_type: str
    visits: int


class TopAirframe(BaseModel):
    registration: str
    visits: int


class OperatorStats(BaseModel):
    # null for private and training flights.
    code: Optional[str] = None
    visits: int
    aircraft: int
    # Most flown types first.
    types: List[TypeVisits] = []
    top_airframe: Optional[TopAirframe] = None


class OperatorsReport(BaseModel):
    range: HistoryRange
    visit_count: int = 0
    # Every operator seen, most visits first.
    operators: List[OperatorStats] = []


class UsualRoute(BaseModel):
    origin: str
    destination: str


class RegularAircraft(BaseModel):
    hex: str
    registration: Optional[str] = None
    aircraft_type: Optional[str] = None
    operator: Optional[str] = None
    visits: int
    # The route it flies most, or null for local flying.
    usual_route: Optional[UsualRoute] = None
    last_seen: float


class RareType(BaseModel):
    aircraft_type: str
    # The operator that flew it most.
    operator: Optional[str] = None
    visits: int
    last_seen: float
    last_origin: Optional[str] = None
    last_destination: Optional[str] = None
    last_altitude: Optional[int] = None
