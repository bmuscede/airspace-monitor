import re
from typing import Any, Callable, Dict, List

from fastapi import APIRouter, HTTPException
from pydantic import RootModel

from controller.reference import AIRPORT
from controller.routes.deps import ControllerDep
from splitflap.config import SplitFlapCharset, token_label
from utils.config import AirportSetting, BoolSetting, FlattenKeys, TimeOfDaySetting, WeekdaysSetting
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
    "splitflap.quiet_hours.enabled": BoolSetting,
    "splitflap.quiet_hours.start": TimeOfDaySetting,
    "splitflap.quiet_hours.end": TimeOfDaySetting,
    "splitflap.quiet_hours.days": WeekdaysSetting,
    "splitflap.quiet_hours.blank": BoolSetting,
}

# A character set's fallback flap: shown when text asks the set for something
# it does not carry. Optional, so the key only exists once someone chooses
# one, and the sets themselves are named by the user. Saving "" removes it,
# which hands the choice back to the service (the blank flap if the set has
# one, otherwise the module stays where it is).
CHARSET_KEY = re.compile(r"^splitflap\.charsets\.([A-Za-z0-9_-]{1,32})\.(flaps|fallback)$")


def _charset_keys(changes: Dict[str, Any], charsets: Dict[str, Any], suffix: str) -> Dict[str, str]:
    """The changed keys that are `suffix` of a set the config has as an object, mapped to the set's name."""
    found = {}
    for key in changes:
        match = CHARSET_KEY.match(key)
        if match and match.group(2) == suffix and isinstance(charsets.get(match.group(1)), dict):
            found[key] = match.group(1)
    return found


def check_charsets(changes: Dict[str, Any], charsets: Dict[str, Any]) -> List[str]:
    """
    Checks every set whose flaps or fallback this save changes, as it will be
    after the save: a fallback has to be one of the set's flaps, including
    after the flaps change under it. Returns the fallback keys to remove
    (sent as ""). Raises ValueError with a sentence for the dashboard.
    """
    removals = []
    names = set(_charset_keys(changes, charsets, "flaps").values()) | set(_charset_keys(changes, charsets, "fallback").values())
    for name in sorted(names):
        spec = charsets[name]
        flaps_key = f"splitflap.charsets.{name}.flaps"
        fallback_key = f"splitflap.charsets.{name}.fallback"
        flaps = changes.get(flaps_key, spec.get("flaps"))
        fallback = changes[fallback_key] if fallback_key in changes else spec.get("fallback", ...)

        if fallback == "":
            removals.append(fallback_key)
            fallback = ...
        elif fallback is not ... and fallback is not None and not isinstance(fallback, str):
            raise ValueError(f"The fallback flap of {name} has to be one of its flaps.")

        try:
            SplitFlapCharset(name, flaps, spec.get("aliases"), **({} if fallback is ... else {"fallback": fallback}))
        except ValueError as e:
            if fallback is not ... and fallback is not None and "fallback" in str(e):
                if fallback_key in changes:
                    raise ValueError(f"{token_label(fallback)} is not one of the flaps in {name}, "
                                     f"so it cannot be its fallback.")
                raise ValueError(f"{name} falls back to {token_label(fallback)}, which these flaps leave out. "
                                 f"Choose another fallback flap first.")
            raise ValueError(f"The flaps in {name} cannot be used: {e}.")
    return removals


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

    # A set's fallback is a key only once it has been chosen, so it is known
    # here by its shape rather than by Has().
    charsets = controller.configManager.Get("splitflap.charsets") or {}
    fallbacks = _charset_keys(changes, charsets, "fallback")
    ignored = [key for key in changes if key not in fallbacks and not controller.configManager.Has(key)]
    for key in ignored:
        logger.warning(f"Ignoring unknown config key: {key}")
        changes.pop(key)

    if not changes:
        return {"status": "no changes", "ignored": ignored}

    # Checked before anything is set, so a bad value saves nothing at all.
    try:
        for key, validate in VALIDATORS.items():
            if key in changes:
                changes[key] = validate(changes[key])
        removals = check_charsets(changes, charsets)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    # Set each changed value in the in-memory config.
    for key in removals:
        changes.pop(key)
        controller.configManager.Delete(key)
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

    if any(rebuilds_splitflap(key) for key in [*changes, *removals]):
        controller.ReconfigureSplitFlap()

    return {"status": "saved" if success else "error", "ignored": ignored}
