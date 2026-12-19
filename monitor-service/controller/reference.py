import threading
import time
from typing import Callable, Dict, Optional, Set, Tuple

from data.flightaware import LookupStatus
from data.reference import AirlineRecord, AircraftTypeRecord, ReferenceStore
from models import ContactOpened, ContactUpdated, UNKNOWN, operator_from_callsign
from utils.logs import GetLogger

AIRLINE = "airline"
AIRCRAFT_TYPE = "aircraft_type"
AIRPORT = "airport"

# At most one lookup this often. These share FlightAware's rate limit with the
# route lookups the display waits on, and nothing here is urgent: a name that
# arrives a minute late is still a name.
REQUEST_SPACING_SECONDS = 10.0

# After no answer at all, wait this long before asking about that code again,
# doubling each time up to the cap.
RETRY_BASE_SECONDS = 60.0
RETRY_MAX_SECONDS = 3600.0


class ReferenceResolver:
    """
    Fills in the names behind airline and aircraft type codes from FlightAware,
    one lookup per code over the life of the appliance.

    Subscribes to the tracker like RouteEnricher, but never calls FlightAware
    on the hardware thread: handle_event() only queues codes it has not seen,
    and a thread of its own works through the queue at REQUEST_SPACING_SECONDS.
    Answers go to the ReferenceStore, which persists them; a code FlightAware
    does not know is recorded too, so it is not paid for again.

    Airports need no lookups of their own (every route answer names both
    ends), except the home airport, which may never appear in a route; Want()
    accepts that as well.
    """

    def __init__(self, client, store: ReferenceStore, spacing: float = REQUEST_SPACING_SECONDS,
                 clock: Callable[[], float] = time.monotonic, logger=None):
        self._client = client
        self._store = store
        self._spacing = spacing
        self._clock = clock
        self.logger = logger if logger is not None else GetLogger("ReferenceResolver")

        self._lock = threading.Lock()
        # (kind, code) -> when it may next be asked, on self._clock.
        self._queue: Dict[Tuple[str, str], float] = {}
        self._failures: Dict[Tuple[str, str], int] = {}
        # Codes this run has finished with, so the per-sweep path is one set lookup.
        self._settled: Set[Tuple[str, str]] = set()

        self._wake = threading.Event()
        self._stopping = threading.Event()
        self._thread: Optional[threading.Thread] = None

    # --- Queueing, from any thread ---

    def handle_event(self, event) -> None:
        """Tracker subscription. Runs on the hardware thread for every aircraft every sweep, so it only queues."""
        if not isinstance(event, (ContactOpened, ContactUpdated)):
            return
        contact = event.contact
        self.Want(AIRLINE, operator_from_callsign(contact.flight if contact.flight != UNKNOWN else None))
        if contact.aircraft_type != UNKNOWN:
            self.Want(AIRCRAFT_TYPE, contact.aircraft_type)

    def Want(self, kind: str, code: Optional[str]) -> None:
        """Asks for the name behind a code, unless it is known or already queued."""
        code = (code or "").strip().upper()
        if not code:
            return
        key = (kind, code)
        if key in self._settled:
            return
        if not self._needs(kind, code):
            self._settled.add(key)
            return
        if not getattr(self._client, "apiKey", ""):
            # Nothing to ask with. The key is read at start-up, so a key added
            # later arrives with the restart that applies it.
            return
        with self._lock:
            if key in self._queue:
                return
            self._queue[key] = self._clock()
        self._wake.set()

    def _needs(self, kind: str, code: str) -> bool:
        if kind == AIRLINE:
            return self._store.NeedsAirline(code)
        if kind == AIRCRAFT_TYPE:
            return self._store.NeedsAircraftType(code)
        if kind == AIRPORT:
            return self._store.AirportByIcao(code) is None
        return False

    # --- The lookup thread ---

    def Start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="reference-resolver", daemon=True)
        self._thread.start()

    def Stop(self, timeout: float = 5.0) -> None:
        self._stopping.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout)
            self._thread = None

    def _run(self) -> None:
        while not self._stopping.is_set():
            key, wait = self._next_due()
            if key is None:
                self._wake.wait(wait)
                self._wake.clear()
                continue
            self.ResolveOne(*key)
            # Space the requests out whatever the answer was.
            self._stopping.wait(self._spacing)

    def _next_due(self) -> Tuple[Optional[Tuple[str, str]], Optional[float]]:
        """The queued code that is due soonest, or None and how long until one is (None: nothing queued)."""
        with self._lock:
            if not self._queue:
                return None, None
            key, due = min(self._queue.items(), key=lambda item: item[1])
            now = self._clock()
            if due > now:
                return None, due - now
            del self._queue[key]
            return key, None

    def ResolveOne(self, kind: str, code: str) -> LookupStatus:
        """One lookup, its answer recorded. Public so tests can drive it without the thread."""
        key = (kind, code)
        if kind == AIRLINE:
            result = self._client.LookupOperator(code)
        elif kind == AIRCRAFT_TYPE:
            result = self._client.LookupAircraftType(code)
        else:
            result = self._client.LookupAirport(code)

        if result.status is LookupStatus.ERROR:
            failures = self._failures.get(key, 0) + 1
            self._failures[key] = failures
            delay = min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** (failures - 1))
            with self._lock:
                self._queue.setdefault(key, self._clock() + delay)
            self.logger.debug(f"No answer for {kind} {code}; asking again in {delay:.0f}s.")
            return result.status

        self._failures.pop(key, None)
        self._settled.add(key)
        if kind == AIRLINE:
            self._store.NoteAirline(result.record or AirlineRecord(code=code))
        elif kind == AIRCRAFT_TYPE:
            self._store.NoteAircraftType(result.record or AircraftTypeRecord(code=code))
        elif result.record is not None:
            self._store.NoteAirport(result.record)
        return result.status
