"""
The Logbook and Timeline queries: days, one day's visits, one airframe's
visits, and what kind of visit each was.

A real SQLite file in tmp_path, as in test_history.py. Dates are built from
local midnights, the way the service buckets them.
"""
import sqlite3
import time
from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from controller import api
from data.history import HistoryStore
from data.visits import ARRIVAL, DEPARTURE, LOCAL, OVERFLIGHT, home_codes, live_contact_id, visit_kind
from models import Aircraft, Contact, UNKNOWN

TODAY = date(2026, 12, 17)
HOME = frozenset({"CYOW", "YOW"})


def at(day: date, hour: int, minute: int = 0) -> float:
    return time.mktime(datetime(day.year, day.month, day.day, hour, minute).timetuple())


NOW = at(TODAY, 15)


@pytest.fixture
def store(tmp_path):
    store = HistoryStore(db_path=str(tmp_path / "history.db"))
    yield store
    store.Close()


def insert(store, hex_code, first_seen, minutes=10, flight=None, operator=None, origin=None, destination=None,
           max_altitude=30000, closed=1):
    connection = sqlite3.connect(store.db_path)
    try:
        cursor = connection.execute(
            "INSERT INTO contacts (hex, flight, operator, origin, destination, first_seen, last_seen, closest_nm,"
            " max_altitude, sample_count, closed) VALUES (?, ?, ?, ?, ?, ?, ?, 5.0, ?, 10, ?)",
            (hex_code, flight, operator, origin, destination, first_seen, first_seen + minutes * 60, max_altitude, closed),
        )
        connection.commit()
        return cursor.lastrowid
    finally:
        connection.close()


def live(hex_code, first_seen, flight="ACA451", origin="YYZ", destination="YOW", altitude=6000):
    aircraft = Aircraft(hex=hex_code, flight=flight, altitude=altitude, speed=200, heading=90, lat=45.0, lon=-75.0,
                        distance=4.0, bearing=90.0, origin=origin, destination=destination, type="A21N", reg=UNKNOWN)
    return Contact(hex=hex_code, first_seen=first_seen, last_seen=first_seen + 300, aircraft=aircraft, closest_nm=4.0,
                   max_altitude=altitude, flight=flight, origin=origin, destination=destination, aircraft_type="A21N")


# --- What kind of visit -------------------------------------------------------

@pytest.mark.parametrize("origin,destination,operator,altitude,kind", [
    ("YYZ", "YOW", "ACA", 30000, ARRIVAL),
    ("YOW", "YUL", "JZA", 20000, DEPARTURE),
    ("CYOW", "YUL", None, 9000, DEPARTURE),
    ("YOW", "YOW", None, 2000, LOCAL),
    ("CNP3", "CNP3", None, 3000, LOCAL),
    ("YYZ", "YUL", "ACA", 33000, OVERFLIGHT),
    (None, None, None, 2500, LOCAL),
    (None, None, None, 35000, OVERFLIGHT),
    (None, None, "ACA", 3000, OVERFLIGHT),
    ("YYZ", None, "ACA", 3000, OVERFLIGHT),
])
def test_each_visit_has_one_kind(origin, destination, operator, altitude, kind):
    assert visit_kind(origin, destination, operator, altitude, HOME) == kind


def test_without_a_home_airport_nothing_is_an_arrival():
    assert visit_kind("YYZ", "YOW", "ACA", 30000, frozenset()) == OVERFLIGHT


@pytest.mark.parametrize("icao,resolved,codes", [
    ("CYOW", None, {"CYOW", "YOW"}),
    ("cyow", "YOW", {"CYOW", "YOW"}),
    ("KJFK", None, {"KJFK", "JFK"}),
    ("EGLL", None, {"EGLL"}),
    ("EGLL", "LHR", {"EGLL", "LHR"}),
    ("CNP3", None, {"CNP3"}),
    ("", None, set()),
])
def test_the_home_airport_answers_to_its_icao_and_its_iata_code(icao, resolved, codes):
    assert home_codes(icao, resolved) == codes


def test_an_unwritten_visit_has_a_stable_negative_id():
    first = live_contact_id("c05e2a", 1_766_000_000.25)
    assert first < 0
    assert first == live_contact_id("c05e2a", 1_766_000_000.25)
    assert first != live_contact_id("c05e2b", 1_766_000_000.25)
    assert first != live_contact_id("c05e2a", 1_766_000_001.0)
    assert -first < 2 ** 53


# --- Days ------------------------------------------------------------------------

def test_days_run_oldest_first_and_include_empty_ones(store):
    insert(store, "aaa001", at(TODAY, 9))
    insert(store, "aaa001", at(TODAY, 12))
    insert(store, "aaa002", at(TODAY, 13))
    insert(store, "aaa003", at(TODAY - timedelta(days=2), 23, 50), minutes=30)

    days = store.GetDays(5, now=NOW)

    assert [d["date"] for d in days] == [(TODAY - timedelta(days=n)).isoformat() for n in range(4, -1, -1)]
    assert days[-1] == {"date": TODAY.isoformat(), "contact_count": 3, "aircraft_count": 2, "outage_from": None}
    # Counted on the day the visit began, though it ran past midnight.
    assert days[2]["contact_count"] == 1
    assert days[0]["contact_count"] == 0


def test_days_rolled_up_by_retention_come_from_daily_stats(store):
    old = TODAY - timedelta(days=3)
    connection = sqlite3.connect(store.db_path)
    connection.execute("INSERT INTO daily_stats (day, contact_count, unique_aircraft) VALUES (?, 40, 31)", (old.isoformat(),))
    connection.commit()
    connection.close()

    assert store.GetDays(4, now=NOW)[0] == {"date": old.isoformat(), "contact_count": 40, "aircraft_count": 31, "outage_from": None}


def test_open_visits_count_without_counting_an_aircraft_twice(store):
    insert(store, "aaa001", at(TODAY, 9))
    flushed = live("aaa002", at(TODAY, 14))
    insert(store, "aaa002", flushed.first_seen, closed=0)

    today = store.GetDays(1, live=[live("aaa001", at(TODAY, 14, 30)), flushed], now=NOW)[0]

    # aaa001's second visit has no row yet; aaa002's has one from the flush.
    assert today["contact_count"] == 3
    assert today["aircraft_count"] == 2


# --- One day's visits ------------------------------------------------------------------

def test_a_days_visits_are_its_own_earliest_first_with_their_kind(store):
    insert(store, "aaa002", at(TODAY, 13), flight="JZA8123", operator="JZA", origin="YOW", destination="YUL")
    insert(store, "aaa001", at(TODAY, 9), flight="ACA451", operator="ACA", origin="YYZ", destination="YOW")
    insert(store, "aaa003", at(TODAY - timedelta(days=1), 9))

    visits = store.GetDayContacts(TODAY, home=HOME)

    assert [(v["hex"], v["kind"], v["closed"]) for v in visits] == [("aaa001", ARRIVAL, True), ("aaa002", DEPARTURE, True)]
    assert visits[0]["operator"] == "ACA"


def test_visits_in_range_now_are_included_and_keep_their_row_id(store):
    flushed = live("aaa001", at(TODAY, 14))
    row_id = insert(store, "aaa001", flushed.first_seen, closed=0, max_altitude=30000)
    unwritten = live("aaa002", at(TODAY, 14, 30), flight="CGABC", origin=UNKNOWN, destination=UNKNOWN, altitude=1500)

    visits = store.GetDayContacts(TODAY, live=[unwritten, flushed], home=HOME)

    assert [v["hex"] for v in visits] == ["aaa001", "aaa002"]
    assert visits[0]["id"] == row_id
    assert visits[0]["max_altitude"] == 6000  # the live value, not the flushed one
    assert visits[0]["kind"] == ARRIVAL
    assert visits[1]["id"] == live_contact_id("aaa002", unwritten.first_seen)
    assert (visits[1]["closed"], visits[1]["operator"], visits[1]["kind"]) == (False, None, LOCAL)


# --- One airframe's visits -----------------------------------------------------------------

def test_an_airframes_visits_are_newest_first_with_the_total(store):
    for day in range(5):
        insert(store, "c05e2a", at(TODAY - timedelta(days=day), 10))
    insert(store, "ffffff", at(TODAY, 11))
    now_in_range = live("c05e2a", at(TODAY, 14))

    result = store.GetAircraftVisits("C05E2A", 3, live=[now_in_range], home=HOME)

    assert result["hex"] == "c05e2a"
    assert result["total"] == 6
    assert [v["first_seen"] for v in result["visits"]] == [now_in_range.first_seen, at(TODAY, 10), at(TODAY - timedelta(days=1), 10)]
    assert result["visits"][0]["closed"] is False


# --- Over the API ------------------------------------------------------------------------------

def test_the_routes_answer_in_the_contract_shape(store):
    insert(store, "aaa001", at(TODAY, 9), flight="ACA451", operator="ACA", origin="YYZ", destination="YOW")
    open_now = live("aaa002", at(TODAY, 14))

    class Controller:
        def GetHistoryDays(self, count):
            return store.GetDays(count, live=[open_now], now=NOW)

        def GetDayContacts(self, day):
            return store.GetDayContacts(day, live=[open_now], home=HOME)

        def GetAircraftVisits(self, hex_code, limit):
            return store.GetAircraftVisits(hex_code, limit, live=[open_now], home=HOME)

    api.AttachController(Controller())
    try:
        client = TestClient(api.app)
        assert client.get("/api/history/days", params={"count": 3}).json()[-1]["contact_count"] == 2
        visits = client.get(f"/api/history/days/{TODAY.isoformat()}/contacts").json()
        assert [(v["kind"], v["closed"]) for v in visits] == [(ARRIVAL, True), (ARRIVAL, False)]
        assert visits[1]["id"] < 0
        assert client.get("/api/history/aircraft/AAA002").json()["total"] == 1
    finally:
        del api.app.state.controller
