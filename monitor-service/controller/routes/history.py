from typing import Optional

from fastapi import APIRouter, Query

from controller.routes.deps import ControllerDep

router = APIRouter(prefix="/api/history", tags=["history"])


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
