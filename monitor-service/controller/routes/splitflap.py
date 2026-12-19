from typing import List

from fastapi import APIRouter, HTTPException, Path

from controller.routes.deps import ControllerDep
from controller.schemas.splitflap import (
    CharsetCreate,
    DisplayTest,
    DisplayTestResult,
    ModuleHealth,
    SerialPort,
    SplitFlapState,
)
from display.splitflap_display import SplitFlapUnavailable
from splitflap.config import DEFAULT_CHARSET, SplitFlapCharset
from splitflap.driver import SplitFlapDriver
from utils.logs import GetLogger

router = APIRouter(prefix="/api/splitflap", tags=["splitflap"])

logger = GetLogger("API")

# The split-flap's settings live in /api/config with everything else. These
# are the parts config cannot express: what the hardware is doing now, actions
# that run once, and adding or removing a character set (POST /api/config only
# sets keys that already exist).

CHARSETS_KEY = "splitflap.charsets"


def _display(controller):
    """The split-flap display, or a 409 that says why there is none to act on."""
    display = controller.SplitFlap()
    if display is None:
        raise HTTPException(status_code=409, detail="The split-flap display does not run in development mode.")
    return display


def _save(controller) -> None:
    if not controller.configManager.SaveConfig():
        raise HTTPException(status_code=500, detail="The service could not write its config file.")


def _charset_of(entry) -> str:
    """The set a splitflap.channels entry uses: a bare channel number means the default set."""
    return entry.get("charset", DEFAULT_CHARSET) if isinstance(entry, dict) else DEFAULT_CHARSET


@router.get("/state")
def get_splitflap_state(controller: ControllerDep) -> SplitFlapState:
    """Connection, resolved port, firmware, last write, and the flaps showing."""
    display = controller.SplitFlap()
    if display is None:
        return SplitFlapState()
    return SplitFlapState(**display.State())

@router.get("/ports")
def get_serial_ports() -> List[SerialPort]:
    """The serial ports the service can see, for the port picker."""
    try:
        ports = SplitFlapDriver.listPorts()
    except Exception as e:
        # No pyserial, or no way to enumerate ports: the picker just suggests nothing.
        logger.warning(f"Could not list serial ports: {e}")
        return []
    return [SerialPort(device=port.device,
                       description=port.description if port.description not in ("", "n/a") else None)
            for port in ports]

@router.get("/modules")
def get_module_health(controller: ControllerDep) -> List[ModuleHealth]:
    """Per module: homed, re-homed or gave up, and how often it has re-homed."""
    display = controller.SplitFlap()
    if display is None:
        return []
    return [ModuleHealth(**module) for module in display.ModuleHealth()]

@router.post("/test")
def run_display_test(test: DisplayTest, controller: ControllerDep) -> DisplayTestResult:
    """Re-homes every module, cycles every flap, or shows a line of text, once."""
    if test.test == "text" and not (test.text or "").strip():
        raise HTTPException(status_code=422, detail="There is no text to show.")
    display = _display(controller)
    try:
        missing = display.RunTest(test.test, test.text)
    except SplitFlapUnavailable as e:
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"The text does not parse: {e}")
    return DisplayTestResult(missing=missing)

@router.post("/charsets", status_code=201)
def create_charset(charset: CharsetCreate, controller: ControllerDep):
    """Adds a character set to the config. POST /api/config only sets keys that already exist."""
    if charset.name.startswith("_"):
        # The service skips these: it is how config.json comments a set out.
        raise HTTPException(status_code=422, detail="A set name cannot start with _. The service reads those as "
                                                    "sets that are commented out.")
    existing = controller.configManager.Get(CHARSETS_KEY) or {}
    if charset.name in existing or charset.name == DEFAULT_CHARSET:
        raise HTTPException(status_code=409, detail=f"There is already a set named {charset.name}.")
    try:
        SplitFlapCharset(charset.name, charset.flaps)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    # A set no flap uses yet changes nothing on the display, so the driver is
    # left alone until a flap is moved onto it (which goes through /api/config).
    controller.configManager.Set(f"{CHARSETS_KEY}.{charset.name}", {"flaps": list(charset.flaps)})
    _save(controller)
    logger.info(f"Added split-flap character set {charset.name} ({len(charset.flaps)} flaps).")
    return {"status": "saved"}

@router.delete("/charsets/{name}")
def delete_charset(controller: ControllerDep, name: str = Path(pattern=r"^[A-Za-z0-9_-]{1,32}$")):
    """Removes a character set no flap uses. The default set cannot be removed."""
    if name == DEFAULT_CHARSET:
        raise HTTPException(status_code=409, detail="The default set is required, so it cannot be removed.")
    if name not in (controller.configManager.Get(CHARSETS_KEY) or {}):
        raise HTTPException(status_code=404, detail=f"There is no set named {name}.")

    channels = controller.configManager.Get("splitflap.channels") or []
    users = [index + 1 for index, entry in enumerate(channels) if _charset_of(entry) == name]
    if users:
        flaps = ", ".join(str(flap) for flap in users)
        raise HTTPException(status_code=409, detail=f"{'Flap' if len(users) == 1 else 'Flaps'} {flaps} still "
                                                    f"{'uses' if len(users) == 1 else 'use'} {name}. Move "
                                                    f"{'it' if len(users) == 1 else 'them'} to another set first.")

    controller.configManager.Delete(f"{CHARSETS_KEY}.{name}")
    _save(controller)
    logger.info(f"Removed split-flap character set {name}.")
    return {"status": "saved"}

@router.post("/calibrate", status_code=202)
def run_calibration(controller: ControllerDep):
    """
    Measures the home offsets again. Takes the display through a full homing
    pass, so this answers as soon as it starts: GET /state reports
    `calibrating` until it ends, and the result lands in splitflap.calibration.
    """
    try:
        _display(controller).StartCalibration()
    except SplitFlapUnavailable as e:
        raise HTTPException(status_code=409, detail=str(e))
    return {"status": "started"}
