"""
FlightAwareClient: turning an AeroAPI /flights/{ident} answer into a route.

No network: requests.get is replaced with a fake that records what was asked
and answers with an AeroAPI-shaped payload.
"""

from datetime import datetime, timezone

import pytest
import requests

from data import flightaware
from data.flightaware import (
    IDENT_FLIGHT,
    IDENT_REGISTRATION,
    FlightAwareClient,
    LookupStatus,
    normalise_registration,
    route_from_flight,
    select_flight,
)
from models import UNKNOWN

NOW = datetime(2026, 12, 14, 18, 0, tzinfo=timezone.utc).timestamp()


def iso(hours_from_now):
    return datetime.fromtimestamp(NOW + hours_from_now * 3600, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def airport(iata, icao, city, name):
    return {"code": icao, "code_icao": icao, "code_iata": iata, "code_lid": None,
            "city": city, "name": name, "timezone": "America/Toronto"}


YYZ = airport("YYZ", "CYYZ", "Toronto", "Toronto Pearson Int'l")
LHR = airport("LHR", "EGLL", "London", "London Heathrow")
YUL = airport("YUL", "CYUL", "Montreal", "Montreal-Trudeau Int'l")


def flight(origin=YYZ, destination=LHR, off=None, on=None, scheduled_off=0.0, ident="ACA857", **extra):
    payload = {
        "ident": ident, "ident_icao": ident, "ident_iata": "AC857",
        "origin": origin, "destination": destination,
        "scheduled_off": iso(scheduled_off) if scheduled_off is not None else None,
        "actual_off": iso(off) if off is not None else None,
        "actual_on": iso(on) if on is not None else None,
        "cancelled": False, "progress_percent": None,
    }
    payload.update(extra)
    return payload


class FakeResponse:
    def __init__(self, status=200, payload=None, bad_json=False):
        self.status_code = status
        self._payload = payload
        self._bad_json = bad_json

    def json(self):
        if self._bad_json:
            raise ValueError("Expecting value")
        return self._payload


@pytest.fixture
def fake_get(monkeypatch):
    """Replace requests.get; returns (calls, set_answer)."""
    calls = []
    answer = {"value": FakeResponse(payload={"flights": []})}

    def get(url, headers=None, params=None, timeout=None):
        calls.append({"url": url, "params": params, "timeout": timeout, "headers": headers})
        value = answer["value"]
        if isinstance(value, Exception):
            raise value
        return value

    monkeypatch.setattr(flightaware.requests, "get", get)
    return calls, lambda value: answer.__setitem__("value", value)


def client():
    return FlightAwareClient(apiKey="key", apiURL="https://aeroapi.example/aeroapi", cacheTTL=3600)


# --- picking the flight we can hear ---------------------------------------

def test_the_airborne_flight_wins_over_a_later_scheduled_one():
    tomorrow = flight(destination=YUL, scheduled_off=24)
    airborne = flight(off=-2)

    assert select_flight([tomorrow, airborne], NOW) is airborne


def test_a_landed_flight_is_not_airborne():
    landed = flight(off=-6, on=-1, scheduled_off=-6)
    airborne = flight(destination=YUL, off=-0.5, scheduled_off=-0.5)

    assert select_flight([landed, airborne], NOW) is airborne


def test_without_anything_airborne_the_nearest_departure_wins():
    far = flight(scheduled_off=-10)
    near = flight(destination=YUL, scheduled_off=1)

    assert select_flight([far, near], NOW) is near


def test_progress_counts_as_airborne_when_takeoff_was_not_recorded():
    quiet = flight(destination=YUL, scheduled_off=-3, progress_percent=40)
    upcoming = flight(scheduled_off=0.5)

    assert select_flight([upcoming, quiet], NOW) is quiet


def test_cancelled_flights_are_skipped():
    cancelled = flight(off=-1, cancelled=True)

    assert select_flight([cancelled], NOW) is None


def test_flights_days_away_are_not_ours():
    assert select_flight([flight(scheduled_off=-48), flight(scheduled_off=36)], NOW) is None


def test_a_takeoff_with_no_landing_a_day_ago_is_a_gap_in_the_data():
    assert select_flight([flight(off=-30, scheduled_off=-30)], NOW) is None


# --- reading the route out of it --------------------------------------------

def test_the_route_carries_codes_cities_and_airport_names():
    route = route_from_flight(flight())

    assert (route.origin, route.destination) == ("YYZ", "LHR")
    assert (route.origin_city, route.origin_name) == ("Toronto", "Toronto Pearson Int'l")
    assert (route.destination_city, route.destination_name) == ("London", "London Heathrow")
    assert route.flight == "ACA857"


def test_an_airport_with_no_iata_code_falls_back_to_icao():
    strip = airport(None, "CNU8", "Markham", "Markham")

    route = route_from_flight(flight(origin=strip))

    assert route.origin == "CNU8"


def test_null_airports_are_unknown_not_an_error():
    route = route_from_flight(flight(origin=None, destination=None))

    assert (route.origin, route.destination, route.origin_city) == (UNKNOWN, UNKNOWN, UNKNOWN)
    assert route.known is False


def test_registrations_lose_their_dash():
    assert normalise_registration("C-FRSA") == "CFRSA"
    assert normalise_registration(" g-eupt ") == "GEUPT"
    assert normalise_registration("N757F") == "N757F"




def test_a_registration_lookup_says_so_and_drops_the_dash(fake_get):
    calls, answer = fake_get
    answer(FakeResponse(payload={"flights": [flight(off=-1)]}))

    result = client().LookupRoute("C-FRSA", IDENT_REGISTRATION, now=NOW)

    assert result.status is LookupStatus.FOUND
    assert result.route.flight == "ACA857"
    assert calls[0]["url"].endswith("/flights/CFRSA")
    assert calls[0]["params"] == {"ident_type": "registration"}


def test_no_current_flight_is_not_found(fake_get):
    _, answer = fake_get
    answer(FakeResponse(payload={"flights": [flight(scheduled_off=-72)]}))

    assert client().LookupRoute("ACA857", now=NOW).status is LookupStatus.NOT_FOUND


def test_an_empty_answer_is_not_found(fake_get):
    assert client().LookupRoute("CGXYZ", now=NOW).status is LookupStatus.NOT_FOUND


@pytest.mark.parametrize("status", [400, 404])
def test_a_refused_ident_is_not_found(fake_get, status):
    _, answer = fake_get
    answer(FakeResponse(status=status, payload={}))

    assert client().LookupRoute("???X", now=NOW).status is LookupStatus.NOT_FOUND


@pytest.mark.parametrize("status", [429, 500, 503])
def test_rate_limits_and_server_errors_are_retryable(fake_get, status):
    _, answer = fake_get
    answer(FakeResponse(status=status, payload={}))

    assert client().LookupRoute("ACA857", now=NOW).status is LookupStatus.ERROR


def test_a_timeout_is_retryable(fake_get):
    _, answer = fake_get
    answer(requests.Timeout("read timed out"))

    assert client().LookupRoute("ACA857", now=NOW).status is LookupStatus.ERROR


def test_an_unreadable_answer_is_retryable(fake_get):
    _, answer = fake_get
    answer(FakeResponse(bad_json=True))

    assert client().LookupRoute("ACA857", now=NOW).status is LookupStatus.ERROR


def test_no_api_key_makes_no_request(fake_get):
    calls, _ = fake_get

    result = FlightAwareClient(apiKey="", apiURL="https://x").LookupRoute("ACA857", now=NOW)

    assert result.status is LookupStatus.ERROR
    assert calls == []


def test_a_found_route_is_cached_per_ident_type(fake_get):
    calls, answer = fake_get
    answer(FakeResponse(payload={"flights": [flight(off=-1)]}))
    c = client()

    c.LookupRoute("ACA857", IDENT_FLIGHT, now=NOW)
    c.LookupRoute("ACA857", IDENT_FLIGHT, now=NOW + 60)
    assert len(calls) == 1

    # Same text, different kind of ident: a separate question.
    c.LookupRoute("ACA857", IDENT_REGISTRATION, now=NOW + 60)
    assert len(calls) == 2


def test_the_cache_expires(fake_get):
    calls, answer = fake_get
    answer(FakeResponse(payload={"flights": [flight(off=-1)]}))
    c = client()

    c.LookupRoute("ACA857", now=NOW)
    c.LookupRoute("ACA857", now=NOW + 3601)

    assert len(calls) == 2


def test_misses_are_not_cached(fake_get):
    calls, _ = fake_get
    c = client()

    c.LookupRoute("CGXYZ", now=NOW)
    c.LookupRoute("CGXYZ", now=NOW + 1)

    assert len(calls) == 2
