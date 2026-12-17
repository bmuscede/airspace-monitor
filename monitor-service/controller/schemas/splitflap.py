"""
Wire shapes for the split-flap's live side (/api/splitflap/*). Its settings
stay in /api/config. Mirrors the Split-Flap section of
monitor-dashboard/src/api/types.ts.
"""
from typing import List, Literal, Optional

from pydantic import BaseModel, Field


class SplitFlapState(BaseModel):
    """What the display is doing now, as opposed to how it is configured."""
    # null until the service has tried to open the port.
    connected: Optional[bool] = None
    # The port the service settled on, auto-detected or configured.
    port: Optional[str] = None
    firmware: Optional[str] = None
    last_write_at: Optional[float] = None
    # The flap tokens showing, row by row, or null when unknown.
    showing: Optional[List[List[str]]] = None


class SerialPort(BaseModel):
    device: str
    description: Optional[str] = None


class ModuleHealth(BaseModel):
    # Position in flap order: 0 is the leftmost of the top row.
    index: int
    channel: int
    state: Literal["homed", "rehomed", "gave_up", "unknown"]
    rehome_count: int = 0
    last_rehome_at: Optional[float] = None


class DisplayTest(BaseModel):
    test: Literal["rehome", "cycle", "text"]
    # Required for "text".
    text: Optional[str] = Field(default=None, max_length=256)


class CharsetCreate(BaseModel):
    # Becomes a config key (splitflap.charsets.<name>), so no dots.
    name: str = Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")
    # In spool order, one token per flap: "A", "ACA" for a symbol flap.
    flaps: List[str] = Field(min_length=1)
