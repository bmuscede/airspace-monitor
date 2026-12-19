"""
Fills a history database with realistic sample traffic, for developing the
History and Aircraft pages without a receiver.

    cd monitor-service
    python -m tools.seed_history --db ../data/history.db --days 90

The receiver sits beside Ottawa (YOW; set radar.home_airport to CYOW to see
arrivals and departures): regional turboprops and narrow-bodies coming and
going, long-haul overhead at cruise, light aircraft doing circuits. Each day
is generated from its date, so reseeding gives the same traffic. Ported from
the dashboard's old sample generator.

Refuses to touch a database that already holds contacts unless --force is
given, so it cannot bury a real history in made-up visits.
"""
import argparse
import random
import sqlite3
import sys
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Sequence, Tuple

from data.history import HistoryStore
from data.reference import AircraftTypeRecord, AirlineRecord, AirportRecord, ReferenceStore

HOME = "YOW"

# Relative traffic by hour of day.
HOURS = [2, 1, 1, 1, 2, 4, 9, 14, 13, 11, 10, 10, 11, 11, 12, 13, 15, 16, 15, 12, 10, 8, 6, 3]


@dataclass(frozen=True)
class Operator:
    code: str
    weight: float
    fleet: int
    nationality: str
    types: Sequence[Tuple[str, int]]
    ports: Sequence[str] = ()
    over: float = 0.0
    overflights: Sequence[Tuple[str, str]] = ()
    night: bool = False


OPERATORS = [
    Operator("JZA", 21, 60, "C", [("DH8D", 3), ("CRJ9", 2)], ["YYZ", "YUL", "YHZ", "YQB", "YWG"], 0.04, [("YUL", "YYZ")]),
    Operator("ACA", 17, 120, "C", [("A320", 3), ("A321", 2), ("BCS3", 3), ("B38M", 2), ("B789", 1)],
             ["YYZ", "YVR", "YYC", "YEG", "YHZ"], 0.22, [("YYZ", "FRA"), ("YYZ", "LHR"), ("YUL", "YVR"), ("YYZ", "CDG")]),
    Operator("POE", 15, 55, "C", [("DH8D", 3), ("E295", 2)], ["YTZ", "YYZ", "YHZ", "YVR", "YYC"], 0.04, [("YTZ", "YQB")]),
    Operator("WJA", 9, 70, "C", [("B738", 3), ("B38M", 2)], ["YYC", "YVR", "YYZ", "YWG", "YEG"], 0.15,
             [("YYZ", "YHZ"), ("YYC", "YHZ"), ("YYZ", "YYT")]),
    Operator("RPA", 5, 40, "N", [("E75L", 1)], ["EWR", "ORD", "IAD", "LGA"], 0.1, [("ORD", "YUL")]),
    Operator("DAL", 4, 60, "N", [("A21N", 2), ("B712", 1), ("CRJ9", 2)], ["DTW", "MSP", "ATL", "JFK"], 0.3, [("ATL", "YUL"), ("DTW", "YUL")]),
    Operator("UAL", 3, 60, "N", [("B39M", 2), ("B772", 1)], ["ORD", "IAD", "EWR"], 0.7, [("DEN", "YUL"), ("ORD", "LHR")]),
    Operator("TSC", 2.5, 18, "C", [("A321", 3), ("A332", 1)], ["CUN", "PUJ", "MBJ"], 0.5, [("YUL", "YYZ"), ("YYZ", "CDG"), ("YUL", "LIS")]),
    Operator("JBU", 1.2, 30, "N", [("A320", 2), ("A21N", 1)], ["BOS", "JFK"], 0.8, [("FLL", "YUL"), ("JFK", "YUL")]),
    Operator("FDX", 1.4, 25, "N", [("B763", 2), ("B752", 1)], ["MEM", "IND"], 0.3, [("CDG", "MEM")], night=True),
    Operator("BAW", 1.2, 20, "G", [("B772", 2), ("B789", 1)], over=1, overflights=[("LHR", "YYZ")]),
    Operator("AFR", 1, 15, "F", [("A359", 1)], over=1, overflights=[("CDG", "YYZ")]),
    Operator("KLM", 0.8, 12, "PH", [("B789", 1)], over=1, overflights=[("AMS", "YYZ")]),
    Operator("DLH", 0.7, 12, "D", [("A346", 1), ("A359", 1)], over=1, overflights=[("FRA", "YYZ")]),
    Operator("UAE", 0.07, 4, "A6", [("A388", 1)], over=1, overflights=[("DXB", "YYZ")]),
    # Private and training flights: no operator code.
    Operator("", 8, 40, "C", [("C172", 5), ("PA28", 3), ("DA40", 2), ("PC12", 1), ("BE58", 1), ("C208", 1)]),
]

PROPS = {"DH8D", "C172", "PA28", "DA40", "PC12", "BE58", "C208"}
HEX_BASE = {"C": 0xC00000, "N": 0xA00000, "G": 0x400000, "F": 0x390000, "PH": 0x480000, "D": 0x3C0000, "A6": 0x896000}
LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"

# Bearings overflights cross the scope on: the airways.
OVER_BEARINGS = [((128, 150), 5), ((308, 330), 5), ((38, 58), 3), ((218, 238), 3), ((350, 372), 2), ((165, 190), 2)]

# Names for the codes above, as FlightAware would supply them.
AIRLINES = {
    "JZA": "Jazz", "ACA": "Air Canada", "POE": "Porter", "WJA": "WestJet", "RPA": "Republic Airways",
    "DAL": "Delta", "UAL": "United", "TSC": "Air Transat", "JBU": "JetBlue", "FDX": "FedEx", "BAW": "British Airways",
    "AFR": "Air France", "KLM": "KLM", "DLH": "Lufthansa", "UAE": "Emirates",
}
AIRPORTS = {
    "YOW": ("CYOW", "Ottawa", "Ottawa Macdonald-Cartier Int'l"), "YYZ": ("CYYZ", "Toronto", "Toronto Pearson Int'l"),
    "YUL": ("CYUL", "Montreal", "Montreal-Trudeau Int'l"), "YHZ": ("CYHZ", "Halifax", "Halifax Stanfield Int'l"),
    "YQB": ("CYQB", "Quebec City", "Quebec City Jean Lesage Int'l"), "YWG": ("CYWG", "Winnipeg", "Winnipeg Richardson Int'l"),
    "YVR": ("CYVR", "Vancouver", "Vancouver Int'l"), "YYC": ("CYYC", "Calgary", "Calgary Int'l"),
    "YEG": ("CYEG", "Edmonton", "Edmonton Int'l"), "YTZ": ("CYTZ", "Toronto", "Billy Bishop Toronto City"),
    "YYT": ("CYYT", "St. John's", "St. John's Int'l"), "EWR": ("KEWR", "Newark", "Newark Liberty Int'l"),
    "ORD": ("KORD", "Chicago", "Chicago O'Hare Int'l"), "IAD": ("KIAD", "Washington", "Washington Dulles Int'l"),
    "LGA": ("KLGA", "New York", "LaGuardia"), "DTW": ("KDTW", "Detroit", "Detroit Metro Wayne County"),
    "MSP": ("KMSP", "Minneapolis", "Minneapolis-St Paul Int'l"), "ATL": ("KATL", "Atlanta", "Hartsfield-Jackson Atlanta Int'l"),
    "JFK": ("KJFK", "New York", "John F Kennedy Int'l"), "DEN": ("KDEN", "Denver", "Denver Int'l"),
    "BOS": ("KBOS", "Boston", "Boston Logan Int'l"), "FLL": ("KFLL", "Fort Lauderdale", "Fort Lauderdale-Hollywood Int'l"),
    "MEM": ("KMEM", "Memphis", "Memphis Int'l"), "IND": ("KIND", "Indianapolis", "Indianapolis Int'l"),
    "CUN": ("MMUN", "Cancún", "Cancún Int'l"), "PUJ": ("MDPC", "Punta Cana", "Punta Cana Int'l"),
    "MBJ": ("MKJS", "Montego Bay", "Sangster Int'l"), "FRA": ("EDDF", "Frankfurt", "Frankfurt Int'l"),
    "LHR": ("EGLL", "London", "London Heathrow"), "CDG": ("LFPG", "Paris", "Paris Charles de Gaulle"),
    "AMS": ("EHAM", "Amsterdam", "Amsterdam Schiphol"), "DXB": ("OMDB", "Dubai", "Dubai Int'l"),
    "LIS": ("LPPT", "Lisbon", "Lisbon Humberto Delgado"),
}
TYPES = {
    "DH8D": ("De Havilland Canada", "Dash 8-400"), "CRJ9": ("Bombardier", "CRJ900"), "A320": ("Airbus", "A320"),
    "A321": ("Airbus", "A321"), "A21N": ("Airbus", "A321neo"), "BCS3": ("Airbus", "A220-300"), "B38M": ("Boeing", "737 MAX 8"),
    "B39M": ("Boeing", "737 MAX 9"), "B738": ("Boeing", "737-800"), "B789": ("Boeing", "787-9 Dreamliner"),
    "E295": ("Embraer", "E195-E2"), "E75L": ("Embraer", "E175"), "B712": ("Boeing", "717-200"), "B772": ("Boeing", "777-200"),
    "A332": ("Airbus", "A330-200"), "B763": ("Boeing", "767-300"), "B752": ("Boeing", "757-200"), "A359": ("Airbus", "A350-900"),
    "A346": ("Airbus", "A340-600"), "A388": ("Airbus", "A380-800"), "C172": ("Cessna", "172 Skyhawk"),
    "PA28": ("Piper", "PA-28 Cherokee"), "DA40": ("Diamond", "DA40 Diamond Star"), "PC12": ("Pilatus", "PC-12"),
    "BE58": ("Beechcraft", "Baron 58"), "C208": ("Cessna", "208 Caravan"),
}


def _weighted(rng: random.Random, options: Sequence[Tuple[object, float]]):
    return rng.choices([value for value, _ in options], weights=[weight for _, weight in options])[0]


def _registration(nationality: str, rng: random.Random) -> str:
    letter = lambda: rng.choice(LETTERS)  # noqa: E731
    if nationality == "C":
        return f"C-{'F' if rng.random() < 0.55 else 'G'}{letter()}{letter()}{letter()}"
    if nationality == "N":
        return f"N{rng.randint(100, 998)}{letter()}{letter()}"
    if nationality == "G":
        return f"G-{letter()}{letter()}{letter()}{letter()}"
    if nationality == "F":
        return f"F-H{letter()}{letter()}{letter()}"
    if nationality == "PH":
        return f"PH-B{letter()}{letter()}"
    if nationality == "D":
        return f"D-AI{letter()}{letter()}"
    return f"A6-E{letter()}{letter()}"


@dataclass
class Airframe:
    hex: str
    registration: str
    aircraft_type: str


def _fleets() -> Dict[str, List[Airframe]]:
    fleets = {}
    for index, operator in enumerate(OPERATORS):
        rng = random.Random(9001 + index * 131)
        fleets[operator.code] = [
            Airframe(f"{HEX_BASE[operator.nationality] + rng.randrange(0x5FFFF):06x}",
                     _registration(operator.nationality, rng), _weighted(rng, operator.types))
            for _ in range(operator.fleet)
        ]
    return fleets


@dataclass
class Visit:
    hex: str
    flight: Optional[str]
    registration: str
    aircraft_type: str
    origin: Optional[str]
    destination: Optional[str]
    first_seen: float
    last_seen: float
    closest_nm: float
    closest_bearing: float
    min_altitude: int
    max_altitude: int
    max_speed: int
    operator: Optional[str] = field(default=None)


def day_visits(day: date, fleets: Dict[str, List[Airframe]], cut: Optional[float] = None) -> List[Visit]:
    """One day's traffic, seeded from its date. Visits starting after `cut` are left out; ones running past it end there."""
    number = day.toordinal()
    rng = random.Random(424242 + number * 7919)
    midnight = time.mktime(datetime(day.year, day.month, day.day).timetuple())
    weekday = day.weekday()  # Monday 0
    base = 138 if weekday == 5 else 152 if weekday == 6 else 184
    count = round(base * (0.9 + 0.2 * rng.random()))

    visits = []
    for _ in range(count):
        operator = _weighted(rng, [(o, o.weight) for o in OPERATORS])
        hour = _weighted(rng, [(h, (9 if 1 <= h <= 5 else 1) if operator.night else w) for h, w in enumerate(HOURS)])
        start = midnight + hour * 3600 + rng.randrange(3600)
        if cut is not None and start >= cut:
            continue
        aircraft = rng.choice(fleets[operator.code])
        jet = aircraft.aircraft_type not in PROPS
        origin = destination = None

        if not operator.code:
            closest = rng.uniform(1, 34)
            bearing = rng.randrange(360)
            low = round(rng.uniform(1500, 3500) / 100) * 100
            high = low + round(rng.uniform(500, 3500) / 100) * 100
            speed = round(rng.uniform(95, 260 if aircraft.aircraft_type in ("PC12", "C208") else 150))
            minutes = rng.uniform(18, 115)
            flight = None if rng.random() < 0.45 else aircraft.registration.replace("-", "")
        elif operator.overflights and rng.random() < operator.over:
            origin, destination = rng.choice(operator.overflights)
            if rng.random() < 0.5:
                origin, destination = destination, origin
            closest = rng.uniform(2, 48)
            span = _weighted(rng, OVER_BEARINGS)
            bearing = round(rng.uniform(*span)) % 360
            high = (30 + rng.randrange(12)) * 1000
            low = high - (0 if rng.random() < 0.7 else 2000)
            speed = round(rng.uniform(440, 560))
            minutes = max(3.0, 2 * (2500 - closest * closest) ** 0.5 / speed * 60)
            flight = f"{operator.code}{100 + rng.randrange(1800)}"
        else:
            arriving = rng.random() < 0.5
            port = rng.choice(operator.ports or [HOME])
            origin, destination = (port, HOME) if arriving else (HOME, port)
            closest = 0.2 + rng.random() * rng.random() * 2.8
            bearing = round(_weighted(rng, [(70, 3), (250, 4), (140, 2), (320, 2)]) + rng.uniform(-9, 9) + 360) % 360
            low = round(rng.uniform(0, 700) / 100) * 100
            high = round(rng.uniform(16000 if jet else 11000, 27000 if jet else 18000) / 500) * 500
            speed = round(rng.uniform(300 if jet else 235, 390 if jet else 300))
            minutes = rng.uniform(13, 24) if arriving else rng.uniform(8, 15)
            number = 7000 + rng.randrange(2000) if operator.code == "JZA" else 100 + rng.randrange(1900)
            flight = f"{operator.code}{number}"

        end = start + minutes * 60
        if cut is not None:
            end = min(end, cut)
        visits.append(Visit(
            hex=aircraft.hex, flight=flight, registration=aircraft.registration, aircraft_type=aircraft.aircraft_type,
            origin=origin, destination=destination, first_seen=start, last_seen=max(end, start + 60),
            closest_nm=round(closest, 1), closest_bearing=bearing, min_altitude=low, max_altitude=high, max_speed=speed,
            operator=operator.code or None,
        ))
    visits.sort(key=lambda visit: visit.first_seen)
    return visits


def seed(db_path: str, days: int, now: Optional[float] = None, force: bool = False, reference: bool = True) -> int:
    """Writes `days` days of traffic ending now into db_path. Returns the number of contacts written."""
    now = time.time() if now is None else now
    store = HistoryStore(db_path=db_path, retention_days=max(days, 90))
    store.Close()

    connection = sqlite3.connect(db_path)
    try:
        existing = connection.execute("SELECT COUNT(*) FROM contacts").fetchone()[0]
        if existing and not force:
            raise SystemExit(f"{db_path} already holds {existing} contacts. Pass --force to add sample traffic anyway.")

        fleets = _fleets()
        today = datetime.fromtimestamp(now).date()
        rows = []
        for offset in range(days - 1, -1, -1):
            day = today - timedelta(days=offset)
            for visit in day_visits(day, fleets, cut=now if offset == 0 else None):
                rows.append((
                    visit.hex, visit.flight, visit.operator, visit.registration, visit.aircraft_type, visit.origin,
                    visit.destination, visit.first_seen, visit.last_seen, visit.closest_nm, visit.closest_bearing,
                    visit.min_altitude, visit.max_altitude, visit.max_speed,
                ))
        with connection:
            connection.executemany(
                "INSERT INTO contacts (hex, flight, operator, registration, aircraft_type, origin, destination, first_seen,"
                " last_seen, closest_nm, closest_bearing, min_altitude, max_altitude, max_speed, sample_count, closed)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 20, 1)",
                rows,
            )
    finally:
        connection.close()

    if reference:
        names = ReferenceStore(db_path)
        for code, (icao, city, name) in AIRPORTS.items():
            names.NoteAirport(AirportRecord(code=code, icao=icao, iata=code, name=name, city=city))
        for code, name in AIRLINES.items():
            names.NoteAirline(AirlineRecord(code=code, name=name))
        for code, (manufacturer, model) in TYPES.items():
            names.NoteAircraftType(AircraftTypeRecord(code=code, manufacturer=manufacturer, model=model))
        names.Close()
    return len(rows)


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--db", required=True, help="history database to fill, e.g. ../data/history.db")
    parser.add_argument("--days", type=int, default=90, help="days of traffic ending now (default 90)")
    parser.add_argument("--force", action="store_true", help="add to a database that already holds contacts")
    parser.add_argument("--no-reference", action="store_true", help="leave airline, airport and type names out")
    args = parser.parse_args(argv)
    written = seed(args.db, args.days, force=args.force, reference=not args.no_reference)
    print(f"Wrote {written} sample contacts over {args.days} days to {args.db}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
