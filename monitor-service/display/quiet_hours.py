"""
Quiet hours for the split-flap: a nightly window in which the flaps hold still.

Read from splitflap.quiet_hours on every check, so a change saved from the
dashboard applies on the next hardware cycle. Times are local, and a window
belongs to the night it opens on: with 22:00 to 07:00 on Fridays only, Friday
22:30 and Saturday 06:30 are quiet, while Saturday 22:30 is not.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import FrozenSet, Optional

from utils.config import WEEKDAYS, TimeOfDaySetting, WeekdaysSetting


def _minutes(text: str) -> int:
    hours, minutes = TimeOfDaySetting(text).split(":")
    return int(hours) * 60 + int(minutes)


@dataclass(frozen=True)
class QuietHours:
    start: int                 # minutes after midnight
    end: int
    days: FrozenSet[str]       # the nights the window opens on, from WEEKDAYS
    blank: bool

    @classmethod
    def from_config(cls, section: Optional[dict]) -> Optional["QuietHours"]:
        """
        The window splitflap.quiet_hours describes, or None when it is off,
        unusable, or empty (start and end the same). A broken value turns
        quiet hours off rather than the display: the flaps moving at night is
        the lesser failure.
        """
        if not isinstance(section, dict) or section.get("enabled") is not True:
            return None
        try:
            start = _minutes(section.get("start", ""))
            end = _minutes(section.get("end", ""))
            days = frozenset(WeekdaysSetting(section.get("days", list(WEEKDAYS))))
        except ValueError:
            return None
        if start == end:
            return None
        return cls(start, end, days, section.get("blank", True) is not False)

    def active(self, now: datetime) -> bool:
        """Whether `now`, a local time, falls inside the window."""
        minute = now.hour * 60 + now.minute
        today = WEEKDAYS[now.weekday()]
        if self.start < self.end:
            return today in self.days and self.start <= minute < self.end
        # Past midnight: the evening part is tonight's window, the morning part
        # last night's.
        if minute >= self.start:
            return today in self.days
        if minute < self.end:
            return WEEKDAYS[(now - timedelta(days=1)).weekday()] in self.days
        return False

    @property
    def end_text(self) -> str:
        return f"{self.end // 60:02d}:{self.end % 60:02d}"
