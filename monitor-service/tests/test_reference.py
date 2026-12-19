"""
Reference data: the names behind airport, airline and aircraft type codes.

FlightAware answers are faked at requests.get, as in test_flightaware.py; the
store is a real SQLite file in tmp_path.
"""
import sqlite3

import pytest
from fastapi.testclient import TestClient

from controller import api
from controller.enrichment import RouteEnricher
from controller.reference import AIRCRAFT_TYPE, AIRLINE, AIRPORT, RETRY_BASE_SECONDS, ReferenceResolver
from controller.routes import reference as reference_routes
from data import flightaware
from data.flightaware import (
    FlightAwareClient,
    LookupStatus,
    ReferenceLookup,
    aircraft_type_from_payload,
    airline_from_payload,
    airport_from_payload,
    route_from_flight,
)
from data.history import HistoryStore
from data.reference import (
    RECHECK_MISSING_SECONDS,
    AircraftTypeRecord,
    AirlineRecord,
    AirportRecord,
    ReferenceStore,
)
from models import Aircraft, Contact, ContactClosed, ContactOpened, UNKNOWN, operator_from_callsign

YOW = {"code": "CYOW", "code_icao": "CYOW", "code_iata": "YOW", "code_lid": None,
       "city": "Ottawa", "name": "Ottawa Macdonald-Cartier Int'l"}
CNP3 = {"code": "CNP3", "code_icao": "CNP3", "code_iata": None, "code_lid": None,
        "city": "Arnprior", "name": "Arnprior"}


class Clock:
    def __init__(self, now=1_000_000.0):
        self.now = now

    def __call__(self):
        return self.now


class FakeResponse:
    def __init__(self, status=200, payload=None):
        self.status_code = status
        self._payload = payload

    def json(self):
        return self._payload


@pytest.fixture
def fake_get(monkeypatch):
    """requests.get answering per URL suffix; returns the list of URLs asked."""
    calls = []
    answers = {}

    def get(url, headers=None, params=None, timeout=None):
        calls.append(url)
        for suffix, answer in answers.items():
            if url.endswith(suffix):
                return answer
        return FakeResponse(404)

    monkeypatch.setattr(flightaware.requests, "get", get)
    return calls, answers


def fa_client(key="key"):
    return FlightAwareClient(apiKey=key, apiURL="https://aeroapi.example/aeroapi")


@pytest.fixture
def db_path(tmp_path):
    return str(tmp_path / "history.db")


def table(db_path, name):
    connection = sqlite3.connect(db_path)
    connection.row_factory = sqlite3.Row
    try:
        return {row["code"]: dict(row) for row in connection.execute(f"SELECT * FROM {name}")}
    finally:
        connection.close()


def make_contact(hex_code="c05e2a", flight="ACA857", aircraft_type="A21N"):
    aircraft = Aircraft(hex=hex_code, flight=flight, altitude=30000, speed=450, heading=90, lat=45.0, lon=-75.0,
                        distance=10.0, bearing=180.0, origin=UNKNOWN, destination=UNKNOWN, type=aircraft_type, reg=UNKNOWN)
    return Contact(hex=hex_code, first_seen=1.0, last_seen=2.0, aircraft=aircraft, closest_nm=10.0,
                   flight=flight, aircraft_type=aircraft_type)


# --- Reading FlightAware's answers -----------------------------------------

def test_an_airport_is_keyed_by_the_code_contacts_carry():
    assert airport_from_payload(YOW) == AirportRecord(code="YOW", icao="CYOW", iata="YOW",
                                                      name="Ottawa Macdonald-Cartier Int'l", city="Ottawa")
    assert airport_from_payload(CNP3).code == "CNP3"
    assert airport_from_payload({}) is None
    assert airport_from_payload(None) is None


def test_a_route_answer_carries_both_airports_in_full():
    route = route_from_flight({"ident_icao": "ACA451", "origin": YOW, "destination": CNP3})
    assert route.origin_airport.icao == "CYOW"
    assert route.destination_airport == airport_from_payload(CNP3)
    assert route_from_flight({"ident": "X", "origin": None, "destination": None}).origin_airport is None


def test_an_airline_prefers_the_name_people_use():
    record = airline_from_payload("JZA", {"name": "Jazz Aviation LP", "shortname": "Jazz", "callsign": "JAZZ", "country": "Canada"})
    assert record.display_name == "Jazz"
    assert airline_from_payload("ACA", {"name": "Air Canada"}).display_name == "Air Canada"
    assert airline_from_payload("XXX", {"name": " "}) is None


@pytest.mark.parametrize("manufacturer,model,expected", [
    ("Boeing", "787-9 Dreamliner", "Boeing 787-9 Dreamliner"),
    ("BOEING", "737 MAX 8", "Boeing 737 MAX 8"),
    ("ATR", "ATR 72-600", "ATR 72-600"),
    (None, "Dash 8-400", "Dash 8-400"),
])
def test_an_aircraft_type_reads_as_maker_and_model(manufacturer, model, expected):
    record = aircraft_type_from_payload("X", {"manufacturer": manufacturer, "type": model, "description": "twin-jet"})
    assert record.display_name == expected


def test_reference_lookups_ask_the_right_endpoint_and_sort_the_answer(fake_get):
    calls, answers = fake_get
    answers["/operators/ACA"] = FakeResponse(payload={"name": "Air Canada"})
    answers["/aircraft/types/B789"] = FakeResponse(payload={"manufacturer": "Boeing", "type": "787-9 Dreamliner"})
    answers["/airports/CYOW"] = FakeResponse(payload=YOW)
    answers["/operators/BAD"] = FakeResponse(200, payload={"unexpected": True})
    answers["/operators/SLO"] = FakeResponse(429)
    client = fa_client()

    assert client.LookupOperator("aca").record.name == "Air Canada"
    assert client.LookupAircraftType("B789").record.display_name == "Boeing 787-9 Dreamliner"
    assert client.LookupAirport("cyow").record.code == "YOW"
    assert client.LookupOperator("ZZZ").status is LookupStatus.NOT_FOUND
    assert client.LookupOperator("BAD").status is LookupStatus.NOT_FOUND
    assert client.LookupOperator("SLO").status is LookupStatus.ERROR
    assert calls[0].endswith("/operators/ACA")


def test_no_api_key_asks_nothing(fake_get):
    calls, _ = fake_get
    assert fa_client(key="").LookupOperator("ACA").status is LookupStatus.ERROR
    assert calls == []


# --- Operators from callsigns -------------------------------------------------

@pytest.mark.parametrize("callsign,operator", [
    ("ACA857", "ACA"), ("jza8123", "JZA"), ("WJA2K", "WJA"), ("RCH123", "RCH"),
    ("CGABC", None), ("N123AB", None), ("ACA", None), ("", None), (None, None),
])
def test_the_operator_comes_from_an_airline_callsign(callsign, operator):
    assert operator_from_callsign(callsign) == operator


def test_contacts_are_written_with_their_operator(db_path):
    store = HistoryStore(db_path=db_path)
    store.handle_event(ContactClosed(make_contact(flight="JZA8123")))
    store.handle_event(ContactClosed(make_contact(hex_code="c0ffee", flight="CGABC")))
    store.Close()
    connection = sqlite3.connect(db_path)
    try:
        assert [r[0] for r in connection.execute("SELECT operator FROM contacts ORDER BY id")] == ["JZA", None]
    finally:
        connection.close()


def test_a_database_from_another_schema_version_is_set_aside(tmp_path):
    path = tmp_path / "history.db"
    connection = sqlite3.connect(path)
    connection.execute("CREATE TABLE schema_version (version INTEGER NOT NULL)")
    connection.execute("INSERT INTO schema_version VALUES (1)")
    connection.execute("CREATE TABLE contacts (id INTEGER PRIMARY KEY, hex TEXT)")
    connection.commit()
    connection.close()

    store = HistoryStore(db_path=str(path))
    store.handle_event(ContactClosed(make_contact()))
    store.Close()

    assert (tmp_path / "history.v1.db").exists()
    connection = sqlite3.connect(path)
    try:
        assert connection.execute("SELECT operator FROM contacts").fetchone()[0] == "ACA"
    finally:
        connection.close()


# --- The store -------------------------------------------------------------------

def test_notes_are_written_on_tick_and_only_when_something_changed(db_path):
    store = ReferenceStore(db_path)
    store.NoteAirport(airport_from_payload(YOW))
    store.NoteAirline(AirlineRecord(code="ACA", name="Air Canada"))
    assert table(db_path, "airports") == {}

    assert store.Tick() == 2
    assert table(db_path, "airports")["YOW"]["icao"] == "CYOW"
    assert table(db_path, "airlines")["ACA"]["name"] == "Air Canada"

    store.NoteAirport(airport_from_payload(YOW))
    assert store.Tick() == 0
    store.Close()


def test_a_sparse_airport_answer_keeps_what_was_known(db_path):
    store = ReferenceStore(db_path)
    store.NoteAirport(airport_from_payload(YOW))
    store.NoteAirport(AirportRecord(code="YOW", icao="CYOW"))
    assert store.Airports()["YOW"].city == "Ottawa"
    store.Close()


def test_everything_comes_back_after_a_restart(db_path):
    store = ReferenceStore(db_path)
    store.NoteAirport(airport_from_payload(YOW))
    store.NoteAirline(AirlineRecord(code="ACA", name="Air Canada"))
    store.NoteAircraftType(AircraftTypeRecord(code="B789", manufacturer="Boeing", model="787-9 Dreamliner"))
    store.Close()

    reopened = ReferenceStore(db_path)
    assert reopened.AirportByIcao("cyow").code == "YOW"
    assert reopened.Airlines()["ACA"].display_name == "Air Canada"
    assert reopened.AircraftTypes()["B789"].display_name == "Boeing 787-9 Dreamliner"
    assert not reopened.NeedsAirline("ACA")
    reopened.Close()


def test_a_code_flightaware_did_not_know_is_asked_again_a_month_later(db_path):
    clock = Clock()
    store = ReferenceStore(db_path, clock=clock)
    store.NoteAirline(AirlineRecord(code="ZZZ"))
    assert not store.NeedsAirline("ZZZ")
    clock.now += RECHECK_MISSING_SECONDS
    assert store.NeedsAirline("ZZZ")
    assert store.NeedsAirline("NEW")
    store.Close()


# --- The resolver ------------------------------------------------------------------

class FakeClient:
    apiKey = "key"

    def __init__(self, answers=None):
        self.answers = answers or {}
        self.asked = []

    def _answer(self, kind, code):
        self.asked.append((kind, code))
        return self.answers.get((kind, code), ReferenceLookup(LookupStatus.NOT_FOUND))

    def LookupOperator(self, code):
        return self._answer(AIRLINE, code)

    def LookupAircraftType(self, code):
        return self._answer(AIRCRAFT_TYPE, code)

    def LookupAirport(self, code):
        return self._answer(AIRPORT, code)


@pytest.fixture
def store(db_path):
    store = ReferenceStore(db_path)
    yield store
    store.Close()


def test_contacts_queue_their_airline_and_type_once(store):
    client = FakeClient()
    resolver = ReferenceResolver(client, store, clock=Clock())
    for _ in range(3):
        resolver.handle_event(ContactOpened(make_contact()))
    resolver.handle_event(ContactOpened(make_contact(hex_code="c0ffee", flight="CGABC", aircraft_type=UNKNOWN)))
    assert sorted(resolver._queue) == [(AIRCRAFT_TYPE, "A21N"), (AIRLINE, "ACA")]


def test_answers_land_in_the_store_and_misses_are_remembered(store):
    client = FakeClient({(AIRLINE, "ACA"): ReferenceLookup(LookupStatus.FOUND, AirlineRecord(code="ACA", name="Air Canada"))})
    resolver = ReferenceResolver(client, store, clock=Clock())

    assert resolver.ResolveOne(AIRLINE, "ACA") is LookupStatus.FOUND
    assert resolver.ResolveOne(AIRCRAFT_TYPE, "ZZZZ") is LookupStatus.NOT_FOUND
    assert store.Airlines()["ACA"].name == "Air Canada"
    assert not store.NeedsAircraftType("ZZZZ")

    resolver.Want(AIRLINE, "ACA")
    resolver.Want(AIRCRAFT_TYPE, "ZZZZ")
    assert resolver._queue == {}


def test_no_answer_is_asked_again_later_with_a_growing_wait(store):
    client = FakeClient({(AIRLINE, "ACA"): ReferenceLookup(LookupStatus.ERROR)})
    clock = Clock()
    resolver = ReferenceResolver(client, store, clock=clock)

    resolver.ResolveOne(AIRLINE, "ACA")
    assert resolver._queue[(AIRLINE, "ACA")] == clock.now + RETRY_BASE_SECONDS
    del resolver._queue[(AIRLINE, "ACA")]
    resolver.ResolveOne(AIRLINE, "ACA")
    assert resolver._queue[(AIRLINE, "ACA")] == clock.now + 2 * RETRY_BASE_SECONDS
    assert resolver._next_due() == (None, 2 * RETRY_BASE_SECONDS)


def test_without_an_api_key_nothing_is_queued(store):
    client = FakeClient()
    client.apiKey = ""
    resolver = ReferenceResolver(client, store, clock=Clock())
    resolver.Want(AIRLINE, "ACA")
    assert resolver._queue == {}


def test_the_home_airport_is_resolved_by_icao(store):
    client = FakeClient({(AIRPORT, "CYOW"): ReferenceLookup(LookupStatus.FOUND, airport_from_payload(YOW))})
    resolver = ReferenceResolver(client, store, clock=Clock())
    resolver.Want(AIRPORT, "cyow")
    resolver.ResolveOne(*next(iter(resolver._queue)))
    assert store.AirportByIcao("CYOW").code == "YOW"
    resolver.Want(AIRPORT, "CYOW")
    assert client.asked == [(AIRPORT, "CYOW")]


def test_the_thread_works_through_the_queue(store):
    client = FakeClient({(AIRLINE, "ACA"): ReferenceLookup(LookupStatus.FOUND, AirlineRecord(code="ACA", name="Air Canada"))})
    resolver = ReferenceResolver(client, store, spacing=0)
    resolver.Start()
    try:
        resolver.Want(AIRLINE, "ACA")
        for _ in range(200):
            if "ACA" in store.Airlines():
                break
            resolver._stopping.wait(0.01)
    finally:
        resolver.Stop()
    assert store.Airlines()["ACA"].name == "Air Canada"


def test_route_answers_teach_the_store_both_airports(store):
    class Tracker:
        def apply_identity(self, hex_code, **fields):
            self.fields = fields

    class Client:
        def LookupRoute(self, ident, kind):
            return flightaware.RouteLookup(LookupStatus.FOUND, route_from_flight({"ident_icao": "ACA451", "origin": YOW, "destination": CNP3}))

    tracker = Tracker()
    RouteEnricher(Client(), tracker, reference=store).handle_event(ContactOpened(make_contact()))
    assert tracker.fields["origin"] == "YOW"
    assert set(store.Airports()) == {"YOW", "CNP3"}


# --- The API -----------------------------------------------------------------

class FakeController:
    def __init__(self, store, lookup=None):
        self.referenceStore = store
        self.lookup = lookup or ReferenceLookup(LookupStatus.ERROR)
        self.asked = []

    def ResolveAirport(self, icao):
        self.asked.append(icao)
        known = self.referenceStore.AirportByIcao(icao)
        return ReferenceLookup(LookupStatus.FOUND, known) if known else self.lookup


@pytest.fixture
def client():
    yield TestClient(api.app)
    if hasattr(api.app.state, "controller"):
        del api.app.state.controller


def test_the_reference_endpoint_serves_the_store(client, store):
    store.NoteAirport(airport_from_payload(YOW))
    store.NoteAirline(AirlineRecord(code="ACA", name="Air Canada"))
    store.NoteAirline(AirlineRecord(code="ZZZ"))
    store.NoteAircraftType(AircraftTypeRecord(code="B789", manufacturer="Boeing", model="787-9 Dreamliner"))
    api.AttachController(FakeController(store))

    body = client.get("/api/reference").json()

    assert body["airlines"] == {"ACA": {"name": "Air Canada", "logo_url": reference_routes.logo_url("ACA")}}
    assert body["airports"]["YOW"] == {"icao": "CYOW", "iata": "YOW", "city": "Ottawa", "name": "Ottawa Macdonald-Cartier Int'l"}
    assert body["aircraft_types"] == {"B789": "Boeing 787-9 Dreamliner"}


def test_logos_are_served_from_data_logos(client, monkeypatch, tmp_path):
    (tmp_path / "aca.png").write_bytes(b"\x89PNG fake")
    monkeypatch.setattr(reference_routes, "LOGO_DIR", str(tmp_path))
    reference_routes.logo_files.cache_clear()
    try:
        response = client.get("/api/airlines/ACA/logo")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/png"
        assert "max-age" in response.headers["cache-control"]
        assert reference_routes.logo_url("ACA") == "/api/airlines/ACA/logo"
        assert client.get("/api/airlines/ZZZ/logo").status_code == 404
    finally:
        reference_routes.logo_files.cache_clear()


def test_the_home_airport_resolves_from_the_store_or_flightaware(client, store):
    controller = FakeController(store, lookup=ReferenceLookup(LookupStatus.NOT_FOUND))
    api.AttachController(controller)
    assert client.get("/api/reference/airports/CZZZ").status_code == 404

    controller.lookup = ReferenceLookup(LookupStatus.ERROR)
    response = client.get("/api/reference/airports/CZZZ")
    assert response.status_code == 503
    assert "no API key" in response.json()["detail"]

    store.NoteAirport(airport_from_payload(YOW))
    assert client.get("/api/reference/airports/cyow").json() == {
        "icao": "CYOW", "iata": "YOW", "city": "Ottawa", "name": "Ottawa Macdonald-Cartier Int'l", "code": "YOW",
    }
    assert controller.asked[-1] == "CYOW"
