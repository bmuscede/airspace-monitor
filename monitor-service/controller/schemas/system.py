"""
Wire shapes for the appliance itself (/api/system/*, GET /api/update-db).
Mirrors the System section of monitor-dashboard/src/api/types.ts.
"""
from typing import Optional

from pydantic import BaseModel


class CodeVersion(BaseModel):
    # Abbreviated commit hash.
    commit: str
    branch: Optional[str] = None
    committed_at: Optional[float] = None


class AircraftDbInfo(BaseModel):
    rows: int
    # When the CSV in use was downloaded.
    updated_at: Optional[float] = None


class SystemInfo(BaseModel):
    """The build and housekeeping figures on Settings > System."""
    version: Optional[CodeVersion] = None
    # When this run of the service started.
    started_at: Optional[float] = None
    aircraft_db: Optional[AircraftDbInfo] = None
    live_log_bytes: Optional[int] = None
    history_db_bytes: Optional[int] = None


class AircraftDbUpdate(BaseModel):
    """Where the aircraft database download started by POST /api/update-db is."""
    updating: bool = False
    # 0 to 1 while downloading, when the size is known.
    progress: Optional[float] = None
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    # Why the last update failed, if it did.
    error: Optional[str] = None
