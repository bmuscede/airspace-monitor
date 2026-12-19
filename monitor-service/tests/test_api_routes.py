"""
The HTTP surface: which routes exist, and that they reach the Controller
through the dependency rather than a module global.

The route table is pinned so that moving an endpoint between routers can't
quietly drop or rename one the dashboard calls.
"""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from controller import api


EXPECTED_ROUTES = {
    ("GET", "/api/flights"),
    ("GET", "/api/state"),
    ("POST", "/api/mode"),
    ("GET", "/api/config"),
    ("POST", "/api/config"),
    ("GET", "/api/history/contacts"),
    ("GET", "/api/history/stats"),
    ("GET", "/api/history/days"),
    ("GET", "/api/history/days/{date}/contacts"),
    ("GET", "/api/history/aircraft/{hex}"),
    ("GET", "/api/history/summary"),
    ("GET", "/api/history/series"),
    ("GET", "/api/history/breakdown"),
    ("GET", "/api/history/heatmap"),
    ("GET", "/api/history/operators"),
    ("GET", "/api/history/regulars"),
    ("GET", "/api/history/rare"),
    ("GET", "/api/reference"),
    ("GET", "/api/reference/airports/{icao}"),
    ("GET", "/api/airlines/{icao}/logo"),
    ("GET", "/api/map/tiles/{z}/{x}/{y}.png"),
    ("GET", "/api/wifi"),
    ("POST", "/api/wifi"),
    ("DELETE", "/api/wifi/{ssid}"),
    ("GET", "/api/network/link"),
    ("GET", "/api/network/scan"),
    ("GET", "/api/splitflap/state"),
    ("GET", "/api/splitflap/ports"),
    ("GET", "/api/splitflap/modules"),
    ("POST", "/api/splitflap/test"),
    ("POST", "/api/splitflap/charsets"),
    ("DELETE", "/api/splitflap/charsets/{name}"),
    ("POST", "/api/splitflap/calibrate"),
    ("GET", "/api/system/info"),
    ("POST", "/api/git-pull"),
    ("GET", "/api/update-db"),
    ("POST", "/api/update-db"),
    ("POST", "/api/restart-service"),
    ("POST", "/api/shutdown"),
    ("GET", "/api/logs"),
    ("GET", "/api/logs/file"),
}


def _operations():
    """(method, path) -> OpenAPI operation, read from the published schema
    rather than FastAPI's internal route objects."""
    return {
        (method.upper(), path): operation
        for path, item in api.app.openapi()["paths"].items()
        for method, operation in item.items()
    }


class FakeConfig:
    def __init__(self):
        self.values = {"radar.home_lat": 45.0, "radar.home_airport": "", "log_level": "INFO"}
        self.saved = False

    def GetAll(self):
        return dict(self.values)

    def Get(self, key, default=None):
        return self.values.get(key, default)

    def Has(self, key):
        return key in self.values

    def Set(self, key, value):
        self.values[key] = value

    def SaveConfig(self):
        self.saved = True
        return True


@pytest.fixture
def controller():
    fake = SimpleNamespace(
        configManager=FakeConfig(),
        GetAircraft=lambda: [{"hex": "c05e2a"}],
        GetState=lambda: {"displayMode": "Split-Flap"},
        ToggleDisplayMode=lambda: "E-Ink",
        GetHistoryContacts=lambda before=None, before_id=None, limit=50: {
            "contacts": [], "before": before, "before_id": before_id, "limit": limit,
        },
        GetHistoryStats=lambda range_key: {"range": range_key},
        referenceResolver=SimpleNamespace(wanted=[]),
    )
    fake.referenceResolver.Want = lambda kind, code: fake.referenceResolver.wanted.append((kind, code))
    api.AttachController(fake)
    yield fake
    del api.app.state.controller


@pytest.fixture
def client():
    # Not entered as a context manager, so the lifespan's shutdown hook
    # never runs against the fake controller.
    return TestClient(api.app)


def test_route_table_is_unchanged():
    assert set(_operations()) == EXPECTED_ROUTES


def test_every_route_is_grouped_under_its_router_tag():
    untagged = [key for key, operation in _operations().items() if not operation.get("tags")]
    assert untagged == []


def test_routes_reach_the_attached_controller(client, controller):
    assert client.get("/api/flights").json() == [{"hex": "c05e2a"}]
    assert client.get("/api/state").json() == {"displayMode": "Split-Flap"}
    assert client.post("/api/mode").json() == {"mode": "E-Ink"}


def test_history_routes_pass_their_query_through(client, controller):
    body = client.get("/api/history/contacts", params={"before": 100.5, "before_id": 7, "limit": 20}).json()
    assert body == {"contacts": [], "before": 100.5, "before_id": 7, "limit": 20}
    assert client.get("/api/history/stats", params={"range": "week"}).json() == {"range": "week"}
    assert client.get("/api/history/stats", params={"range": "year"}).status_code == 422


def test_config_save_applies_known_keys_and_lists_the_rest(client, controller):
    body = client.post("/api/config", json={"radar": {"home_lat": 46.5}, "radar.typo": 1}).json()
    assert body == {"status": "saved", "ignored": ["radar.typo"]}
    assert controller.configManager.values["radar.home_lat"] == 46.5
    assert controller.configManager.saved


def test_routes_answer_503_before_a_controller_is_attached(client):
    assert not hasattr(api.app.state, "controller")
    assert client.get("/api/flights").status_code == 503


def test_the_home_airport_is_stored_as_an_icao_code_and_resolved(client, controller):
    body = client.post("/api/config", json={"radar": {"home_airport": " cyow"}}).json()
    assert body == {"status": "saved", "ignored": []}
    assert controller.configManager.values["radar.home_airport"] == "CYOW"
    assert controller.referenceResolver.wanted == [("airport", "CYOW")]


def test_a_home_airport_that_is_not_an_icao_code_saves_nothing(client, controller):
    response = client.post("/api/config", json={"radar.home_airport": "Ottawa", "radar.home_lat": 1.0})
    assert response.status_code == 422
    assert "ICAO" in response.json()["detail"]
    assert controller.configManager.values["radar.home_lat"] == 45.0
    assert not controller.configManager.saved
