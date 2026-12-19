import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Set, Tuple

from data.flightaware import (
    IDENT_FLIGHT,
    IDENT_REGISTRATION,
    LookupStatus,
    Route,
    normalise_registration,
)
from models import Contact, ContactClosed, ContactOpened, ContactUpdated, UNKNOWN
from utils.logs import GetLogger

# After a lookup that got no answer at all (network, timeout, rate limit), wait
# this long before asking again, doubling each time up to the cap. Lookups run
# on the hardware thread every 2 s, so retrying straight away would hammer the
# API and stall the display for as long as FlightAware was unreachable.
RETRY_BASE_SECONDS = 30
RETRY_MAX_SECONDS = 300


@dataclass
class _Visit:
    """What we have asked FlightAware about one contact during this visit."""
    resolved: bool = False
    # (ident type, ident) pairs FlightAware has given a definite answer for.
    asked: Set[Tuple[str, str]] = field(default_factory=set)
    failures: int = 0
    retry_at: float = 0.0


class RouteEnricher:
    """
    Resolves each contact's route from FlightAware, once per visit.

    Subscribes to the tracker. For every open contact without a route it tries
    the callsign first and then the registration, which is how a flight that
    never broadcasts a callsign still gets one: the hex gives a registration
    from the aircraft database, FlightAware knows what that airframe is flying,
    and the answer carries the flight number as well as the route.

    A lookup only counts once FlightAware has actually answered. A definite
    "no flights for this ident" is not asked again during the visit (the
    answer will not change, and every call costs money), but an error is
    retried with a backoff. Recording the attempt before the call, as this used
    to, turned one timeout into "???" for the whole visit.

    Each answer also names both airports in full, which is how the reference
    store learns airport names and cities without lookups of its own.
    """

    def __init__(self, client, tracker, clock: Callable[[], float] = time.monotonic, logger=None, reference=None):
        self._client = client
        self._tracker = tracker
        self._reference = reference
        self._clock = clock
        self.logger = logger if logger is not None else GetLogger("RouteEnricher")
        self._visits: Dict[str, _Visit] = {}

    def handle_event(self, event) -> None:
        if isinstance(event, ContactClosed):
            self._visits.pop(event.contact.hex, None)
            return
        if not isinstance(event, (ContactOpened, ContactUpdated)):
            return

        contact = event.contact
        visit = self._visits.setdefault(contact.hex, _Visit())
        if visit.resolved:
            return
        if contact.origin != UNKNOWN and contact.destination != UNKNOWN:
            visit.resolved = True
            return

        now = self._clock()
        if now < visit.retry_at:
            return

        for kind, ident in self._candidates(contact):
            if (kind, ident) in visit.asked:
                continue

            result = self._client.LookupRoute(ident, kind)
            
            if result.status is LookupStatus.ERROR:
                visit.failures += 1
                delay = min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** (visit.failures - 1))
                visit.retry_at = now + delay
                self.logger.debug(f"No answer for {kind} {ident} ({contact.hex}); retrying in {delay}s.")
                return

            visit.asked.add((kind, ident))
            if result.status is LookupStatus.FOUND and result.route is not None:
                self._apply(contact, result.route)
                visit.resolved = True
                return
            # NOT_FOUND: fall through to the next way of identifying it.

    @staticmethod
    def _candidates(contact: Contact) -> List[Tuple[str, str]]:
        """What to ask FlightAware, best first, as (ident type, normalised ident)."""
        candidates: List[Tuple[str, str]] = []
        flight = contact.flight.strip().upper() if contact.flight != UNKNOWN else ""
        if flight:
            candidates.append((IDENT_FLIGHT, flight))

        registration = normalise_registration(contact.registration) if contact.registration != UNKNOWN else ""
        # Light aircraft usually broadcast their registration as the callsign;
        # asking about the same ident twice would only pay for the same answer.
        if registration and registration != normalise_registration(flight):
            candidates.append((IDENT_REGISTRATION, registration))
        return candidates

    def _apply(self, contact: Contact, route: Route) -> None:
        if self._reference is not None:
            for airport in (route.origin_airport, route.destination_airport):
                if airport is not None:
                    self._reference.NoteAirport(airport)

        fields = {
            "origin": route.origin,
            "destination": route.destination,
            "origin_city": route.origin_city,
            "origin_name": route.origin_name,
            "destination_city": route.destination_city,
            "destination_name": route.destination_name,
        }
        # A registration lookup is how an aircraft with no callsign gets its
        # flight number. A callsign we already heard is never replaced.
        if contact.flight == UNKNOWN:
            fields["flight"] = route.flight
        self._tracker.apply_identity(contact.hex, **fields)

