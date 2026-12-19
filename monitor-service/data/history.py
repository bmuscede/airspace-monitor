import os
import sqlite3
import threading
import time
from datetime import date as Date, datetime, timedelta
from typing import Any, Callable, Dict, FrozenSet, Iterable, List, Optional, Set, Tuple

from data.visits import live_contact_id, visit_kind
from models import Contact, ContactClosed, TrackerEvent, UNKNOWN, operator_from_callsign
from utils.logs import GetLogger

# Version 2 adds contacts.operator and the reference tables (data/reference.py).
# There is no migration: a database written by any other version is set aside
# as history.v<N>.db and a fresh one started (see _set_aside_other_versions).
SCHEMA_VERSION = 2

DEFAULT_FLUSH_SECONDS = 300
DEFAULT_RETENTION_DAYS = 90

# How stale the E-Ink counters may get. _push_to_display asks for these on
# every hardware cycle, so they must never become a SQL query on that path.
COUNTER_CACHE_SECONDS = 60

# Retention runs at most this often, and never on the write path.
RETENTION_INTERVAL_SECONDS = 24 * 60 * 60

SCHEMA_STATEMENTS = [
    "CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)",
    """
    CREATE TABLE IF NOT EXISTS contacts (
        id              INTEGER PRIMARY KEY,
        hex             TEXT    NOT NULL,
        flight          TEXT,
        -- ICAO designator from the callsign (ACA for ACA857); NULL for
        -- light aircraft broadcasting their registration.
        operator        TEXT,
        registration    TEXT,
        aircraft_type   TEXT,
        origin          TEXT,
        destination     TEXT,
        first_seen      REAL    NOT NULL,
        last_seen       REAL    NOT NULL,
        closest_nm      REAL    NOT NULL,
        closest_at      REAL,
        closest_bearing REAL,
        min_altitude    INTEGER,
        max_altitude    INTEGER,
        max_speed       INTEGER,
        sample_count    INTEGER NOT NULL DEFAULT 0,
        closed          INTEGER NOT NULL DEFAULT 0
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_contacts_last_seen  ON contacts(last_seen DESC)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_first_seen ON contacts(first_seen)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_hex        ON contacts(hex)",
    "CREATE INDEX IF NOT EXISTS idx_contacts_operator   ON contacts(operator)",
    """
    CREATE TABLE IF NOT EXISTS daily_stats (
        day             TEXT PRIMARY KEY,
        contact_count   INTEGER NOT NULL,
        unique_aircraft INTEGER NOT NULL,
        closest_nm      REAL,
        closest_hex     TEXT
    )
    """,
]

# SQLite has no notion of our local timezone beyond the 'localtime' modifier,
# so day bucketing is expressed once here and reused everywhere.
LOCAL_DAY = "date(%s, 'unixepoch', 'localtime')"


class HistoryStore:
    """
    SQLite persistence for completed contacts.

    The write policy is the whole point: **a contact is only worth writing once,
    when it closes.** While an aircraft is in range everything we care about is
    still changing, so repeated writes would just burn the SD card we are
    trying to protect. That is roughly one insert per aircraft per visit — a few
    hundred a day, against the ~864,000 we would get logging every 2s sweep.

    A backstop flush writes still-open contacts with closed = 0 every
    `flush_seconds` so a power cut costs minutes rather than hours. Anything
    still marked closed = 0 at startup is an orphan from an unclean shutdown and
    gets reconciled to closed = 1: those records are as complete as they will
    ever be.

    Subscribes to ContactTracker events; the tracker knows nothing about this
    class and holds no database handle.
    """

    def __init__(
        self,
        db_path: str,
        flush_seconds: int = DEFAULT_FLUSH_SECONDS,
        retention_days: int = DEFAULT_RETENTION_DAYS,
        contacts_provider: Optional[Callable[[], List[Contact]]] = None,
        logger=None,
    ):
        self.logger = logger if logger is not None else GetLogger("HistoryStore")

        self.db_path = db_path
        self.flush_seconds = flush_seconds
        self.retention_days = retention_days

        # Supplies the currently-open contacts for the backstop flush. Injected
        # rather than reached for, so the flush policy stays here while the
        # tracker stays unaware of us. Only invoked when a flush is actually due.
        self._contacts_provider = contacts_provider

        # Single writer, owned by the hardware thread, guarded by a lock. The
        # connection is created lazily on the first write so it binds to
        # whichever thread actually runs the hardware loop, rather than to
        # whichever thread happened to construct the Controller. SQLite
        # connections are thread-affine and getting that wrong fails every
        # write with a logged error rather than anything louder.
        self._write_lock = threading.RLock()
        self._writer: Optional[sqlite3.Connection] = None
        self._writer_thread: Optional[threading.Thread] = None

        # Readers get their own connection. Sharing one with
        # check_same_thread=False would serialise API reads behind hardware
        # writes and corrupt cursor state under concurrency.
        self._readers = threading.local()

        # (hex, first_seen) -> rowid, so a backstop-flushed contact is updated
        # on close rather than duplicated. Deliberately *not* an id on the
        # Contact model: that would leak persistence back into the tracker.
        self._open_rows: Dict[Tuple[str, float], int] = {}

        self._counter_cache: Optional[Dict[str, int]] = None
        self._counter_cache_at = 0.0

        self._last_flush = time.time()
        self._last_retention = 0.0
        self._closed = False

        directory = os.path.dirname(os.path.abspath(self.db_path))
        if directory:
            os.makedirs(directory, exist_ok=True)

        self._initialise()

    # --- Setup ---

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        # WAL is chosen so API reads can proceed concurrently with
        # hardware-thread writes; the reduced write amplification is a bonus,
        # not the reason.
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")
        connection.execute("PRAGMA busy_timeout=5000")
        return connection

    def _set_aside_other_versions(self) -> None:
        """
        Moves a database written by another schema version out of the way.

        CREATE TABLE IF NOT EXISTS leaves an old table as it was, so an old
        contacts table would fail every insert that names a newer column, and
        each failure is only a logged error while the appliance looks fine.
        Starting afresh, with the old file kept beside it, is honest instead.
        """
        if not os.path.exists(self.db_path):
            return
        try:
            connection = sqlite3.connect(self.db_path, timeout=5.0)
            try:
                row = connection.execute("SELECT version FROM schema_version").fetchone()
            finally:
                connection.close()
        except sqlite3.Error:
            # No schema_version table: a file this store never finished creating.
            return
        if row is None or row[0] == SCHEMA_VERSION:
            return

        base, extension = os.path.splitext(self.db_path)
        target = f"{base}.v{row[0]}{extension}"
        for suffix in ("", "-wal", "-shm"):
            if os.path.exists(self.db_path + suffix):
                os.replace(self.db_path + suffix, target + suffix)
        self.logger.warning(
            f"{self.db_path} was written by schema version {row[0]}, not {SCHEMA_VERSION}. "
            f"It has been moved to {target} and a new history started."
        )

    def _initialise(self) -> None:
        """
        Creates the schema and reconciles orphans, on a throwaway connection so
        we do not bind the writer to the constructing thread.
        """
        self._set_aside_other_versions()
        connection = self._connect()
        try:
            with connection:
                for statement in SCHEMA_STATEMENTS:
                    connection.execute(statement)

                row = connection.execute("SELECT version FROM schema_version").fetchone()
                if row is None:
                    connection.execute(
                        "INSERT INTO schema_version (version) VALUES (?)", (SCHEMA_VERSION,)
                    )

                # Reconcile orphans from an unclean shutdown. Turns a power cut
                # from data loss into slightly-truncated records, for free.
                cursor = connection.execute(
                    "UPDATE contacts SET closed = 1 WHERE closed = 0"
                )
                orphans = cursor.rowcount
        finally:
            connection.close()

        if orphans > 0:
            self.logger.warning(
                f"Reconciled {orphans} contact(s) left open by an unclean shutdown."
            )
        self.logger.info(f"History store ready at {self.db_path}.")

    def _writer_connection(self) -> sqlite3.Connection:
        """The single write connection. Call only under _write_lock."""
        if self._writer is None:
            self._writer = self._connect()
            self._writer_thread = threading.current_thread()
        return self._writer

    def _reader(self) -> sqlite3.Connection:
        connection = getattr(self._readers, "connection", None)
        if connection is None:
            connection = self._connect()
            self._readers.connection = connection
        return connection

    # --- Tracker subscription ---

    def handle_event(self, event: TrackerEvent) -> None:
        """
        Tracker event handler. Register with tracker.subscribe().

        Only ContactClosed touches the disk. Opens and updates are ignored on
        purpose — live tracks stay in the tracker's memory at zero I/O cost.
        """
        if isinstance(event, ContactClosed):
            self._write_closed(event.contact)

    # --- Writes ---

    def _write_closed(self, contact: Contact) -> None:
        if self._closed:
            return
        key = (contact.hex, contact.first_seen)
        try:
            with self._write_lock:
                writer = self._writer_connection()
                rowid = self._open_rows.pop(key, None)
                with writer:
                    if rowid is not None:
                        writer.execute(
                            _UPDATE_SQL, _contact_values(contact, closed=1) + (rowid,)
                        )
                    else:
                        writer.execute(_INSERT_SQL, _contact_values(contact, closed=1))
            self._invalidate_counters()
        except Exception as e:
            self.logger.error(f"Failed to persist contact {contact.hex}: {e}")

    def Flush(self, contacts: Optional[List[Contact]] = None) -> int:
        """
        Backstop flush: writes currently-open contacts with closed = 0 in a
        single transaction. Losing a few minutes of open contacts to a power
        cut is acceptable; losing hours is not.
        """
        if self._closed:
            return 0
        if contacts is None:
            if self._contacts_provider is None:
                return 0
            contacts = self._contacts_provider()
        if not contacts:
            return 0

        try:
            with self._write_lock:
                writer = self._writer_connection()
                with writer:
                    for contact in contacts:
                        key = (contact.hex, contact.first_seen)
                        rowid = self._open_rows.get(key)
                        values = _contact_values(contact, closed=0)
                        if rowid is not None:
                            writer.execute(_UPDATE_SQL, values + (rowid,))
                        else:
                            cursor = writer.execute(_INSERT_SQL, values)
                            self._open_rows[key] = cursor.lastrowid
            self._invalidate_counters()
            return len(contacts)
        except Exception as e:
            self.logger.error(f"Backstop flush failed: {e}")
            return 0

    def Tick(self, now: Optional[float] = None) -> None:
        """
        Housekeeping hook, called once per hardware cycle. Cheap: two timestamp
        comparisons unless a flush or the daily retention pass is actually due.
        """
        if self._closed:
            return
        now = time.time() if now is None else now

        if now - self._last_flush >= self.flush_seconds:
            self._last_flush = now
            written = self.Flush()
            if written:
                self.logger.debug(f"Backstop flush wrote {written} open contact(s).")

        if now - self._last_retention >= RETENTION_INTERVAL_SECONDS:
            self._last_retention = now
            self._run_retention(now)

    def Close(self) -> None:
        """
        Closes the writer connection. Idempotent.

        Must be called from the thread that performed the writes — which is the
        hardware thread, since that is where Controller._finalize() runs.
        """
        with self._write_lock:
            if self._closed:
                return
            self._closed = True
            if self._writer is not None:
                if self._writer_thread is not threading.current_thread():
                    self.logger.warning(
                        "History store closed from a thread that did not own the "
                        "writer; leaving the connection to be reclaimed by exit."
                    )
                else:
                    try:
                        self._writer.close()
                    except Exception as e:
                        self.logger.error(f"Error closing history database: {e}")
                self._writer = None
                self._writer_thread = None
        self.logger.info("History store closed.")

    # --- Retention ---

    def _run_retention(self, now: float) -> None:
        """
        Rolls contacts older than retention_days into daily_stats, then deletes
        them. Runs once a day and never on the write path.
        """
        cutoff_day = (datetime.fromtimestamp(now) - timedelta(days=self.retention_days)).date()
        cutoff = time.mktime(cutoff_day.timetuple())

        try:
            with self._write_lock:
                writer = self._writer_connection()
                with writer:
                    writer.execute(_ROLLUP_SQL, (cutoff,))
                    writer.execute(_ROLLUP_CLOSEST_SQL)
                    cursor = writer.execute(
                        "DELETE FROM contacts WHERE last_seen < ?", (cutoff,)
                    )
                    pruned = cursor.rowcount
                # PRAGMA optimize after pruning keeps the query planner honest.
                # Deliberately no scheduled VACUUM — it rewrites the entire
                # database, which is exactly the bulk write we are avoiding.
                writer.execute("PRAGMA optimize")
            if pruned:
                self.logger.info(
                    f"Retention pruned {pruned} contact(s) older than "
                    f"{self.retention_days} days into daily_stats."
                )
            self._invalidate_counters()
        except Exception as e:
            self.logger.error(f"Retention pass failed: {e}")

    # --- Counters for the E-Ink display ---

    def _invalidate_counters(self) -> None:
        self._counter_cache = None

    def _counters(self) -> Dict[str, int]:
        cache = self._counter_cache
        if cache is not None and (time.time() - self._counter_cache_at) < COUNTER_CACHE_SECONDS:
            return cache

        try:
            connection = self._reader()
            midnight = _local_midnight()

            daily = connection.execute(
                "SELECT COUNT(DISTINCT hex) AS n FROM contacts WHERE first_seen >= ?",
                (midnight,),
            ).fetchone()["n"]

            # total_seen is the *sum of daily uniques*, matching the old
            # in-memory counter so the number on the E-Ink screen does not
            # visibly jump after this deploy. An aircraft seen on three days
            # counts three times — a daily commuter flight counts once per day.
            live = connection.execute(
                f"""
                SELECT COALESCE(SUM(n), 0) AS total FROM (
                    SELECT COUNT(DISTINCT hex) AS n
                    FROM contacts
                    GROUP BY {LOCAL_DAY % 'first_seen'}
                )
                """
            ).fetchone()["total"]

            # Days already rolled off into daily_stats no longer have contact
            # rows. The NOT IN guard keeps a partially-rolled day from being
            # counted twice.
            rolled = connection.execute(
                f"""
                SELECT COALESCE(SUM(unique_aircraft), 0) AS total
                FROM daily_stats
                WHERE day NOT IN (SELECT DISTINCT {LOCAL_DAY % 'first_seen'} FROM contacts)
                """
            ).fetchone()["total"]

            # The number most people *think* "total seen" means. Given its own
            # name rather than quietly redefining the existing one. Only spans
            # retained contacts — rolled-off days keep counts, not identities.
            distinct_ever = connection.execute(
                "SELECT COUNT(DISTINCT hex) AS n FROM contacts"
            ).fetchone()["n"]

            cache = {
                "daily_seen": int(daily),
                "total_seen": int(live) + int(rolled),
                "distinct_aircraft_ever": int(distinct_ever),
            }
        except Exception as e:
            self.logger.error(f"Failed to compute history counters: {e}")
            cache = self._counter_cache or {
                "daily_seen": 0,
                "total_seen": 0,
                "distinct_aircraft_ever": 0,
            }

        self._counter_cache = cache
        self._counter_cache_at = time.time()
        return cache

    @property
    def daily_seen(self) -> int:
        """Distinct aircraft whose visit started since local midnight."""
        return self._counters()["daily_seen"]

    @property
    def total_seen(self) -> int:
        """Sum of daily uniques across all days. Survives service restarts."""
        return self._counters()["total_seen"]

    @property
    def distinct_aircraft_ever(self) -> int:
        """Distinct hexes across every retained contact."""
        return self._counters()["distinct_aircraft_ever"]

    # --- Queries ---

    def GetContacts(
        self,
        before: Optional[float] = None,
        before_id: Optional[int] = None,
        limit: int = 50,
    ) -> Dict[str, Any]:
        """
        Most recent contacts first, keyset-paginated.

        Keyset rather than OFFSET on purpose: rows are inserted underneath the
        cursor as aircraft come and go, and offset pagination silently skips
        and repeats rows under exactly those conditions. `id` breaks ties on
        identical last_seen values.
        """
        limit = max(1, min(int(limit), 500))

        clauses = []
        params: List[Any] = []
        if before is not None:
            if before_id is not None:
                clauses.append("(last_seen < ? OR (last_seen = ? AND id < ?))")
                params.extend([before, before, before_id])
            else:
                clauses.append("last_seen < ?")
                params.append(before)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)

        try:
            rows = self._reader().execute(
                f"""
                SELECT id, hex, flight, operator, registration, aircraft_type, origin, destination,
                       first_seen, last_seen, closest_nm, closest_at, closest_bearing,
                       min_altitude, max_altitude, max_speed, sample_count, closed
                FROM contacts
                {where}
                ORDER BY last_seen DESC, id DESC
                LIMIT ?
                """,
                params,
            ).fetchall()
        except Exception as e:
            self.logger.error(f"Contact query failed: {e}")
            return {"contacts": [], "next_before": None, "next_before_id": None}

        contacts = [dict(row) for row in rows]
        next_before = contacts[-1]["last_seen"] if len(contacts) == limit else None
        next_before_id = contacts[-1]["id"] if len(contacts) == limit else None
        return {
            "contacts": contacts,
            "next_before": next_before,
            "next_before_id": next_before_id,
        }

    def GetStats(self, range_key: str = "today") -> Dict[str, Any]:
        """
        Aggregates computed in SQL. Never make a client page through thousands
        of contacts to work out "closest approach today".
        """
        since = _range_start(range_key)
        where = "WHERE first_seen >= ?" if since is not None else ""
        params: Tuple = (since,) if since is not None else ()

        empty = {
            "range": range_key,
            "since": since,
            "contact_count": 0,
            "distinct_aircraft": 0,
            "closest_nm": None,
            "closest_hex": None,
            "closest_flight": None,
            "closest_at": None,
            "busiest_hour": None,
            "busiest_hour_count": 0,
        }

        try:
            connection = self._reader()

            totals = connection.execute(
                f"SELECT COUNT(*) AS contacts, COUNT(DISTINCT hex) AS aircraft FROM contacts {where}",
                params,
            ).fetchone()

            closest = connection.execute(
                f"""
                SELECT hex, flight, closest_nm, closest_at
                FROM contacts {where}
                ORDER BY closest_nm ASC
                LIMIT 1
                """,
                params,
            ).fetchone()

            busiest = connection.execute(
                f"""
                SELECT strftime('%H', first_seen, 'unixepoch', 'localtime') AS hour,
                       COUNT(*) AS n
                FROM contacts {where}
                GROUP BY hour
                ORDER BY n DESC, hour ASC
                LIMIT 1
                """,
                params,
            ).fetchone()
        except Exception as e:
            self.logger.error(f"Stats query failed: {e}")
            return empty

        return {
            "range": range_key,
            "since": since,
            "contact_count": totals["contacts"] if totals else 0,
            "distinct_aircraft": totals["aircraft"] if totals else 0,
            "closest_nm": closest["closest_nm"] if closest else None,
            "closest_hex": closest["hex"] if closest else None,
            "closest_flight": closest["flight"] if closest else None,
            "closest_at": closest["closest_at"] if closest else None,
            "busiest_hour": int(busiest["hour"]) if busiest and busiest["hour"] is not None else None,
            "busiest_hour_count": busiest["n"] if busiest else 0,
        }


    # --- Logbook and Timeline ---
    #
    # These take the tracker's open contacts as `live`, because a visit still
    # in range has no row until it closes or the backstop flush writes it. A
    # visit that has a row is shown with the live values and the row's id.
    # `home` is the home airport's codes (data/visits.py home_codes), which
    # decide each visit's kind.

    def _kinds(self, home: FrozenSet[str]) -> sqlite3.Connection:
        """This thread's reader, with visit_kind() bound to `home` for the next query."""
        connection = self._reader()
        connection.create_function(
            "visit_kind", 4, lambda o, d, op, alt: visit_kind(o, d, op, alt, home), deterministic=True
        )
        return connection

    def GetDays(self, count: int, live: Iterable[Contact] = (), now: Optional[float] = None) -> List[Dict[str, Any]]:
        """
        Contacts and distinct aircraft for each of the last `count` local days,
        oldest first, today last and counted so far. Days with nothing are
        included, so the strip has no holes. Days already rolled up by
        retention come from daily_stats.
        """
        today = datetime.fromtimestamp(time.time() if now is None else now).date()
        days = [today - timedelta(days=offset) for offset in range(count - 1, -1, -1)]
        start = _day_start(days[0])
        connection = self._reader()

        counts: Dict[str, List[int]] = {
            row["day"]: [row["contacts"], row["aircraft"]]
            for row in connection.execute(
                f"""
                SELECT {LOCAL_DAY % 'first_seen'} AS day, COUNT(*) AS contacts, COUNT(DISTINCT hex) AS aircraft
                FROM contacts WHERE first_seen >= ? GROUP BY day
                """,
                (start,),
            )
        }
        for row in connection.execute(
            "SELECT day, contact_count, unique_aircraft FROM daily_stats WHERE day >= ?", (days[0].isoformat(),)
        ):
            counts.setdefault(row["day"], [row["contact_count"], row["unique_aircraft"]])

        # Open visits with no row yet. Their days' distinct counts have to be
        # taken again with them in, or an aircraft already seen that day would
        # count twice.
        unwritten = self._unwritten([c for c in live if c.first_seen >= start])
        by_day: Dict[str, List[Contact]] = {}
        for contact in unwritten:
            by_day.setdefault(_local_date(contact.first_seen).isoformat(), []).append(contact)
        for day, contacts in by_day.items():
            day_start = _day_start(Date.fromisoformat(day))
            hexes = {
                row["hex"]
                for row in connection.execute(
                    "SELECT DISTINCT hex FROM contacts WHERE first_seen >= ? AND first_seen < ?",
                    (day_start, _day_start(Date.fromisoformat(day) + timedelta(days=1))),
                )
            }
            written = counts.get(day, [0, 0])[0]
            counts[day] = [written + len(contacts), len(hexes | {c.hex for c in contacts})]

        return [
            {
                "date": day.isoformat(),
                "contact_count": counts.get(day.isoformat(), [0, 0])[0],
                "aircraft_count": counts.get(day.isoformat(), [0, 0])[1],
                # TODO: needs the service to record when it or the receiver was down.
                "outage_from": None,
            }
            for day in days
        ]

    def GetDayContacts(self, day: Date, live: Iterable[Contact] = (),
                       home: FrozenSet[str] = frozenset()) -> List[Dict[str, Any]]:
        """Every visit that started on a local date, earliest first, open ones included."""
        start, end = _day_start(day), _day_start(day + timedelta(days=1))
        rows = [
            _row_dict(row)
            for row in self._kinds(home).execute(
                f"SELECT {_CONTACT_FIELDS} FROM contacts WHERE first_seen >= ? AND first_seen < ? ORDER BY first_seen, id",
                (start, end),
            )
        ]
        rows = _merge_live(rows, [c for c in live if start <= c.first_seen < end], home)
        rows.sort(key=lambda row: (row["first_seen"], row["id"]))
        return rows

    def GetAircraftVisits(self, hex_code: str, limit: int, live: Iterable[Contact] = (),
                          home: FrozenSet[str] = frozenset()) -> Dict[str, Any]:
        """One airframe's visits, newest first, and how many are held in all."""
        hex_code = hex_code.lower()
        connection = self._kinds(home)
        total = connection.execute("SELECT COUNT(*) AS n FROM contacts WHERE hex = ?", (hex_code,)).fetchone()["n"]
        rows = [
            _row_dict(row)
            for row in connection.execute(
                f"SELECT {_CONTACT_FIELDS} FROM contacts WHERE hex = ? ORDER BY first_seen DESC, id DESC LIMIT ?",
                (hex_code, limit),
            )
        ]
        open_now = [c for c in live if c.hex == hex_code]
        total += len(self._unwritten(open_now))
        rows = _merge_live(rows, open_now, home)
        rows.sort(key=lambda row: (row["first_seen"], row["id"]), reverse=True)
        return {"hex": hex_code, "total": total, "visits": rows[:limit]}

    def Query(self, live: Iterable[Contact] = (), home: FrozenSet[str] = frozenset()) -> sqlite3.Connection:
        """
        This thread's reader with a `visits` view: every stored contact plus the
        open ones that have no row yet, each with its kind. What the Overview
        and Aircraft reports read (data/history_reports.py), so "today" counts
        the aircraft overhead now, as the day strip does.

        The open contacts go into a TEMP table held in memory on this
        connection only, so concurrent requests on other threads never see
        each other's.
        """
        connection = self._kinds(home)
        connection.execute("PRAGMA temp_store=MEMORY")
        connection.execute(_OPEN_CONTACTS_TABLE)
        connection.execute(_VISITS_VIEW)
        connection.execute("DELETE FROM temp.open_contacts")
        connection.executemany(
            f"INSERT INTO temp.open_contacts ({_VISIT_COLUMNS}) VALUES ({', '.join(['?'] * 16)})",
            [_live_values(contact) for contact in self._unwritten(list(live))],
        )
        # The inserts opened a transaction; holding it would pin this reader
        # to the snapshot it started on.
        connection.commit()
        return connection

    def _unwritten(self, contacts: List[Contact]) -> List[Contact]:
        """The open contacts with no row yet (the backstop flush writes the rest)."""
        if not contacts:
            return []
        earliest = min(c.first_seen for c in contacts)
        written: Set[Tuple[str, float]] = {
            (row["hex"], row["first_seen"])
            for row in self._reader().execute("SELECT hex, first_seen FROM contacts WHERE first_seen >= ?", (earliest,))
        }
        return [c for c in contacts if (c.hex, c.first_seen) not in written]


# --- SQL and row helpers --------------------------------------------------

_COLUMNS = (
    "hex, flight, operator, registration, aircraft_type, origin, destination, "
    "first_seen, last_seen, closest_nm, closest_at, closest_bearing, "
    "min_altitude, max_altitude, max_speed, sample_count, closed"
)

_INSERT_SQL = f"INSERT INTO contacts ({_COLUMNS}) VALUES ({', '.join(['?'] * 17)})"

_UPDATE_SQL = """
UPDATE contacts SET
    hex = ?, flight = ?, operator = ?, registration = ?, aircraft_type = ?, origin = ?,
    destination = ?, first_seen = ?, last_seen = ?, closest_nm = ?,
    closest_at = ?, closest_bearing = ?, min_altitude = ?, max_altitude = ?,
    max_speed = ?, sample_count = ?, closed = ?
WHERE id = ?
"""

# Rolls each expiring day's contacts into a single daily_stats row. Grouped by
# first_seen's local day, matching how daily_seen is defined, so a visit that
# straddles midnight is counted on the day it began.
#
# In practice a given day is rolled exactly once (its contacts are deleted in
# the same transaction), so the ON CONFLICT arm only fires if a day was
# partially rolled by an interrupted earlier pass. Summing is the right
# approximation there for a "sum of daily uniques" total.
_ROLLUP_SQL = f"""
INSERT INTO daily_stats (day, contact_count, unique_aircraft, closest_nm, closest_hex)
SELECT {LOCAL_DAY % 'first_seen'} AS day,
       COUNT(*),
       COUNT(DISTINCT hex),
       MIN(closest_nm),
       NULL
FROM contacts
WHERE last_seen < ?
GROUP BY day
ON CONFLICT(day) DO UPDATE SET
    contact_count   = daily_stats.contact_count + excluded.contact_count,
    unique_aircraft = daily_stats.unique_aircraft + excluded.unique_aircraft,
    closest_nm      = MIN(COALESCE(daily_stats.closest_nm, excluded.closest_nm),
                          COALESCE(excluded.closest_nm, daily_stats.closest_nm))
"""

# Fills in which aircraft made that day's closest approach. Must run before the
# DELETE, while the contact rows still exist.
_ROLLUP_CLOSEST_SQL = f"""
UPDATE daily_stats SET closest_hex = (
    SELECT c.hex FROM contacts AS c
    WHERE {LOCAL_DAY % 'c.first_seen'} = daily_stats.day
    ORDER BY c.closest_nm ASC LIMIT 1
)
WHERE closest_hex IS NULL
  AND EXISTS (
    SELECT 1 FROM contacts AS c
    WHERE {LOCAL_DAY % 'c.first_seen'} = daily_stats.day
  )
"""


def _nullable(value: str) -> Optional[str]:
    """Stores UNKNOWN identity as SQL NULL rather than a literal '???'."""
    return None if value == UNKNOWN or not value else value


def _contact_values(contact: Contact, closed: int) -> Tuple:
    return (
        contact.hex,
        _nullable(contact.flight),
        operator_from_callsign(_nullable(contact.flight)),
        _nullable(contact.registration),
        _nullable(contact.aircraft_type),
        _nullable(contact.origin),
        _nullable(contact.destination),
        contact.first_seen,
        contact.last_seen,
        contact.closest_nm,
        contact.closest_at,
        contact.closest_bearing,
        contact.min_altitude,
        contact.max_altitude,
        contact.max_speed,
        contact.sample_count,
        closed,
    )


def _local_midnight(now: Optional[float] = None) -> float:
    reference = datetime.fromtimestamp(now) if now is not None else datetime.now()
    return time.mktime(reference.replace(hour=0, minute=0, second=0, microsecond=0).timetuple())


def _range_start(range_key: str) -> Optional[float]:
    if range_key == "today":
        return _local_midnight()
    if range_key == "week":
        return _local_midnight() - 6 * 24 * 60 * 60
    return None


# The fields of a HistoryContact, kind included. Needs visit_kind registered
# on the connection (HistoryStore._kinds).
_CONTACT_FIELDS = """
    id, hex, flight, operator, registration, aircraft_type, origin, destination,
    first_seen, last_seen, closest_nm, closest_bearing, min_altitude, max_altitude,
    max_speed, closed, visit_kind(origin, destination, operator, max_altitude) AS kind
"""


# The columns of the `visits` view, before kind.
_VISIT_COLUMNS = (
    "id, hex, flight, operator, registration, aircraft_type, origin, destination, first_seen, last_seen, "
    "closest_nm, closest_bearing, min_altitude, max_altitude, max_speed, closed"
)

_OPEN_CONTACTS_TABLE = """
CREATE TEMP TABLE IF NOT EXISTS open_contacts (
    id INTEGER, hex TEXT, flight TEXT, operator TEXT, registration TEXT, aircraft_type TEXT,
    origin TEXT, destination TEXT, first_seen REAL, last_seen REAL, closest_nm REAL,
    closest_bearing REAL, min_altitude INTEGER, max_altitude INTEGER, max_speed INTEGER, closed INTEGER
)
"""

_VISITS_VIEW = f"""
CREATE TEMP VIEW IF NOT EXISTS visits AS
SELECT *, visit_kind(origin, destination, operator, max_altitude) AS kind FROM (
    SELECT {_VISIT_COLUMNS} FROM main.contacts
    UNION ALL
    SELECT {_VISIT_COLUMNS} FROM temp.open_contacts
)
"""


def _live_values(contact: Contact) -> Tuple:
    """An open contact as a row of _VISIT_COLUMNS."""
    flight = _nullable(contact.flight)
    return (
        live_contact_id(contact.hex, contact.first_seen), contact.hex, flight, operator_from_callsign(flight),
        _nullable(contact.registration), _nullable(contact.aircraft_type), _nullable(contact.origin),
        _nullable(contact.destination), contact.first_seen, contact.last_seen, contact.closest_nm,
        contact.closest_bearing, contact.min_altitude, contact.max_altitude, contact.max_speed, 0,
    )


def _row_dict(row: sqlite3.Row) -> Dict[str, Any]:
    contact = dict(row)
    contact["closed"] = bool(contact["closed"])
    return contact


def _live_dict(contact: Contact, home: FrozenSet[str], row_id: Optional[int] = None) -> Dict[str, Any]:
    """An open contact in the same shape as a row."""
    flight = _nullable(contact.flight)
    origin = _nullable(contact.origin)
    destination = _nullable(contact.destination)
    operator = operator_from_callsign(flight)
    return {
        "id": row_id if row_id is not None else live_contact_id(contact.hex, contact.first_seen),
        "hex": contact.hex,
        "flight": flight,
        "operator": operator,
        "registration": _nullable(contact.registration),
        "aircraft_type": _nullable(contact.aircraft_type),
        "origin": origin,
        "destination": destination,
        "first_seen": contact.first_seen,
        "last_seen": contact.last_seen,
        "closest_nm": contact.closest_nm,
        "closest_bearing": contact.closest_bearing,
        "min_altitude": contact.min_altitude,
        "max_altitude": contact.max_altitude,
        "max_speed": contact.max_speed,
        "closed": False,
        "kind": visit_kind(origin, destination, operator, contact.max_altitude, home),
    }


def _merge_live(rows: List[Dict[str, Any]], live: Iterable[Contact], home: FrozenSet[str]) -> List[Dict[str, Any]]:
    """Rows with each open contact laid over its row (keeping the row's id) or added."""
    index = {(row["hex"], row["first_seen"]): position for position, row in enumerate(rows)}
    for contact in live:
        position = index.get((contact.hex, contact.first_seen))
        if position is None:
            rows.append(_live_dict(contact, home))
        else:
            rows[position] = _live_dict(contact, home, row_id=rows[position]["id"])
    return rows


def _local_date(timestamp: float) -> Date:
    return datetime.fromtimestamp(timestamp).date()


def _day_start(day: Date) -> float:
    """Local midnight at the start of `day`, as epoch seconds. Right across DST changes."""
    return time.mktime(datetime(day.year, day.month, day.day).timetuple())
