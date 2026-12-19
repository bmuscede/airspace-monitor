"""
The split-flap's live side, for the dashboard: what the modules report, how
each module has fared, the tests the Settings page runs, calibration on
demand, rebuilding the driver when its settings change, and the character
set endpoints.

No serial port anywhere. The driver's own bookkeeping is driven by feeding
it state reports directly; everything above it uses a stand-in driver.
"""
import json
import threading

import pytest
from fastapi.testclient import TestClient

from controller import api
from controller.routes.config import rebuilds_splitflap
from display.splitflap_display import TEST_HOLD_SECONDS, SplitFlapDisplay, SplitFlapUnavailable
from splitflap.config import SplitFlapConfig
from splitflap.driver import SplitFlapDriver
from splitflap.protocol import FirmwareInfo, ModuleState, RawModule, SplitFlapModuleStatus, SplitFlapStatus
from utils.config import ConfigManager

from tests.test_splitflap_display import DEFAULT_FLAPS, LOGO_FLAPS, FakeClock, make_aircraft


# ---- the driver's module history --------------------------------------------------------------

def make_driver(channels=3, rehome=True, max_attempts=2):
    config = SplitFlapConfig.from_service_section({
        "channels": list(range(channels)),
        "charsets": {"default": {"flaps": DEFAULT_FLAPS}},
        "auto_rehome": {"enabled": rehome, "max_attempts": max_attempts, "window_seconds": 600,
                        "backoff_seconds": 0},
    })
    driver = SplitFlapDriver(config)
    # Never opened: queued messages just sit there.
    driver._connected = True
    return driver


def report(driver, *states):
    driver._on_state([RawModule(int(state), 0, False, False, 0, 0) for state in states], True)


def test_module_health_starts_unknown_until_the_firmware_reports():
    driver = make_driver()
    driver._connected = False

    health = driver.module_health()

    assert [(m.position, m.channel, m.state) for m in health] == [
        (0, 0, ModuleState.UNKNOWN), (1, 1, ModuleState.UNKNOWN), (2, 2, ModuleState.UNKNOWN)]
    assert all(m.rehome_count == 0 and m.last_rehome_at is None and not m.gave_up for m in health)


def test_automatic_rehomes_are_counted_and_timed_per_module():
    driver = make_driver()
    report(driver, ModuleState.NORMAL, ModuleState.NORMAL, ModuleState.NORMAL)
    report(driver, ModuleState.NORMAL, ModuleState.SENSOR_ERROR, ModuleState.NORMAL)
    report(driver, ModuleState.NORMAL, ModuleState.NORMAL, ModuleState.NORMAL)

    health = driver.module_health()

    assert [m.rehome_count for m in health] == [0, 1, 0]
    assert health[1].last_rehome_at is not None
    assert health[1].state is ModuleState.NORMAL


def test_a_module_that_stays_lost_is_given_up_on():
    driver = make_driver(max_attempts=2)
    for _ in range(4):
        report(driver, ModuleState.NORMAL, ModuleState.SENSOR_ERROR, ModuleState.NORMAL)

    module = driver.module_health()[1]

    assert module.gave_up is True
    assert module.rehome_count == 2


def test_a_manual_rehome_clears_giving_up_but_is_not_counted():
    driver = make_driver(max_attempts=1)
    for _ in range(3):
        report(driver, ModuleState.NORMAL, ModuleState.SENSOR_ERROR, ModuleState.NORMAL)

    driver.rehome()

    module = driver.module_health()[1]
    assert module.gave_up is False
    assert module.rehome_count == 1


def test_the_port_is_the_configured_one_until_one_is_open():
    assert make_driver().port is None

    config = SplitFlapConfig.from_service_section({"channels": [0], "port": "/dev/ttyUSB3"})
    assert SplitFlapDriver(config).port == "/dev/ttyUSB3"


# ---- the display's live side -------------------------------------------------------------------

class LiveDriver:
    """A stand-in driver with a status to report and a record of what it was asked."""

    def __init__(self, config, connected=True, health=None):
        self.config = config
        self.port = "/dev/ttyUSB0"
        self.shown = []
        self.calls = []
        self.connected = connected
        self.flap_index = [0] * len(config.positions)
        self.health = health or []

    @property
    def num_positions(self):
        return len(self.config.positions)

    def status(self):
        modules = tuple(
            SplitFlapModuleStatus(channel=p.channel, position=i, state=ModuleState.NORMAL,
                                  flap_index=self.flap_index[i], token=p.charset.token(self.flap_index[i]),
                                  moving=False, home_sensor=False, missed_home=0, unexpected_home=0)
            for i, p in enumerate(self.config.positions))
        firmware = FirmwareInfo(1, 1000, "a1b2c3d", "Dec 12 2026", "linux", DEFAULT_FLAPS)
        return SplitFlapStatus(self.connected, modules, True, firmware, 0.0)

    def show(self, tokens, align="left", force_rotation=False):
        self.shown.append((list(tokens), align, force_rotation))
        missing = []
        for i, token in enumerate(tokens):
            if token is None or i >= self.num_positions:
                continue
            index = self.config.positions[i].charset.lookup(token)
            if index is None:
                missing.append(token)
            else:
                self.flap_index[i] = index
        return missing

    def rehome(self, positions=None):
        self.calls.append("rehome")

    def module_health(self):
        return self.health

    def close(self):
        self.calls.append("close")


def live_display(tmp_path, rows=(4, 4), enabled=False, **driver_args):
    positions = sum(rows)
    channels = [{"channel": i, "charset": "logos" if i == 0 else "default"} for i in range(positions)]
    (tmp_path / "config.json").write_text(json.dumps({
        "splitflap": {
            "enabled": enabled,
            "rows": list(rows),
            "channels": channels,
            "charsets": {"default": {"flaps": DEFAULT_FLAPS}, "logos": {"flaps": LOGO_FLAPS}},
            "calibration": {"calibrated": True},
        },
    }), encoding="utf-8")
    display = SplitFlapDisplay(ConfigManager(str(tmp_path)))
    display._rows = display._buildConfig().row_spans()
    display._driver = LiveDriver(display._buildConfig(), **driver_args)
    display._clock = FakeClock(100.0)
    return display


def test_an_off_display_reports_nothing_but_whether_it_is_calibrating(tmp_path):
    display = live_display(tmp_path)
    display._driver = None

    assert display.State() == {"connected": None, "port": None, "firmware": None,
                               "last_write_at": None, "showing": None, "calibrating": False,
                               "last_calibration": None}
    assert display.ModuleHealth() == []


def test_the_state_is_what_the_modules_report_row_by_row(tmp_path):
    display = live_display(tmp_path)
    display.write_flight_data(make_aircraft(flight="ACA857", origin="", destination=""))

    state = display.State()

    assert state["connected"] is True
    assert state["port"] == "/dev/ttyUSB0"
    assert state["firmware"] == "a1b2c3d Dec 12 2026"
    assert state["last_write_at"] is not None
    # The flight on the top row (its logo flap first), the type below.
    assert state["showing"] == [["ACA", "8", "5", "7"], ["B", "7", "8", "9"]]


def test_nothing_is_said_to_be_showing_while_disconnected(tmp_path):
    display = live_display(tmp_path, connected=False)

    state = display.State()

    assert state["connected"] is False
    assert state["showing"] is None


def test_module_health_names_how_each_module_is_doing(tmp_path):
    from splitflap.driver import ModuleHealthInfo
    health = [
        ModuleHealthInfo(0, 0, ModuleState.NORMAL, 0, None, False),
        ModuleHealthInfo(1, 1, ModuleState.NORMAL, 2, 1700.0, False),
        ModuleHealthInfo(2, 2, ModuleState.LOOK_FOR_HOME, 0, None, False),
        ModuleHealthInfo(3, 3, ModuleState.SENSOR_ERROR, 3, 1800.0, True),
        ModuleHealthInfo(4, 4, ModuleState.PANIC, 0, None, False),
        ModuleHealthInfo(5, 5, ModuleState.UNKNOWN, 0, None, False),
    ]
    display = live_display(tmp_path, health=health)

    states = [module["state"] for module in display.ModuleHealth()]

    assert states == ["homed", "rehomed", "homing", "gave_up", "fault", "unknown"]
    assert display.ModuleHealth()[1]["last_rehome_at"] == 1700.0


def test_a_text_test_shows_from_the_left_and_names_what_is_missing(tmp_path):
    display = live_display(tmp_path)

    missing = display.RunTest("text", "{ACA}HI{ACA}{ZZZ}")

    tokens, align, _ = display._driver.shown[-1]
    assert tokens == ["ACA", "H", "I", "ACA", "ZZZ"]
    assert align == "left"
    # The logo is only on the first flap's spool; ZZZ is on none.
    assert missing == ["ACA", "ZZZ"]


def test_a_test_holds_the_flaps_then_the_loop_takes_them_back(tmp_path):
    display = live_display(tmp_path)
    aircraft = make_aircraft()
    display.write_flight_data(aircraft)
    written = len(display._driver.shown)

    display.RunTest("text", "HELLO")
    display.write_flight_data(aircraft)
    assert len(display._driver.shown) == written + 1, "the hardware loop wrote over a test"

    display._clock.now += TEST_HOLD_SECONDS["text"] + 1
    display.write_flight_data(aircraft)
    # The same aircraft as before the test, written again because the flaps changed under it.
    assert len(display._driver.shown) == written + 2


def test_cycling_turns_every_module_once_and_leaves_it_where_it_was(tmp_path):
    display = live_display(tmp_path)
    display._driver.flap_index = [1, 2, 3, 4, 5, 6, 7, 8]
    before = [m.token for m in display._driver.status().positions]

    display.RunTest("cycle")

    tokens, _, force_rotation = display._driver.shown[-1]
    assert force_rotation is True
    assert tokens == before


def test_a_rehome_test_rehomes(tmp_path):
    display = live_display(tmp_path)

    assert display.RunTest("rehome") == []
    assert display._driver.calls == ["rehome"]


def test_tests_are_refused_while_calibrating_or_off(tmp_path):
    display = live_display(tmp_path)
    display._calibrating.set()
    with pytest.raises(SplitFlapUnavailable, match="calibrating"):
        display.RunTest("rehome")

    display._calibrating.clear()
    display._driver = None
    with pytest.raises(SplitFlapUnavailable, match="off"):
        display.RunTest("rehome")


def test_text_that_does_not_parse_is_a_value_error(tmp_path):
    display = live_display(tmp_path)

    with pytest.raises(ValueError):
        display.RunTest("text", "{ACA")


def test_calibration_runs_once_at_a_time(tmp_path):
    display = live_display(tmp_path)
    release = threading.Event()
    started = threading.Event()

    class Slow(LiveDriver):
        def rehome(self, positions=None):
            started.set()
            release.wait(5)

        def wait_until_idle(self, positions=None, timeout=60.0):
            return False

    display._driver = Slow(display._driver.config)
    display.StartCalibration()
    assert started.wait(5)

    with pytest.raises(SplitFlapUnavailable, match="already calibrating"):
        display.StartCalibration()
    # The bring-up path is refused too rather than starting a second pass.
    assert display.Calibrate(force=True) is False

    release.set()
    for _ in range(100):
        if not display.calibrating:
            break
        threading.Event().wait(0.05)
    assert display.calibrating is False

    # How it ended is reported, so the dashboard can say why without the log.
    result = display.State()["last_calibration"]
    assert result["saved"] is False
    assert result["reason"] == "The modules did not finish homing in time."


def test_calibration_needs_a_display(tmp_path):
    display = live_display(tmp_path)
    display._driver = None

    with pytest.raises(SplitFlapUnavailable, match="off"):
        display.StartCalibration()


def test_reconfigure_closes_the_driver_and_builds_one_from_the_config(tmp_path, monkeypatch):
    display = live_display(tmp_path)
    old = display._driver
    opened = []

    def fake_open():
        opened.append(display._configManager.Get("splitflap.rows"))

    monkeypatch.setattr(display, "_open", fake_open)
    display._configManager.Set("splitflap.rows", [8])

    display.Reconfigure()

    assert old.calls == ["close"]
    assert display._driver is None
    assert opened == [[8]]


def test_a_closed_display_is_not_reopened(tmp_path, monkeypatch):
    display = live_display(tmp_path)
    monkeypatch.setattr(display, "_open", lambda: pytest.fail("reopened after Close()"))

    display.Close()
    display.Reconfigure()


@pytest.mark.parametrize("key,rebuilds", [
    ("splitflap.channels", True),
    ("splitflap.rows", True),
    ("splitflap.enabled", True),
    ("splitflap.port", True),
    ("splitflap.charsets.logos.flaps", True),
    ("splitflap.auto_rehome.max_attempts", True),
    ("splitflap.page_seconds", False),
    ("splitflap.calibration.calibrated", False),
    ("splitflap.channelsx", False),
    ("radar.home_lat", False),
])
def test_only_settings_the_driver_is_built_from_rebuild_it(key, rebuilds):
    assert rebuilds_splitflap(key) is rebuilds


# ---- character sets in the config --------------------------------------------------------------

def test_a_removed_set_stays_removed_across_a_restart(tmp_path):
    manager = ConfigManager(str(tmp_path))
    assert "alternate" in manager.Get("splitflap.charsets")

    assert manager.Delete("splitflap.charsets.alternate") is True
    manager.SaveConfig()

    reloaded = ConfigManager(str(tmp_path))
    assert "alternate" not in reloaded.Get("splitflap.charsets")
    assert reloaded.Has("splitflap.charsets.alternate.flaps") is False
    assert reloaded.Get("splitflap.charsets.alternate") is None
    # Merging still fills in what is not user-named.
    assert reloaded.Get("splitflap.auto_rehome.enabled") is True


def test_deleting_a_missing_key_says_so(tmp_path):
    manager = ConfigManager(str(tmp_path))

    assert manager.Delete("splitflap.charsets.nothing") is False
    assert manager.Delete("no.such.path") is False
    assert manager.Delete("") is False


# ---- the routes ---------------------------------------------------------------------------------

class FakeController:
    def __init__(self, tmp_path, display=None, channels=None):
        self.configManager = ConfigManager(str(tmp_path))
        if channels is not None:
            self.configManager.Set("splitflap.channels", channels)
        self.display = display
        self.reconfigured = 0

    def SplitFlap(self):
        return self.display

    def ReconfigureSplitFlap(self):
        self.reconfigured += 1


@pytest.fixture
def serve():
    client = TestClient(api.app)

    def attach(controller):
        api.AttachController(controller)
        return client

    yield attach
    if hasattr(api.app.state, "controller"):
        del api.app.state.controller


def test_development_mode_reports_an_empty_display_and_refuses_actions(tmp_path, serve):
    client = serve(FakeController(tmp_path))

    assert client.get("/api/splitflap/state").json() == {
        "connected": None, "port": None, "firmware": None, "last_write_at": None, "showing": None,
        "calibrating": False, "last_calibration": None}
    assert client.get("/api/splitflap/modules").json() == []
    for path, body in (("/api/splitflap/test", {"test": "rehome"}), ("/api/splitflap/calibrate", None)):
        response = client.post(path, json=body)
        assert response.status_code == 409
        assert "development mode" in response.json()["detail"]


def test_the_routes_serve_the_display(tmp_path, serve):
    display = live_display(tmp_path)
    client = serve(FakeController(tmp_path, display))

    state = client.get("/api/splitflap/state").json()
    assert state["connected"] is True and state["calibrating"] is False

    response = client.post("/api/splitflap/test", json={"test": "text", "text": "{ACA}HI{ZZZ}"})
    assert response.status_code == 200
    assert response.json() == {"missing": ["ZZZ"]}

    assert client.post("/api/splitflap/test", json={"test": "text", "text": "  "}).status_code == 422
    bad = client.post("/api/splitflap/test", json={"test": "text", "text": "{ACA"})
    assert bad.status_code == 422 and bad.json()["detail"].startswith("The text does not parse")


def test_a_test_during_calibration_is_a_conflict(tmp_path, serve):
    display = live_display(tmp_path)
    display._calibrating.set()
    client = serve(FakeController(tmp_path, display))

    response = client.post("/api/splitflap/test", json={"test": "cycle"})

    assert response.status_code == 409
    assert "calibrating" in response.json()["detail"]


def test_calibrate_answers_as_soon_as_it_starts(tmp_path, serve):
    started = []

    class Display:
        def StartCalibration(self):
            started.append(True)

    client = serve(FakeController(tmp_path, Display()))

    response = client.post("/api/splitflap/calibrate")

    assert response.status_code == 202
    assert started == [True]


def test_the_port_list_survives_having_no_way_to_list_ports(tmp_path, serve, monkeypatch):
    client = serve(FakeController(tmp_path))

    def broken():
        raise RuntimeError("pyserial is required")

    monkeypatch.setattr(SplitFlapDriver, "listPorts", staticmethod(broken))
    assert client.get("/api/splitflap/ports").json() == []

    class Port:
        def __init__(self, device, description):
            self.device, self.description = device, description

    monkeypatch.setattr(SplitFlapDriver, "listPorts",
                        staticmethod(lambda: [Port("/dev/ttyS0", "n/a"), Port("/dev/ttyUSB0", "CP2102 USB to UART")]))
    assert client.get("/api/splitflap/ports").json() == [
        {"device": "/dev/ttyS0", "description": None},
        {"device": "/dev/ttyUSB0", "description": "CP2102 USB to UART"},
    ]


def test_a_set_is_added_to_the_config_and_saved(tmp_path, serve):
    controller = FakeController(tmp_path)
    client = serve(controller)

    response = client.post("/api/splitflap/charsets", json={"name": "logos", "flaps": [" ", "ACA", "WJA"]})

    assert response.status_code == 201
    assert ConfigManager(str(tmp_path)).Get("splitflap.charsets.logos") == {"flaps": [" ", "ACA", "WJA"]}
    # Nothing uses it yet, so the driver is left alone.
    assert controller.reconfigured == 0


@pytest.mark.parametrize("body,status,detail", [
    ({"name": "default", "flaps": ["A"]}, 409, "There is already a set named default."),
    ({"name": "alternate", "flaps": ["A"]}, 409, "There is already a set named alternate."),
    ({"name": "_hidden", "flaps": ["A"]}, 422, "A set name cannot start with _"),
    ({"name": "blank", "flaps": ["A", ""]}, 422, "every flap must be a non-empty string"),
])
def test_a_set_that_cannot_be_added_says_why(tmp_path, serve, body, status, detail):
    client = serve(FakeController(tmp_path))

    response = client.post("/api/splitflap/charsets", json=body)

    assert response.status_code == status
    assert detail in response.json()["detail"]


def test_an_unused_set_is_removed(tmp_path, serve):
    client = serve(FakeController(tmp_path, channels=[0, {"channel": 1, "charset": "default"}]))

    response = client.delete("/api/splitflap/charsets/alternate")

    assert response.status_code == 200
    assert "alternate" not in ConfigManager(str(tmp_path)).Get("splitflap.charsets")


@pytest.mark.parametrize("name,channels,status,detail", [
    ("default", [], 409, "The default set is required"),
    ("nothing", [], 404, "There is no set named nothing."),
    ("alternate", [{"channel": 0, "charset": "alternate"}], 409, "Flap 1 still uses alternate. Move it"),
    ("alternate", [0, {"channel": 1, "charset": "alternate"}, {"channel": 2, "charset": "alternate"}],
     409, "Flaps 2, 3 still use alternate. Move them"),
])
def test_a_set_that_cannot_be_removed_says_why(tmp_path, serve, name, channels, status, detail):
    client = serve(FakeController(tmp_path, channels=channels))

    response = client.delete(f"/api/splitflap/charsets/{name}")

    assert response.status_code == status
    assert detail in response.json()["detail"]


def test_saving_flap_settings_rebuilds_the_driver(tmp_path, serve):
    controller = FakeController(tmp_path)
    client = serve(controller)

    client.post("/api/config", json={"splitflap.page_seconds": 30})
    assert controller.reconfigured == 0

    client.post("/api/config", json={"splitflap": {"rows": [4, 4]}})
    assert controller.reconfigured == 1
