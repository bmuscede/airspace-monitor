from typing import List

from fastapi import APIRouter, Path

from controller.routes.deps import not_implemented
from controller.schemas.splitflap import (
    CharsetCreate,
    DisplayTest,
    ModuleHealth,
    SerialPort,
    SplitFlapState,
)

router = APIRouter(prefix="/api/splitflap", tags=["splitflap"])

# The split-flap's settings live in /api/config with everything else. These
# are the parts config cannot express: what the hardware is doing now, and
# actions that run once.


@router.get("/state")
def get_splitflap_state() -> SplitFlapState:
    """Connection, resolved port, firmware, last write, and the flaps showing."""
    # TODO: implement (empty until then).
    return SplitFlapState()

@router.get("/ports")
def get_serial_ports() -> List[SerialPort]:
    """The serial ports the service can see, for the port picker."""
    # TODO: implement (empty until then).
    return []

@router.get("/modules")
def get_module_health() -> List[ModuleHealth]:
    """Per module: homed, re-homed or gave up, and how often it has re-homed."""
    # TODO: implement (empty until then).
    return []

@router.post("/test")
def run_display_test(test: DisplayTest):
    """Re-homes every module, cycles every flap, or shows a line of text, once."""
    # TODO: implement.
    raise not_implemented("run display tests")

@router.post("/charsets")
def create_charset(charset: CharsetCreate):
    """Adds a character set to the config. POST /api/config only sets keys that already exist."""
    # TODO: implement.
    raise not_implemented("add character sets")

@router.delete("/charsets/{name}")
def delete_charset(name: str = Path(pattern=r"^[A-Za-z0-9_-]{1,32}$")):
    """Removes a character set no flap uses. The default set cannot be removed."""
    # TODO: implement.
    raise not_implemented("remove character sets")

@router.post("/calibrate")
def run_calibration():
    """Measures the home offsets again. Takes the display through a full homing pass."""
    # TODO: implement.
    raise not_implemented("re-run calibration")
