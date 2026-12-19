"""
The Overview and Aircraft aggregates (data/history_reports.py).

Exact answers on a handful of hand-placed visits, then invariants on 90 days
of sample traffic from tools/seed_history.py, which is what the pages draw.
"""
import sqlite3
import time
from datetime import date, datetime, timedelta

import pytest

from data.history import HistoryStore
from data.history_reports import HistoryReports
from models import Aircraft, Contact
from tools.seed_history import seed

TODAY = date(2026, 12, 17)  # a Thursday
HOME = frozenset({"CYOW", "YOW"})


def at(day: date, hour: int, minute: int = 0) -> float:
    return time.mktime(datetime(day.year, day.month, day.day, hour, minute).timetuple())


NOW = at(TODAY, 15, 30)


@pytest.fixture
def store(tmp_path):
    store = HistoryStore(db_path=str(tmp_path / "history.db"))
    yield store
    store.Close()


@pytest.fixture
def reports(store):
    return HistoryReports(store)


def insert(store, hex_code, first_seen, minutes=10, flight=None, operator=None, registration=None, aircraft_type=None,
           origin=None, destination=None, closest=5.0, max_altitude=30000, max_speed=450):
    connection = sqlite3.connect(store.db_path)
    try:
        connection.execute(
            "INSERT INTO contacts (hex, flight, operator, registration, aircraft_type, origin, destination, first_seen,"
            " last_seen, closest_nm, max_altitude, max_speed, sample_count, closed)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 10, 1)",
            (hex_code, flight, operator, registration, aircraft_type, origin, destination, first_seen,
             first_seen + minutes * 60, closest, max_altitude, max_speed),
        )
        connection.commit()
    finally:
        connection.close()


def live(hex_code, first_seen):
    aircraft = Aircraft(hex=hex_code, flight="ACA451", altitude=4000, speed=180, heading=90, lat=45.0, lon=-75.0,
                        distance=1.0, bearing=90.0, origin="YYZ", destination="YOW", type="A21N", reg="C-GJWO")
    return Contact(hex=hex_code, first_seen=first_seen, last_seen=NOW, aircraft=aircraft, closest_nm=0.1,
                   max_altitude=12000, max_speed=300, flight="ACA451", origin="YYZ", destination="YOW",
                   aircraft_type="A21N", registration="C-GJWO")


@pytest.fixture
def week(store):
    """Seven visits today, three last Thursday, one yesterday."""
    insert(store, "aaa001", at(TODAY, 8), 20, "ACA451", "ACA", "C-GJWO", "A21N", "YYZ", "YOW", closest=0.3)
    insert(store, "aaa001", at(TODAY, 14), 12, "ACA452", "ACA", "C-GJWO", "A21N", "YOW", "YYZ", closest=0.8)
    insert(store, "aaa002", at(TODAY, 8, 30), 15, "JZA8123", "JZA", "C-FJZA", "DH8D", "YOW", "YUL", closest=2.0)
    insert(store, "aaa003", at(TODAY, 9), 6, "BAW95", "BAW", "G-VIIA", "B772", "LHR", "YYZ", closest=22.0,
           max_altitude=37000, max_speed=540)
    insert(store, "aaa004", at(TODAY, 10), 60, "CGABC", None, "C-GABC", "C172", None, None, closest=3.0,
           max_altitude=2500, max_speed=110)
    insert(store, "aaa005", at(TODAY, 8, 45), 9, "ACA700", "ACA", "C-FABC", "BCS3", "YUL", "YOW", closest=40.0)
    insert(store, "aaa006", at(TODAY, 11), 8, "DAL10", "DAL", "N101DQ", "A21N", "ATL", "YUL", closest=12.0)
    last_thursday = TODAY - timedelta(days=7)
    for hour in (7, 9, 16):  # 16:00 is after 15:30, so not in the same-time comparison
        insert(store, f"bbb00{hour}", at(last_thursday, hour), aircraft_type="DH8D")
    insert(store, "ccc001", at(TODAY - timedelta(days=1), 12), aircraft_type="DH8D")


# --- Summary -----------------------------------------------------------------

def test_today_is_counted_and_compared_with_last_weeks_same_hours(reports, week):
    summary = reports.Summary("today", home=HOME, now=NOW)

    assert summary["contact_count"] == 7
    assert summary["aircraft_count"] == 6
    assert summary["repeat_aircraft_count"] == 1
    assert summary["previous_contact_count"] == 2
    assert summary["contact_series"] == [0] * 8 + [3, 1, 1, 1, 0, 0, 1, 0]
    assert summary["aircraft_series"] is None
    assert (summary["busiest_hour"], summary["busiest_hour_count"]) == (8, 3)
    assert summary["median_visit_minutes"] == 12.0
    # BAW95 and DAL10 pass over; the Cessna is local; the rest arrive or leave.
    assert summary["overflight_share"] == pytest.approx(2 / 7)
    assert summary["since"] == at(TODAY, 0)


def test_the_records_are_whole_visits(reports, week):
    records = reports.Summary("today", home=HOME, now=NOW)["records"]

    assert records["closest"]["flight"] == "ACA451"
    assert records["closest"]["kind"] == "arrival"
    assert records["highest"]["flight"] == "BAW95"
    assert records["fastest"]["max_speed"] == 540
    assert records["longest"]["registration"] == "C-GABC"
    assert records["most_visits"] == {"hex": "aaa001", "visits": 2, "registration": "C-GJWO", "aircraft_type": "A21N",
                                      "operator": "ACA"}


def test_a_period_has_a_series_per_day_ending_today(reports, week):
    summary = reports.Summary("7d", home=HOME, now=NOW)

    assert len(summary["contact_series"]) == 7
    assert summary["contact_series"][-2:] == [1, 7]
    assert summary["aircraft_series"][-1] == 6
    assert summary["contact_count"] == 8
    # The seven days before were last Thursday's three.
    assert summary["previous_contact_count"] == 3


def test_a_comparison_reaching_past_retention_is_not_made(store, reports, week):
    store.retention_days = 30
    assert reports.Summary("30d", home=HOME, now=NOW)["previous_contact_count"] is None


def test_aircraft_in_range_now_count_today(reports, week):
    summary = reports.Summary("today", live=[live("aaa009", at(TODAY, 15, 20))], home=HOME, now=NOW)
    assert summary["contact_count"] == 8
    assert summary["records"]["closest"]["closed"] is False


def test_an_empty_history_has_an_empty_summary(reports):
    summary = reports.Summary("90d", home=HOME, now=NOW)
    assert summary["contact_count"] == 0
    assert summary["median_visit_minutes"] is None
    assert summary["busiest_hour"] is None
    assert summary["records"] == {"closest": None, "highest": None, "fastest": None, "longest": None, "most_visits": None}


# --- Series and heat map -----------------------------------------------------

def test_todays_series_has_every_hour_and_last_weeks_average(reports, week):
    series = reports.Series("today", home=HOME, now=NOW)
    assert series["unit"] == "hour"
    assert [point["count"] for point in series["points"]][8:12] == [3, 1, 1, 1]
    assert len(series["points"]) == 24
    assert series["points"][0]["start"] == at(TODAY, 0)
    # Four visits in the seven days before today.
    assert series["average"] == pytest.approx(4 / 7 / 24)


def test_a_periods_series_averages_its_finished_days(reports, week):
    series = reports.Series("7d", home=HOME, now=NOW)
    assert [point["count"] for point in series["points"]] == [0, 0, 0, 0, 0, 1, 7]
    assert series["average"] == pytest.approx(1 / 6)


def test_the_heat_map_averages_each_weekday_over_full_days(reports, week):
    heatmap = reports.Heatmap(14, home=HOME, now=NOW)
    thursday = 4
    # Two Thursdays in the fourteen days before today; only last week's had traffic.
    assert heatmap["averages"][thursday][7] == 0.5
    assert heatmap["averages"][thursday][16] == 0.5
    # Today is not a full day yet.
    assert heatmap["averages"][thursday][8] == 0.0
    assert len(heatmap["averages"]) == 7 and all(len(row) == 24 for row in heatmap["averages"])


# --- Breakdown -------------------------------------------------------------------

def test_the_breakdown_ranks_operators_types_bands_and_routes(reports, week):
    breakdown = reports.Breakdown("today", home=HOME, now=NOW, max_range_nm=60)

    assert breakdown["contact_count"] == 7
    assert breakdown["operators"][0] == {"code": "ACA", "contacts": 3}
    assert {"code": None, "contacts": 1} in breakdown["operators"]
    assert breakdown["operator_count"] == 5
    assert breakdown["types"][0] == {"code": "A21N", "contacts": 3}
    assert breakdown["type_count"] == 5
    assert [band["contacts"] for band in breakdown["closeness"]] == [2, 2, 1, 1, 1]
    assert breakdown["closeness"][-1] == {"min_nm": 30.0, "max_nm": 60.0, "contacts": 1}
    # Both directions count, and home reads first.
    assert breakdown["routes"][:2] == [{"airports": ["YOW", "YUL"], "contacts": 2}, {"airports": ["YOW", "YYZ"], "contacts": 2}]
    assert {"airports": ["ATL", "YUL"], "contacts": 1} in breakdown["routes"]
    assert sum(route["contacts"] for route in breakdown["routes"]) == 6


# --- Aircraft page -----------------------------------------------------------------

def test_operators_carry_their_fleet_mix_and_most_seen_airframe(reports, week):
    report = reports.Operators("today", home=HOME, now=NOW)
    aca = report["operators"][0]

    assert report["visit_count"] == 7
    assert aca == {"code": "ACA", "visits": 3, "aircraft": 2,
                   "types": [{"aircraft_type": "A21N", "visits": 2}, {"aircraft_type": "BCS3", "visits": 1}],
                   "top_airframe": {"registration": "C-GJWO", "visits": 2}}
    assert any(op["code"] is None for op in report["operators"])


def test_regulars_need_two_visits_and_take_a_few_per_operator(store, reports):
    for n in range(5):
        for k in range(4 - (n % 2)):
            insert(store, f"ac{n:04x}", at(TODAY - timedelta(days=k), 9 + n), flight=f"ACA{n}", operator="ACA",
                   registration=f"C-F{n}", origin="YOW", destination="YYZ")
    insert(store, "jz0001", at(TODAY, 7), operator="JZA", registration="C-JZA", origin="YUL", destination="YOW")
    insert(store, "jz0001", at(TODAY - timedelta(days=2), 7), operator="JZA", registration="C-JZA", origin="YUL",
           destination="YOW")
    insert(store, "once01", at(TODAY, 6), operator="WJA")

    regulars = reports.Regulars(90, 2, 10, home=HOME, now=NOW)

    assert [r["operator"] for r in regulars] == ["ACA", "ACA", "JZA"]
    assert regulars[0]["visits"] == 4
    assert regulars[2]["usual_route"] == {"origin": "YUL", "destination": "YOW"}


def test_rare_types_are_rarest_first(store, reports):
    insert(store, "aaa001", at(TODAY, 9), aircraft_type="A388", operator="UAE", origin="DXB", destination="YYZ",
           max_altitude=39000)
    for k in range(3):
        insert(store, f"bbb00{k}", at(TODAY, 10 + k), aircraft_type="B772", operator="BAW")
    insert(store, "ccc001", at(TODAY, 8), aircraft_type="A21N", operator=None)
    insert(store, "ccc002", at(TODAY - timedelta(days=1), 8), aircraft_type="A21N", operator="DAL")

    rare = reports.RareTypes(90, 3, 4, home=HOME, now=NOW)

    assert [r["aircraft_type"] for r in rare] == ["A388", "A21N"]
    assert rare[0] == {"aircraft_type": "A388", "operator": "UAE", "visits": 1, "last_seen": at(TODAY, 9) + 600,
                       "last_origin": "DXB", "last_destination": "YYZ", "last_altitude": 39000}
    assert rare[1]["operator"] == "DAL"


# --- 90 days of sample traffic --------------------------------------------------------

@pytest.fixture(scope="module")
def sample(tmp_path_factory):
    path = str(tmp_path_factory.mktemp("sample") / "history.db")
    written = seed(path, 90, now=NOW, reference=False)
    store = HistoryStore(db_path=path)
    yield HistoryReports(store), written
    store.Close()


@pytest.mark.parametrize("range_key", ["today", "7d", "30d", "90d"])
def test_every_page_agrees_on_the_count(sample, range_key):
    reports, _ = sample
    summary = reports.Summary(range_key, home=HOME, now=NOW)
    breakdown = reports.Breakdown(range_key, home=HOME, now=NOW)
    series = reports.Series(range_key, home=HOME, now=NOW)

    count = summary["contact_count"]
    assert count > 0
    assert sum(summary["contact_series"]) == count
    assert sum(point["count"] for point in series["points"]) == count
    assert breakdown["contact_count"] == count
    assert sum(band["contacts"] for band in breakdown["closeness"]) == count
    assert reports.Operators(range_key, home=HOME, now=NOW)["visit_count"] == count
    assert 0 < summary["overflight_share"] < 1


def test_ninety_days_cover_everything_seeded(sample):
    reports, written = sample
    assert reports.Summary("90d", home=HOME, now=NOW)["contact_count"] == written


def test_sample_regulars_respect_the_cap_and_rare_types_their_limit(sample):
    reports, _ = sample
    regulars = reports.Regulars(90, 3, 10, home=HOME, now=NOW)
    assert len(regulars) == 10
    per_operator = {}
    for regular in regulars:
        per_operator[regular["operator"]] = per_operator.get(regular["operator"], 0) + 1
    assert max(per_operator.values()) <= 3
    assert [r["visits"] for r in regulars] == sorted((r["visits"] for r in regulars), reverse=True)

    rare = reports.RareTypes(90, 100, 4, home=HOME, now=NOW)
    assert [r["visits"] for r in rare] == sorted(r["visits"] for r in rare)
    assert all(r["visits"] < 100 for r in rare)


def test_every_aggregate_route_answers_in_the_contract_shape(sample):
    from fastapi.testclient import TestClient
    from controller import api

    reports, _ = sample

    class Controller:
        def GetHistorySummary(self, range_key):
            return reports.Summary(range_key, home=HOME, now=NOW)

        def GetHistorySeries(self, range_key):
            return reports.Series(range_key, home=HOME, now=NOW)

        def GetHistoryBreakdown(self, range_key):
            return reports.Breakdown(range_key, home=HOME, now=NOW)

        def GetHistoryHeatmap(self, days):
            return reports.Heatmap(days, home=HOME, now=NOW)

        def GetOperators(self, range_key):
            return reports.Operators(range_key, home=HOME, now=NOW)

        def GetRegulars(self, days, per_operator, limit):
            return reports.Regulars(days, per_operator, limit, home=HOME, now=NOW)

        def GetRareTypes(self, days, max_visits, limit):
            return reports.RareTypes(days, max_visits, limit, home=HOME, now=NOW)

    api.AttachController(Controller())
    try:
        client = TestClient(api.app)
        for path in ["summary?range=7d", "series?range=today", "breakdown?range=30d", "heatmap?days=28",
                     "operators?range=90d", "regulars", "rare"]:
            response = client.get(f"/api/history/{path}")
            assert response.status_code == 200, (path, response.text[:300])
        assert client.get("/api/history/summary", params={"range": "today"}).json()["records"]["closest"]["kind"]
    finally:
        del api.app.state.controller
