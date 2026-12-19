from typing import Any, Callable, Dict

from fastapi import APIRouter, HTTPException
from pydantic import RootModel

from controller.reference import AIRPORT
from controller.routes.deps import ControllerDep
from utils.config import AirportSetting, FlattenKeys
from utils.logs import GetLogger, SetLogLevel

router = APIRouter(prefix="/api", tags=["config"])

logger = GetLogger("API")


# Split-flap keys read once, when the driver is built. Saving one rebuilds the
# driver, so a change to the flaps applies without a restart. The rest of the
# splitflap section (page_seconds, calibration) is read as it is used.
SPLITFLAP_DRIVER_KEYS = (
    "splitflap.enabled",
    "splitflap.port",
    "splitflap.rows",
    "splitflap.channels",
    "splitflap.charsets",
    "splitflap.auto_rehome",
)


def rebuilds_splitflap(key: str) -> bool:
    return any(key == prefix or key.startswith(prefix + ".") for prefix in SPLITFLAP_DRIVER_KEYS)


# Keys whose value is normalised or refused before it is stored. Each takes the
# sent value and returns the one to store, or raises ValueError with a
# sentence for the dashboard. Every other key is stored as sent.
VALIDATORS: Dict[str, Callable[[Any], Any]] = {
    "radar.home_airport": AirportSetting,
}


class ConfigUpdate(RootModel[Dict[str, Any]]):
    """
    Partial config update.

    The config is nested, so this is a free-form object rather than a field per
    setting: a caller can send {"radar": {"home_lat": 45.0}} or the flat
    {"radar.home_lat": 45.0}, and either way only the keys it sends are
    touched. Keys the config doesn't define are left alone and listed back in
    the response as "ignored", so a typo can't quietly add a setting nothing
    reads.
    """
    root: Dict[str, Any] = {}


@router.get("/config")
def get_config(controller: ControllerDep):
    """Returns the current application configuration."""
    return controller.configManager.GetAll()

@router.post("/config")
def save_config(update: ConfigUpdate, controller: ControllerDep):
    """
    Sets the provided config fields in memory and persists to disk.
    Only the keys sent are applied, and null values are ignored.
    """
    # Nested objects are flattened to the dotted keys ConfigManager.Set()
    # takes, so {"radar": {"home_lat": 45.0}} sets radar.home_lat without
    # replacing the rest of the radar object.
    changes = {k: v for k, v in FlattenKeys(update.root).items() if v is not None}

    ignored = [key for key in changes if not controller.configManager.Has(key)]
    for key in ignored:
        logger.warning(f"Ignoring unknown config key: {key}")
        changes.pop(key)

    if not changes:
        return {"status": "no changes", "ignored": ignored}

    # Checked before anything is set, so a bad value saves nothing at all.
    for key, validate in VALIDATORS.items():
        if key in changes:
            try:
                changes[key] = validate(changes[key])
            except ValueError as e:
                raise HTTPException(status_code=422, detail=str(e))

    # Set each changed value in the in-memory config.
    for key, value in changes.items():
        controller.configManager.Set(key, value)

    # A few keys are held by live objects rather than read per use, so apply
    # them now instead of waiting for a restart.
    if "log_level" in changes:
        SetLogLevel(changes["log_level"])
    if "history.contact_gap_seconds" in changes:
        controller.tracker.contact_gap_seconds = changes["history.contact_gap_seconds"]
    if "history.flush_seconds" in changes:
        controller.history.flush_seconds = changes["history.flush_seconds"]
    if "history.retention_days" in changes:
        controller.history.retention_days = changes["history.retention_days"]
    if "radar.home_airport" in changes:
        # Learn its name now rather than when a route first names it.
        controller.referenceResolver.Want(AIRPORT, changes["radar.home_airport"])

    # Persist the updated config to disk.
    success = controller.configManager.SaveConfig()

    if any(rebuilds_splitflap(key) for key in changes):
        controller.ReconfigureSplitFlap()

    return {"status": "saved" if success else "error", "ignored": ignored}
