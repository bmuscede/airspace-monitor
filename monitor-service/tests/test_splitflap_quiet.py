"""
Quiet hours and the per-set fallback flap: the window itself, the display
holding still inside it, and what POST /api/config accepts for both.
"""
from datetime import datetime

import pytest

from display.quiet_hours import QuietHours
from utils.config import ConfigManager

from tests.test_splitflap_display import make_aircraft
from tests.conftest import SplitFlapController
from tests.test_splitflap_live import live_display

EVERY_DAY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def window(start="22:00", end="07:00", days=EVERY_DAY, enabled=True, blank=True):
    return {"enabled": enabled, "start": start, "end": end, "days": days, "blank": blank}


# 18 Dec 2026 is a Friday.
def at(day, hhmm):
    hours, minutes = map(int, hhmm.split(":"))
    return datetime(2026, 12, day, hours, minutes)


# ---- the window ---------------------------------------------------------------------------------

@pytest.mark.parametrize("when,quiet", [
    (at(18, "21:59"), False),
    (at(18, "22:00"), True),
    (at(18, "23:59"), True),
    (at(19, "00:00"), True),
    (at(19, "06:59"), True),
    (at(19, "07:00"), False),
    (at(19, "12:00"), False),
])
def test_an_overnight_window_runs_from_start_to_end(when, quiet):
    assert QuietHours.from_config(window()).active(when) is quiet


@pytest.mark.parametrize("when,quiet", [
    (at(18, "22:30"), True),     # Friday night
    (at(19, "06:30"), True),     # Saturday morning: still Friday night's window
    (at(19, "22:30"), False),    # Saturday night
    (at(20, "06:30"), False),    # Sunday morning: that was Saturday night's
    (at(17, "06:30"), False),    # Friday morning: Thursday night's
])
def test_a_window_belongs_to_the_night_it_opens_on(when, quiet):
    assert QuietHours.from_config(window(days=["fri"])).active(when) is quiet


def test_a_window_inside_one_day():
    hours = QuietHours.from_config(window(start="13:00", end="15:30", days=["fri"]))

    assert hours.active(at(18, "12:59")) is False
    assert hours.active(at(18, "13:00")) is True
    assert hours.active(at(18, "15:29")) is True
    assert hours.active(at(18, "15:30")) is False
    assert hours.active(at(19, "14:00")) is False


@pytest.mark.parametrize("section", [
    None,
    window(enabled=False),
    window(start="07:00", end="07:00"),        # an empty window
    window(start="25:00"),                     # unusable: off, not the display
    window(days=[]),
    {"enabled": "yes", "start": "22:00", "end": "07:00"},
])
def test_quiet_hours_that_are_off_empty_or_broken_never_hold_the_flaps(section):
    assert QuietHours.from_config(section) is None


def test_a_window_with_no_days_saved_means_every_night():
    hours = QuietHours.from_config({"enabled": True, "start": "22:00", "end": "07:00"})

    assert hours.days == frozenset(EVERY_DAY)
    assert hours.blank is True
    assert hours.end_text == "07:00"


# ---- the display inside the window --------------------------------------------------------------

def quiet_display(tmp_path, now, **section):
    display = live_display(tmp_path)
    display._configManager.Set("splitflap.quiet_hours", window(**section))
    display._now = lambda: now[0]
    return display


def test_the_flaps_blank_once_as_the_window_opens_then_hold_still(tmp_path):
    now = [at(18, "21:58")]
    display = quiet_display(tmp_path, now)
    driver = display._driver

    display.write_flight_data(make_aircraft())
    assert len(driver.shown) == 1

    now[0] = at(18, "22:01")
    display.write_flight_data(make_aircraft())
    display.write_flight_data(make_aircraft(hex="c09999", flight="WJA455"))
    assert len(driver.shown) == 2, "the window should blank the flaps once and then hold them"
    assert driver.shown[-1][0] == [" "] * driver.num_positions
    assert display.State()["quiet"] is True

    now[0] = at(19, "07:00")
    display.write_flight_data(make_aircraft(hex="c09999", flight="WJA455"))
    assert len(driver.shown) == 3
    assert driver.shown[-1][0][0] == "WJA"
    assert display.State()["quiet"] is False


def test_without_blanking_the_flaps_keep_what_they_showed(tmp_path):
    now = [at(18, "21:58")]
    display = quiet_display(tmp_path, now, blank=False)
    driver = display._driver
    display.write_flight_data(make_aircraft())

    now[0] = at(18, "23:00")
    display.write_flight_data(make_aircraft(hex="c09999", flight="WJA455"))

    assert len(driver.shown) == 1


def test_a_test_from_the_dashboard_still_runs_inside_the_window_and_is_blanked_after(tmp_path):
    now = [at(18, "23:00")]
    display = quiet_display(tmp_path, now)
    driver = display._driver
    display.write_flight_data(make_aircraft())
    blanked = len(driver.shown)

    display.RunTest("text", "HELLO")
    assert len(driver.shown) == blanked + 1

    display._clock.now += 120
    display.write_flight_data(make_aircraft())
    assert driver.shown[-1][0] == [" "] * driver.num_positions


# ---- saving quiet hours and fallbacks -----------------------------------------------------------

def test_quiet_hours_are_saved_tidied(tmp_path, serve):
    client = serve(SplitFlapController(tmp_path))

    response = client.post("/api/config", json={"splitflap": {"quiet_hours": {
        "enabled": True, "start": " 23:15", "end": "06:45", "days": ["Sunday", "fri", "thu"], "blank": False}}})

    assert response.status_code == 200 and response.json()["ignored"] == []
    saved = ConfigManager(str(tmp_path)).Get("splitflap.quiet_hours")
    assert saved == {"enabled": True, "start": "23:15", "end": "06:45", "days": ["thu", "fri", "sun"], "blank": False}


@pytest.mark.parametrize("body,detail", [
    ({"splitflap.quiet_hours.start": "10pm"}, "is not a time of day"),
    ({"splitflap.quiet_hours.days": []}, "Choose at least one night"),
    ({"splitflap.quiet_hours.days": ["someday"]}, "is not a day"),
    ({"splitflap.quiet_hours.enabled": 1}, "is not true or false"),
])
def test_quiet_hours_that_make_no_sense_are_refused_and_nothing_is_saved(tmp_path, serve, body, detail):
    client = serve(SplitFlapController(tmp_path))

    response = client.post("/api/config", json={**body, "splitflap.page_seconds": 5})

    assert response.status_code == 422
    assert detail in response.json()["detail"]
    assert ConfigManager(str(tmp_path)).Get("splitflap.page_seconds") != 5


def test_a_fallback_flap_is_saved_and_rebuilds_the_driver(tmp_path, serve):
    controller = SplitFlapController(tmp_path)
    client = serve(controller)

    response = client.post("/api/config", json={"splitflap.charsets.default.fallback": "?"})

    assert response.status_code == 200 and response.json()["ignored"] == []
    assert ConfigManager(str(tmp_path)).Get("splitflap.charsets.default.fallback") == "?"
    assert controller.reconfigured == 1


def test_an_empty_fallback_hands_the_choice_back_to_the_service(tmp_path, serve):
    controller = SplitFlapController(tmp_path)
    client = serve(controller)
    client.post("/api/config", json={"splitflap.charsets.default.fallback": "?"})

    response = client.post("/api/config", json={"splitflap.charsets.default.fallback": ""})

    assert response.status_code == 200
    assert "fallback" not in ConfigManager(str(tmp_path)).Get("splitflap.charsets.default")
    assert controller.reconfigured == 2


@pytest.mark.parametrize("body,detail", [
    ({"splitflap.charsets.default.fallback": "ACA"}, "{ACA} is not one of the flaps in default"),
    ({"splitflap.charsets.default.fallback": 3}, "has to be one of its flaps"),
])
def test_a_fallback_that_is_not_a_flap_is_refused(tmp_path, serve, body, detail):
    client = serve(SplitFlapController(tmp_path))

    response = client.post("/api/config", json=body)

    assert response.status_code == 422
    assert detail in response.json()["detail"]


def test_flaps_cannot_drop_the_fallback_from_under_it(tmp_path, serve):
    client = serve(SplitFlapController(tmp_path))
    client.post("/api/config", json={"splitflap.charsets.default.fallback": "?"})

    refused = client.post("/api/config", json={"splitflap.charsets.default.flaps": [" ", "A", "B"]})
    assert refused.status_code == 422
    assert "Choose another fallback flap first" in refused.json()["detail"]

    # Changing both together is how the dashboard does it.
    response = client.post("/api/config", json={"splitflap.charsets.default.flaps": [" ", "A", "B"],
                                                "splitflap.charsets.default.fallback": ""})
    assert response.status_code == 200
    assert ConfigManager(str(tmp_path)).Get("splitflap.charsets.default") == {"flaps": [" ", "A", "B"]}


def test_a_fallback_for_a_set_that_does_not_exist_is_ignored(tmp_path, serve):
    client = serve(SplitFlapController(tmp_path))

    response = client.post("/api/config", json={"splitflap.charsets.nothing.fallback": "A"})

    assert response.json() == {"status": "no changes", "ignored": ["splitflap.charsets.nothing.fallback"]}
