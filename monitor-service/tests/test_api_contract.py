"""
Requests the API contract rules out are refused with a 422 before any route
does work: malformed codes and dates, values out of range, and bodies that do
not match their model.

Every endpoint the dashboard calls is built now. One added to the contract
before it is, answers as controller/routes/__init__.py describes (an empty
value for a read, `not_implemented()` for an action), and gets its case here
until then.
"""
import pytest
from fastapi.testclient import TestClient

from controller import api


@pytest.fixture
def client():
    return TestClient(api.app)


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
    # A controller with nothing on it: any route that got as far as using it
    # would fail with a 500, not the 422 expected.
    api.AttachController(object())
    try:
        assert client.request(method, path, json=body).status_code == 422
    finally:
        del api.app.state.controller
