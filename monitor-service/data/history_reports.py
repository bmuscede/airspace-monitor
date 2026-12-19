"""
The History Overview and the Aircraft page: totals over a period, worked out
in SQL so the Pi sends a few hundred numbers rather than thousands of rows.

Every query reads HistoryStore.Query()'s `visits` view: stored contacts plus
the ones in range now, each with its kind. A period is whole local days ending
now, so "7 days" is today so far and the six days before it.
"""
import sqlite3
import time
from datetime import date as Date, datetime, timedelta
from typing import Any, Dict, FrozenSet, Iterable, List, Optional

from data.history import LOCAL_DAY, HistoryStore, _day_start
from models import Contact

RANGE_DAYS = {"today": 1, "7d": 7, "30d": 30, "90d": 90}

# How many top operators, types and routes the Overview ranks.
TOP_N = 6

# Closest-approach bands, nautical miles. The last runs to the radar's range.
CLOSENESS_EDGES = (0.0, 1.0, 5.0, 15.0, 30.0)

# What the Overview's records and the Logbook's rows have in common.
_FIELDS = (
    "id, hex, flight, operator, registration, aircraft_type, origin, destination, first_seen, last_seen, "
    "closest_nm, closest_bearing, min_altitude, max_altitude, max_speed, closed, kind"
)

_HOUR = "CAST(strftime('%H', first_seen, 'unixepoch', 'localtime') AS INTEGER)"
_WEEKDAY = "CAST(strftime('%w', first_seen, 'unixepoch', 'localtime') AS INTEGER)"
_DAY = LOCAL_DAY % "first_seen"


def _today(now: float) -> Date:
    return datetime.fromtimestamp(now).date()


def _days(first: Date, last: Date) -> List[Date]:
    return [first + timedelta(days=n) for n in range((last - first).days + 1)]


def _contact(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    contact = dict(row)
    contact["closed"] = bool(contact["closed"])
    return contact


class HistoryReports:
    """Aggregates over HistoryStore. Stateless: every call takes the open contacts and home codes it needs."""

    def __init__(self, store: HistoryStore):
        self._store = store

    # --- Overview ---

    def Summary(self, range_key: str, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset(),
                now: Optional[float] = None) -> Dict[str, Any]:
        now = time.time() if now is None else now
        today = _today(now)
        span = RANGE_DAYS[range_key]
        days = _days(today - timedelta(days=span - 1), today)
        since = _day_start(days[0])
        window = (since, now)
        c = self._store.Query(live, home)

        totals = c.execute(
            "SELECT COUNT(*) AS n, COUNT(DISTINCT hex) AS aircraft, SUM(kind = 'overflight') AS over"
            " FROM visits WHERE first_seen >= ? AND first_seen <= ?",
            window,
        ).fetchone()
        count = totals["n"]
        repeats = c.execute(
            "SELECT COUNT(*) AS n FROM (SELECT hex FROM visits WHERE first_seen >= ? AND first_seen <= ?"
            " GROUP BY hex HAVING COUNT(*) > 1)",
            window,
        ).fetchone()["n"]

        if range_key == "today":
            # Last week's same weekday, up to the same time of day.
            previous_since = _day_start(today - timedelta(days=7))
            previous = (previous_since, previous_since + (now - since))
        else:
            previous = (_day_start(days[0] - timedelta(days=span)), since)
        previous_count = None
        if previous[0] >= _day_start(today - timedelta(days=self._store.retention_days)):
            previous_count = c.execute(
                "SELECT COUNT(*) AS n FROM visits WHERE first_seen >= ? AND first_seen < ?", previous
            ).fetchone()["n"]

        if range_key == "today":
            per_hour = dict(c.execute(
                f"SELECT {_HOUR} AS h, COUNT(*) FROM visits WHERE first_seen >= ? AND first_seen <= ? GROUP BY h", window
            ).fetchall())
            contact_series = [per_hour.get(hour, 0) for hour in range(datetime.fromtimestamp(now).hour + 1)]
            aircraft_series = None
        else:
            per_day = {
                row[0]: (row[1], row[2])
                for row in c.execute(
                    f"SELECT {_DAY} AS d, COUNT(*), COUNT(DISTINCT hex) FROM visits"
                    " WHERE first_seen >= ? AND first_seen <= ? GROUP BY d",
                    window,
                )
            }
            contact_series = [per_day.get(day.isoformat(), (0, 0))[0] for day in days]
            aircraft_series = [per_day.get(day.isoformat(), (0, 0))[1] for day in days]

        busiest = c.execute(
            f"SELECT {_HOUR} AS h, COUNT(*) AS n FROM visits WHERE first_seen >= ? AND first_seen <= ?"
            " GROUP BY h ORDER BY n DESC, h ASC LIMIT 1",
            window,
        ).fetchone()

        # Whole minutes: "a typical visit is 14 minutes", not 13.55.
        median = None
        if count:
            median = c.execute(
                "SELECT (last_seen - first_seen) / 60.0 AS m FROM visits WHERE first_seen >= ? AND first_seen <= ?"
                " ORDER BY m LIMIT 1 OFFSET ?",
                window + (count // 2,),
            ).fetchone()["m"]
            median = float(round(median))

        def record(order: str, condition: str = "1") -> Optional[Dict[str, Any]]:
            return _contact(c.execute(
                f"SELECT {_FIELDS} FROM visits WHERE first_seen >= ? AND first_seen <= ? AND {condition}"
                f" ORDER BY {order}, first_seen DESC LIMIT 1",
                window,
            ).fetchone())

        most = c.execute(
            "SELECT hex, COUNT(*) AS n FROM visits WHERE first_seen >= ? AND first_seen <= ?"
            " GROUP BY hex HAVING n > 1 ORDER BY n DESC, MAX(first_seen) DESC LIMIT 1",
            window,
        ).fetchone()
        most_visits = None
        if most is not None:
            latest = c.execute(
                "SELECT registration, aircraft_type, operator FROM visits WHERE hex = ? ORDER BY first_seen DESC LIMIT 1",
                (most["hex"],),
            ).fetchone()
            most_visits = {"hex": most["hex"], "visits": most["n"], **dict(latest)}

        return {
            "range": range_key,
            "since": since,
            "until": now,
            "contact_count": count,
            "previous_contact_count": previous_count,
            "aircraft_count": totals["aircraft"],
            "repeat_aircraft_count": repeats,
            "contact_series": contact_series,
            "aircraft_series": aircraft_series,
            "busiest_hour": busiest["h"] if busiest else None,
            "busiest_hour_count": busiest["n"] if busiest else 0,
            "median_visit_minutes": median,
            "overflight_share": (totals["over"] or 0) / count if count else 0.0,
            "records": {
                "closest": record("closest_nm ASC"),
                "highest": record("max_altitude DESC", "max_altitude IS NOT NULL"),
                "fastest": record("max_speed DESC", "max_speed IS NOT NULL"),
                "longest": record("(last_seen - first_seen) DESC"),
                "most_visits": most_visits,
            },
        }

    def Series(self, range_key: str, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset(),
               now: Optional[float] = None) -> Dict[str, Any]:
        """Contacts per hour of today, or per day of the period, with the average to draw against."""
        now = time.time() if now is None else now
        today = _today(now)
        c = self._store.Query(live, home)

        if range_key == "today":
            midnight = _day_start(today)
            per_hour = dict(c.execute(
                f"SELECT {_HOUR} AS h, COUNT(*) FROM visits WHERE first_seen >= ? AND first_seen <= ? GROUP BY h",
                (midnight, now),
            ).fetchall())
            week = c.execute(
                "SELECT COUNT(*) AS n FROM visits WHERE first_seen >= ? AND first_seen < ?",
                (_day_start(today - timedelta(days=7)), midnight),
            ).fetchone()["n"]
            points = [
                {"start": time.mktime(datetime(today.year, today.month, today.day, hour).timetuple()),
                 "count": per_hour.get(hour, 0), "outage_from": None}
                for hour in range(24)
            ]
            return {"range": range_key, "unit": "hour", "points": points, "average": week / 7 / 24}

        days = _days(today - timedelta(days=RANGE_DAYS[range_key] - 1), today)
        per_day = dict(c.execute(
            f"SELECT {_DAY} AS d, COUNT(*) FROM visits WHERE first_seen >= ? AND first_seen <= ? GROUP BY d",
            (_day_start(days[0]), now),
        ).fetchall())
        counts = [per_day.get(day.isoformat(), 0) for day in days]
        # Today is not over, so it is left out of the average it is drawn against.
        full = counts[:-1]
        return {
            "range": range_key,
            "unit": "day",
            # TODO: outage_from needs the service to record when it or the receiver was down.
            "points": [{"start": _day_start(day), "count": n, "outage_from": None} for day, n in zip(days, counts)],
            "average": sum(full) / len(full) if full else 0.0,
        }

    def Breakdown(self, range_key: str, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset(),
                  now: Optional[float] = None, max_range_nm: float = 50.0) -> Dict[str, Any]:
        """Top operators and types, closeness bands and routes for the period."""
        now = time.time() if now is None else now
        since = _day_start(_today(now) - timedelta(days=RANGE_DAYS[range_key] - 1))
        window = (since, now)
        c = self._store.Query(live, home)
        where = "first_seen >= ? AND first_seen <= ?"

        count = c.execute(f"SELECT COUNT(*) AS n FROM visits WHERE {where}", window).fetchone()["n"]
        operators = c.execute(
            f"SELECT operator AS code, COUNT(*) AS contacts FROM visits WHERE {where}"
            " GROUP BY operator ORDER BY contacts DESC, operator LIMIT ?",
            window + (TOP_N,),
        ).fetchall()
        # GROUP BY counts the flights with no operator as one group of their own.
        operator_count = c.execute(
            f"SELECT COUNT(*) AS n FROM (SELECT 1 FROM visits WHERE {where} GROUP BY operator)", window
        ).fetchone()["n"]
        types = c.execute(
            f"SELECT aircraft_type AS code, COUNT(*) AS contacts FROM visits WHERE {where} AND aircraft_type IS NOT NULL"
            " GROUP BY aircraft_type ORDER BY contacts DESC, aircraft_type LIMIT ?",
            window + (TOP_N,),
        ).fetchall()
        type_count = c.execute(
            f"SELECT COUNT(DISTINCT aircraft_type) AS n FROM visits WHERE {where}", window
        ).fetchone()["n"]

        edges = list(CLOSENESS_EDGES) + [max(CLOSENESS_EDGES[-1], float(max_range_nm))]
        band_sql = ", ".join(
            # The last band takes everything from its start up, whatever the range was when it was heard.
            f"SUM(closest_nm >= {low}" + (f" AND closest_nm < {high})" if index < len(edges) - 2 else ")")
            for index, (low, high) in enumerate(zip(edges, edges[1:]))
        )
        bands = c.execute(f"SELECT {band_sql} FROM visits WHERE {where}", window).fetchone()
        closeness = [
            {"min_nm": low, "max_nm": high, "contacts": bands[index] or 0}
            for index, (low, high) in enumerate(zip(edges, edges[1:]))
        ]

        routes = []
        for row in c.execute(
            f"SELECT MIN(origin, destination) AS a, MAX(origin, destination) AS b, COUNT(*) AS contacts FROM visits"
            f" WHERE {where} AND origin IS NOT NULL AND destination IS NOT NULL AND origin != destination"
            " GROUP BY a, b ORDER BY contacts DESC, a, b LIMIT ?",
            window + (TOP_N,),
        ):
            # Home first reads better: Ottawa – Toronto.
            pair = (row["b"], row["a"]) if row["b"] in home else (row["a"], row["b"])
            routes.append({"airports": list(pair), "contacts": row["contacts"]})

        return {
            "range": range_key,
            "contact_count": count,
            "operators": [dict(row) for row in operators],
            "operator_count": operator_count,
            "types": [dict(row) for row in types],
            "type_count": type_count,
            "closeness": closeness,
            "routes": routes,
        }

    def Heatmap(self, days: int, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset(),
                now: Optional[float] = None) -> Dict[str, Any]:
        """Average contacts by weekday (0 = Sunday) and hour, over the last `days` full days."""
        now = time.time() if now is None else now
        today = _today(now)
        span = _days(today - timedelta(days=days), today - timedelta(days=1))
        occurrences = [0] * 7
        for day in span:
            occurrences[(day.weekday() + 1) % 7] += 1

        sums = [[0] * 24 for _ in range(7)]
        for weekday, hour, n in self._store.Query(live, home).execute(
            f"SELECT {_WEEKDAY} AS w, {_HOUR} AS h, COUNT(*) FROM visits WHERE first_seen >= ? AND first_seen < ?"
            " GROUP BY w, h",
            (_day_start(span[0]), _day_start(today)),
        ):
            sums[weekday][hour] = n
        return {
            "days": days,
            "averages": [[n / occurrences[w] if occurrences[w] else 0.0 for n in sums[w]] for w in range(7)],
        }

    # --- Aircraft page ---

    def Operators(self, range_key: str, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset(),
                  now: Optional[float] = None) -> Dict[str, Any]:
        """Every operator in the period, most visits first, with its fleet mix and most-seen airframe."""
        now = time.time() if now is None else now
        window = (_day_start(_today(now) - timedelta(days=RANGE_DAYS[range_key] - 1)), now)
        c = self._store.Query(live, home)
        where = "first_seen >= ? AND first_seen <= ?"

        types: Dict[Optional[str], List[Dict[str, Any]]] = {}
        for row in c.execute(
            f"SELECT operator, aircraft_type, COUNT(*) AS n FROM visits WHERE {where} AND aircraft_type IS NOT NULL"
            " GROUP BY operator, aircraft_type ORDER BY n DESC, aircraft_type",
            window,
        ):
            types.setdefault(row["operator"], []).append({"aircraft_type": row["aircraft_type"], "visits": row["n"]})

        airframes: Dict[Optional[str], Dict[str, Any]] = {}
        for row in c.execute(
            f"SELECT operator, registration, COUNT(*) AS n FROM visits WHERE {where} AND registration IS NOT NULL"
            " GROUP BY operator, registration ORDER BY n DESC, registration",
            window,
        ):
            airframes.setdefault(row["operator"], {"registration": row["registration"], "visits": row["n"]})

        operators = []
        total = 0
        for row in c.execute(
            f"SELECT operator, COUNT(*) AS visits, COUNT(DISTINCT hex) AS aircraft FROM visits WHERE {where}"
            " GROUP BY operator ORDER BY visits DESC, operator",
            window,
        ):
            total += row["visits"]
            operators.append({
                "code": row["operator"],
                "visits": row["visits"],
                "aircraft": row["aircraft"],
                "types": types.get(row["operator"], []),
                "top_airframe": airframes.get(row["operator"]),
            })
        return {"range": range_key, "visit_count": total, "operators": operators}

    def Regulars(self, days: int, per_operator: int, limit: int, live: Iterable[Contact] = (),
                 home: FrozenSet[str] = frozenset(), now: Optional[float] = None) -> List[Dict[str, Any]]:
        """
        The airframes seen most often (twice at least), no more than
        `per_operator` from any one operator so one airline's fleet cannot
        fill the list.
        """
        now = time.time() if now is None else now
        since = _day_start(_today(now) - timedelta(days=days - 1))
        c = self._store.Query(live, home)

        taken: Dict[Optional[str], int] = {}
        regulars = []
        for row in c.execute(
            "SELECT hex, COUNT(*) AS n, MAX(last_seen) AS last_seen FROM visits WHERE first_seen >= ?"
            " GROUP BY hex HAVING n > 1 ORDER BY n DESC, last_seen DESC",
            (since,),
        ).fetchall():
            latest = c.execute(
                "SELECT registration, aircraft_type, operator FROM visits WHERE hex = ? AND first_seen >= ?"
                " ORDER BY first_seen DESC LIMIT 1",
                (row["hex"], since),
            ).fetchone()
            if taken.get(latest["operator"], 0) >= per_operator:
                continue
            taken[latest["operator"]] = taken.get(latest["operator"], 0) + 1

            route = c.execute(
                "SELECT origin, destination, COUNT(*) AS n FROM visits WHERE hex = ? AND first_seen >= ?"
                " AND origin IS NOT NULL AND destination IS NOT NULL GROUP BY origin, destination"
                " ORDER BY n DESC, MAX(first_seen) DESC LIMIT 1",
                (row["hex"], since),
            ).fetchone()
            regulars.append({
                "hex": row["hex"],
                **dict(latest),
                "visits": row["n"],
                "usual_route": {"origin": route["origin"], "destination": route["destination"]} if route else None,
                "last_seen": row["last_seen"],
            })
            if len(regulars) >= limit:
                break
        return regulars

    def RareTypes(self, days: int, max_visits: int, limit: int, live: Iterable[Contact] = (),
                  home: FrozenSet[str] = frozenset(), now: Optional[float] = None) -> List[Dict[str, Any]]:
        """Aircraft types seen fewer than `max_visits` times, rarest first, then most recent."""
        now = time.time() if now is None else now
        since = _day_start(_today(now) - timedelta(days=days - 1))
        c = self._store.Query(live, home)

        rare = []
        for row in c.execute(
            "SELECT aircraft_type, COUNT(*) AS n, MAX(first_seen) AS latest FROM visits"
            " WHERE first_seen >= ? AND aircraft_type IS NOT NULL GROUP BY aircraft_type"
            " HAVING n < ? ORDER BY n ASC, latest DESC LIMIT ?",
            (since, max_visits, limit),
        ).fetchall():
            operator = c.execute(
                "SELECT operator FROM visits WHERE aircraft_type = ? AND first_seen >= ? AND operator IS NOT NULL"
                " GROUP BY operator ORDER BY COUNT(*) DESC, operator LIMIT 1",
                (row["aircraft_type"], since),
            ).fetchone()
            latest = c.execute(
                "SELECT origin, destination, max_altitude, last_seen FROM visits WHERE aircraft_type = ? AND first_seen >= ?"
                " ORDER BY first_seen DESC LIMIT 1",
                (row["aircraft_type"], since),
            ).fetchone()
            rare.append({
                "aircraft_type": row["aircraft_type"],
                "operator": operator["operator"] if operator else None,
                "visits": row["n"],
                "last_seen": latest["last_seen"],
                "last_origin": latest["origin"],
                "last_destination": latest["destination"],
                "last_altitude": latest["max_altitude"],
            })
        return rare
