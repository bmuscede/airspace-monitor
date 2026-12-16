import math
import time
from typing import Callable, Optional, Tuple

from models import Aircraft, UNKNOWN

# The shortest time between changes of what the display shows: a different
# aircraft, or the idle screen. Both displays share it.
DEFAULT_REFRESH_SECONDS = 120

# How often the same aircraft's altitude, heading and speed are redrawn. Only
# the E-Ink shows them; 0 turns telemetry-only redraws off.
DEFAULT_TELEMETRY_REFRESH_SECONDS = 300

# What makes a frame a different frame: who the aircraft is and where it is
# going. Telemetry is deliberately not in here.
_IDENTITY_FIELDS = (
    "hex", "flight", "type", "reg",
    "origin", "destination",
    "origin_city", "origin_name", "destination_city", "destination_name",
)
_TELEMETRY_FIELDS = ("altitude", "heading", "speed")


def _identity(aircraft: Aircraft) -> Tuple:
    return tuple(getattr(aircraft, name) for name in _IDENTITY_FIELDS)


def _telemetry(aircraft: Aircraft) -> Tuple:
    return tuple(getattr(aircraft, name) for name in _TELEMETRY_FIELDS)


def _fills_in(shown: Aircraft, desired: Aircraft) -> bool:
    """
    True when `desired` only adds what `shown` was missing: every identity
    field is either unchanged or was UNKNOWN before. The same aircraft gaining
    its route or callsign is that; a route that changes is not.
    """
    for name in _IDENTITY_FIELDS:
        before, after = getattr(shown, name), getattr(desired, name)        
        if before != after and before != UNKNOWN:
            return False
    return True


class DisplayGate:
    """
    Decides what the active display shows, and when that is allowed to change.

    One gate sits in front of both displays, so the E-Ink and the split-flap
    keep the same pace. The rules:

    * Switching to a different aircraft, or to or from the idle screen, waits
      until `refresh_seconds` have passed since the last switch. An aircraft
      that drops out of a sweep therefore cannot flick the display to idle and
      back; the tracker's hold keeps it the target for a while first, and this
      keeps whatever is up readable for at least the interval.
    * Blanks fill in straight away. The same aircraft gaining a route or a
      callsign it was showing as "???" is not a change of subject, and
      waiting two minutes to show what we already know would defeat the point.
    * Telemetry alone (altitude, heading, speed) only redraws every
      `telemetry_refresh_seconds`, since a full colour refresh of the E-Ink
      takes most of half a minute.

    Between changes the gate keeps handing out the same Aircraft snapshot, so
    a display can simply redraw whenever what it is given differs from what it
    drew last.
    """

    def __init__(self, refresh_seconds: float = DEFAULT_REFRESH_SECONDS,
                 telemetry_refresh_seconds: float = DEFAULT_TELEMETRY_REFRESH_SECONDS,
                 clock: Callable[[], float] = time.monotonic):
        self.refresh_seconds = refresh_seconds
        self.telemetry_refresh_seconds = telemetry_refresh_seconds
        self._clock = clock

        self._started = False
        self._shown: Optional[Aircraft] = None
        # When the subject (an aircraft, or idle) last changed, and when the
        # shown frame last changed at all.
        self._changed_at = -math.inf
        self._drawn_at = -math.inf

    @property
    def shown(self) -> Optional[Aircraft]:
        return self._shown

    def select(self, desired: Optional[Aircraft], now: Optional[float] = None) -> Optional[Aircraft]:
        """
        Takes what the tracker would like on the display (None for an empty
        sky) and returns what the display should actually show.
        """
        now = self._clock() if now is None else now

        if not self._started:
            return self._switch(desired, now)

        shown = self._shown
        same_subject = (shown is None and desired is None) or (
            shown is not None and desired is not None and shown.hex == desired.hex)

        if same_subject:
            if desired is None:
                return None
            if _identity(desired) == _identity(shown):
                if (self.telemetry_refresh_seconds > 0
                        and now - self._drawn_at >= self.telemetry_refresh_seconds
                        and _telemetry(desired) != _telemetry(shown)):
                    self._shown = desired
                    self._drawn_at = now
                return self._shown
            if _fills_in(shown, desired):
                self._shown = desired
                self._drawn_at = now
                return self._shown

        if now - self._changed_at >= self.refresh_seconds:
            return self._switch(desired, now)
        return self._shown

    def _switch(self, desired: Optional[Aircraft], now: float) -> Optional[Aircraft]:
        self._started = True
        self._shown = desired
        self._changed_at = now
        self._drawn_at = now
        return desired
