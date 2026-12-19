"""
Wire shapes for the split-flap's live side (/api/splitflap/*). Its settings
stay in /api/config. Mirrors the Split-Flap section of
monitor-dashboard/src/api/types.ts.
"""
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class CalibrationResult(BaseModel):
    """How a calibration ended, so the dashboard can say so without reading the log."""
    finished_at: float
    saved: bool
    # Why it was not saved, as a sentence. null when it was.
    reason: Optional[str] = None


class SplitFlapState(BaseModel):
    """What the display is doing now, as opposed to how it is configured."""
    # null until the service has tried to open the port.
    connected: Optional[bool] = None
    # The port the service settled on, auto-detected or configured.
    port: Optional[str] = None
    firmware: Optional[str] = None
    last_write_at: Optional[float] = None
    # The flap tokens the modules report, row by row, or null when unknown
    # (display off, or not connected).
    showing: Optional[List[List[str]]] = None
    # True while the modules are being calibrated; writes wait until it ends.
    calibrating: bool = False
    # The last calibration since the service started, null if none has run.
    last_calibration: Optional[CalibrationResult] = None
    # True while quiet hours (splitflap.quiet_hours) hold the flaps still.
    quiet: bool = False


class SerialPort(BaseModel):
    device: str
    description: Optional[str] = None


class ModuleHealth(BaseModel):
    # Position in flap order: 0 is the leftmost of the top row.
    index: int
    channel: int
    # homed: found home and has needed no help since. rehomed: the service has
    # re-homed it automatically at least once. homing: looking for home now.
    # gave_up: still lost after the allowed re-homes, so it is left alone.
    # fault: a sensor error, panic or disabled module. unknown: no report yet.
    state: Literal["homed", "rehomed", "homing", "gave_up", "fault", "unknown"]
    # Automatic re-homes since the service started.
    rehome_count: int = 0
    last_rehome_at: Optional[float] = None


class DisplayTest(BaseModel):
    test: Literal["rehome", "cycle", "text"]
    # Required for "text".
    text: Optional[str] = Field(default=None, max_length=256)


class DisplayTestResult(BaseModel):
    # Flaps the text asked for that no module at that position carries. They
    # show the set's fallback flap, or leave the module where it stands.
    missing: List[str] = []


class CharsetCreate(BaseModel):
    # Becomes a config key (splitflap.charsets.<name>), so no dots.
    name: str = Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")
    # In spool order, one token per flap: "A", "ACA" for a symbol flap.
    flaps: List[str] = Field(min_length=1)
