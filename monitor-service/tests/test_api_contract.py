"""
The endpoints the dashboard calls that are part of the contract but not built.

Until each is implemented, a read answers 200 with an empty value of its
model, so the page renders its empty state, and an action, file or image
answers 501 with a sentence the dashboard's error dialog shows. Each later
change that builds one of these replaces its case here with real tests.
"""
import pytest
from fastapi.testclient import TestClient

from controller import api


@pytest.fixture
def client():
    return TestClient(api.app)


EMPTY_READS = [
    ("/api/history/days", []),
    ("/api/history/days/2026-12-17/contacts", []),
    ("/api/history/aircraft/C05E2A", {"hex": "c05e2a", "total": 0, "visits": []}),
    ("/api/history/breakdown?range=7d", {
        "range": "7d", "contact_count": 0, "operators": [], "operator_count": 0,
        "types": [], "type_count": 0, "closeness": [], "routes": [],
    }),
    ("/api/history/series?range=today", {"range": "today", "unit": "hour", "points": [], "average": 0.0}),
    ("/api/history/series?range=90d", {"range": "90d", "unit": "day", "points": [], "average": 0.0}),
    ("/api/history/operators?range=30d", {"range": "30d", "visit_count": 0, "operators": []}),
    ("/api/history/regulars", []),
    ("/api/history/rare", []),
    ("/api/reference", {"airlines": {}, "airports": {}, "aircraft_types": {}}),
    ("/api/network/link", {
        "interface": "wlan0", "ssid": None, "signal_dbm": None, "ip_address": None,
        "hostname": None, "connected_since": None,
    }),
    ("/api/network/scan", []),
    ("/api/splitflap/state", {"connected": None, "port": None, "firmware": None, "last_write_at": None, "showing": None}),
    ("/api/splitflap/ports", []),
    ("/api/splitflap/modules", []),
    ("/api/system/info", {
        "version": None, "started_at": None, "aircraft_db": None,
        "live_log_bytes": None, "history_db_bytes": None,
    }),
    ("/api/update-db", {"updating": False, "progress": None, "started_at": None, "finished_at": None, "error": None}),
]


@pytest.mark.parametrize("path,expected", EMPTY_READS)
def test_unbuilt_reads_answer_an_empty_value(client, path, expected):
    response = client.get(path)
    assert response.status_code == 200
    assert response.json() == expected


def test_empty_summary_is_complete_and_says_its_range(client):
    body = client.get("/api/history/summary", params={"range": "30d"}).json()
    assert body["range"] == "30d"
    assert body["contact_count"] == 0
    assert body["previous_contact_count"] is None
    assert body["contact_series"] == []
    assert body["records"] == {"closest": None, "highest": None, "fastest": None, "longest": None, "most_visits": None}
    assert body["since"] <= body["until"]


def test_empty_heatmap_is_a_full_grid_of_zeros(client):
    body = client.get("/api/history/heatmap", params={"days": 28}).json()
    assert body["days"] == 28
    assert len(body["averages"]) == 7
    assert all(row == [0.0] * 24 for row in body["averages"])


UNBUILT_ACTIONS = [
    ("GET", "/api/airlines/ACA/logo", None),
    ("GET", "/api/map/tiles/10/301/366.png", None),
    ("GET", "/api/logs/file", None),
    ("POST", "/api/splitflap/test", {"test": "rehome"}),
    ("POST", "/api/splitflap/charsets", {"name": "logos", "flaps": [" ", "ACA"]}),
    ("DELETE", "/api/splitflap/charsets/logos", None),
    ("POST", "/api/splitflap/calibrate", None),
]


@pytest.mark.parametrize("method,path,body", UNBUILT_ACTIONS)
def test_unbuilt_actions_answer_501_with_a_sentence(client, method, path, body):
    response = client.request(method, path, json=body)
    assert response.status_code == 501
    detail = response.json()["detail"]
    assert detail.startswith("The monitor service does not ")
    assert detail.endswith(" yet.")


@pytest.mark.parametrize("method,path,body", [
    ("GET", "/api/history/aircraft/not-a-hex", None),
    ("GET", "/api/history/days/17-12-2026/contacts", None),
    ("GET", "/api/history/summary?range=year", None),
    ("GET", "/api/history/days?count=0", None),
    ("GET", "/api/airlines/A.C/logo", None),
    ("GET", "/api/map/tiles/25/0/0.png", None),
    ("POST", "/api/splitflap/test", {"test": "dance"}),
    ("POST", "/api/splitflap/charsets", {"name": "has.dot", "flaps": ["A"]}),
    ("POST", "/api/splitflap/charsets", {"name": "empty", "flaps": []}),
])
def test_requests_outside_the_contract_are_refused_before_any_work(client, method, path, body):
    assert client.request(method, path, json=body).status_code == 422
