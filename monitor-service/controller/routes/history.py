from datetime import date as Date
from typing import List, Optional

from fastapi import APIRouter, Path, Query

from controller.routes.deps import ControllerDep
from controller.schemas.history import (
    AircraftVisits,
    HistoryBreakdown,
    HistoryContact,
    HistoryDay,
    HistoryHeatmap,
    HistoryRange,
    HistorySeries,
    HistorySummary,
    OperatorsReport,
    RareType,
    RegularAircraft,
)

router = APIRouter(prefix="/api/history", tags=["history"])

HEX_PATTERN = r"^[0-9A-Fa-f]{6}$"


@router.get("/contacts")
def get_history_contacts(
    controller: ControllerDep,
    before: Optional[float] = Query(None, description="Return contacts with last_seen before this timestamp."),
    before_id: Optional[int] = Query(None, description="Tie-breaker rowid for identical last_seen values."),
    limit: int = Query(50, ge=1, le=500),
):
    """
    Recent completed contacts, most recent first.

    Keyset-paginated rather than OFFSET-paginated: rows are inserted underneath
    the cursor as aircraft come and go, and offset pagination silently skips
    and repeats rows under exactly those conditions. Page forward by passing
    the `next_before` / `next_before_id` values from the previous response.
    """
    return controller.GetHistoryContacts(before=before, before_id=before_id, limit=limit)

@router.get("/stats")
def get_history_stats(controller: ControllerDep, range: str = Query("today", pattern="^(today|week|all)$")):
    """
    Aggregate history stats for a range, computed in SQL — contact count,
    distinct aircraft, closest approach and which aircraft made it, and the
    busiest hour of the day.
    """
    return controller.GetHistoryStats(range)


# --- Logbook and Timeline ---------------------------------------------------

@router.get("/days")
def get_history_days(controller: ControllerDep, count: int = Query(14, ge=1, le=90)) -> List[HistoryDay]:
    """
    Contacts and distinct aircraft per local day for the last `count` days,
    oldest first and today last, so far. Days with nothing are included.
    """
    return controller.GetHistoryDays(count)

@router.get("/days/{date}/contacts")
def get_day_contacts(controller: ControllerDep, date: Date = Path(description="Local date, YYYY-MM-DD.")) -> List[HistoryContact]:
    """
    Every visit that started on a local date, earliest first. Visits still in
    range are included with closed = false; one that has no row yet has a
    negative id until it is written.
    """
    return controller.GetDayContacts(date)

@router.get("/aircraft/{hex}")
def get_aircraft_visits(
    controller: ControllerDep,
    hex: str = Path(pattern=HEX_PATTERN),
    limit: int = Query(4, ge=1, le=50),
) -> AircraftVisits:
    """One airframe's visits, newest first, with the total retained, the one in range now included."""
    return controller.GetAircraftVisits(hex, limit)


# --- Overview ---------------------------------------------------------------

@router.get("/summary")
def get_history_summary(range: HistoryRange = Query("today")) -> HistorySummary:
    """Headline counts, the comparison with the span before, sparklines, busiest hour, typical visit and records."""
    # TODO: implement (empty until then).
    return HistorySummary.empty(range)

@router.get("/series")
def get_history_series(range: HistoryRange = Query("today")) -> HistorySeries:
    """Contacts per hour (today) or per day, with outages and the average."""
    # TODO: implement (empty until then).
    return HistorySeries.empty(range)

@router.get("/breakdown")
def get_history_breakdown(range: HistoryRange = Query("today")) -> HistoryBreakdown:
    """Top operators and aircraft types, closeness bands and busiest routes."""
    # TODO: implement (empty until then).
    return HistoryBreakdown(range=range)

@router.get("/heatmap")
def get_history_heatmap(days: int = Query(28, ge=7, le=90)) -> HistoryHeatmap:
    """Average contacts for each weekday and hour over the last `days` full days."""
    # TODO: implement (empty until then).
    return HistoryHeatmap.empty(days)


# --- Aircraft page ----------------------------------------------------------

@router.get("/operators")
def get_operators(range: HistoryRange = Query("30d")) -> OperatorsReport:
    """Every operator seen in the period: visits, aircraft, type mix and most-seen airframe."""
    # TODO: implement (empty until then).
    return OperatorsReport(range=range)

@router.get("/regulars")
def get_regulars(
    days: int = Query(90, ge=1, le=365),
    per_operator: int = Query(3, ge=1, le=50),
    limit: int = Query(10, ge=1, le=100),
) -> List[RegularAircraft]:
    """The airframes seen most often, at most `per_operator` from any one operator."""
    # TODO: implement (empty until then).
    return []

@router.get("/rare")
def get_rare_types(
    days: int = Query(90, ge=1, le=365),
    max_visits: int = Query(100, ge=1),
    limit: int = Query(4, ge=1, le=50),
) -> List[RareType]:
    """Aircraft types seen fewer than `max_visits` times in the period, rarest first."""
    # TODO: implement (empty until then).
    return []
