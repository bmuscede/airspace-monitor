"""
Display timing read from config.json by the Controller.

_apply_display_settings() runs on every hardware cycle, and once at start-up
from the constructor, so an error here stops the service from starting at all.
"""
import pytest

from controller.controller import Controller
from controller.display_gate import DisplayGate, DEFAULT_REFRESH_SECONDS, DEFAULT_TELEMETRY_REFRESH_SECONDS
from controller.tracker import ContactTracker, DEFAULT_DISPLAY_HOLD_SECONDS


class StubConfig:
    def __init__(self, values):
        self.values = values

    def Get(self, key, default=None):
        return self.values.get(key, default)


def make_controller(values):
    """The real Controller methods, without building a Controller."""
    controller = Controller.__new__(Controller)
    controller.configManager = StubConfig(values)
    controller.tracker = ContactTracker(contact_gap_seconds=300, display_hold_seconds=0)
    controller.displayGate = DisplayGate()
    return controller


def test_display_timing_comes_from_config():
    controller = make_controller({
        "display.hold_seconds": 45,
        "display.refresh_seconds": 90,
        "display.telemetry_refresh_seconds": 0,
    })

    controller._apply_display_settings()

    assert controller.tracker.display_hold_seconds == 45
    assert controller.displayGate.refresh_seconds == 90
    # Zero is a real setting (never redraw for telemetry alone), not "unset".
    assert controller.displayGate.telemetry_refresh_seconds == 0


@pytest.mark.parametrize("bad", [None, "soon", True, float("nan")])
def test_unusable_display_timing_falls_back_to_the_defaults(bad):
    controller = make_controller({
        "display.hold_seconds": bad,
        "display.refresh_seconds": bad,
        "display.telemetry_refresh_seconds": bad,
    })

    controller._apply_display_settings()

    assert controller.tracker.display_hold_seconds == DEFAULT_DISPLAY_HOLD_SECONDS
    assert controller.displayGate.refresh_seconds == DEFAULT_REFRESH_SECONDS
    assert controller.displayGate.telemetry_refresh_seconds == DEFAULT_TELEMETRY_REFRESH_SECONDS