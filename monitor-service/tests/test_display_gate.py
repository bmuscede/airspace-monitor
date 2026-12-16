"""
DisplayGate: what both displays show, and how often that may change.

Pure logic with a supplied clock. The rules under test are the ones the
appliance is judged by from across a room: an aircraft stays up long enough to
read, a flaky receiver cannot make the display flicker, and a blank that we
learn the answer to is filled in straight away.
"""

from controller.display_gate import DisplayGate
from models import UNKNOWN, Aircraft


def plane(hex_code="c05f1a", **overrides):
    fields = dict(hex=hex_code, flight="ACA857", origin="YYZ", destination="LHR",
                  type="B789", reg="C-FRSA", altitude=30000, heading=90, speed=450)
    fields.update(overrides)
    return Aircraft(**fields)


def gate(refresh=120, telemetry=300):
    return DisplayGate(refresh_seconds=refresh, telemetry_refresh_seconds=telemetry)


def test_the_first_frame_goes_up_immediately():
    g = gate()
    assert g.select(plane(), now=0).hex == "c05f1a"


def test_idle_goes_up_immediately_at_start_up():
    g = gate()
    assert g.select(None, now=0) is None


def test_a_different_aircraft_waits_for_the_interval():
    g = gate()
    g.select(plane("aaa111"), now=0)

    assert g.select(plane("bbb222"), now=60).hex == "aaa111"
    assert g.select(plane("bbb222"), now=119.9).hex == "aaa111"
    assert g.select(plane("bbb222"), now=120).hex == "bbb222"


def test_going_idle_waits_for_the_interval_too():
    """An aircraft dropped by the receiver must not flick the display to idle."""
    g = gate()
    g.select(plane(), now=0)

    assert g.select(None, now=30) is not None
    assert g.select(None, now=120) is None


def test_an_aircraft_after_a_long_idle_spell_goes_up_at_once():
    g = gate()
    g.select(None, now=0)

    assert g.select(plane(), now=600).hex == "c05f1a"


def test_coming_back_from_idle_also_waits_for_the_interval():
    g = gate()
    g.select(plane("aaa111"), now=0)
    g.select(None, now=120)

    assert g.select(plane("aaa111"), now=150) is None
    assert g.select(plane("aaa111"), now=240).hex == "aaa111"


def test_the_interval_follows_the_setting():
    g = gate(refresh=30)
    g.select(plane("aaa111"), now=0)

    assert g.select(plane("bbb222"), now=30).hex == "bbb222"


def test_a_blank_filling_in_shows_straight_away():
    g = gate()
    g.select(plane(origin=UNKNOWN, destination=UNKNOWN), now=0)

    shown = g.select(plane(origin_city="Toronto"), now=5)

    assert shown.origin == "YYZ"
    assert shown.origin_city == "Toronto"


def test_a_callsign_arriving_late_fills_in_straight_away():
    g = gate()
    g.select(plane(flight=UNKNOWN), now=0)

    assert g.select(plane(), now=3).flight == "ACA857"


def test_filling_in_does_not_restart_the_interval():
    """The aircraft has been up since t=0, so another may replace it at t=120."""
    g = gate()
    g.select(plane("aaa111", origin=UNKNOWN), now=0)
    g.select(plane("aaa111"), now=100)

    assert g.select(plane("bbb222"), now=120).hex == "bbb222"


def test_a_known_value_changing_is_not_a_fill_in():
    g = gate()
    g.select(plane(destination="LHR"), now=0)

    assert g.select(plane(destination="LGW"), now=10).destination == "LHR"
    assert g.select(plane(destination="LGW"), now=120).destination == "LGW"


def test_telemetry_alone_does_not_change_the_frame():
    g = gate()
    first = g.select(plane(altitude=30000), now=0)

    assert g.select(plane(altitude=31000), now=60) is first


def test_telemetry_is_refreshed_on_its_own_slower_timer():
    g = gate(telemetry=300)
    g.select(plane(altitude=30000), now=0)

    assert g.select(plane(altitude=31000), now=299).altitude == 30000
    assert g.select(plane(altitude=31000), now=300).altitude == 31000


def test_a_telemetry_refresh_of_zero_never_redraws_for_telemetry():
    g = gate(telemetry=0)
    g.select(plane(altitude=30000), now=0)

    assert g.select(plane(altitude=31000), now=10_000).altitude == 30000


def test_the_same_snapshot_is_handed_out_between_changes():
    """Displays redraw when what they are given differs; this must not."""
    g = gate()
    first = g.select(plane(), now=0)

    for now in (2, 4, 6, 8):
        assert g.select(plane(speed=450 + now), now=now) is first
