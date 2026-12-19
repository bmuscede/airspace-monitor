# Monitor Service

## Overview

The monitor-service is the core orchestrator of the Airspace Monitor project. Running on a headless Raspberry Pi (DietPi), it handles live ADS-B data ingestion, external API routing, background database management, and physical hardware control (SPI for the E-Ink panel, USB serial for the split-flap).

## Tech Stack

* **Language:** Python 3
* **Web Framework:** FastAPI with Uvicorn
* **Hardware Libraries:** pyserial (USB serial for the Split-Flap), spidev (SPI for E-Ink), waveshare-epaper. The Waveshare driver reaches for `gpiozero`, which needs the `lgpio` pin factory; both are installed from apt (`python3-gpiozero`, `python3-lgpio`) and reached through a venv created with `--system-site-packages`.
* **Data Processing:** requests, csv
* **Persistence:** SQLite (WAL mode)

## Runtime state: a three-way split

Runtime state used to live in a single `SystemState` class that mixed three
unrelated concerns. It is now split three ways, with strictly separated
responsibilities:

| Component | Owns | Knows about |
|---|---|---|
| `controller/state.py` — `SystemState` | Hardware and service state only | Nothing else |
| `controller/tracker.py` — `ContactTracker` | Live air picture, track continuity, event emission | Nothing else — **no disk I/O whatsoever** |
| `data/history.py` — `HistoryStore` | SQLite persistence, flush policy, retention | Subscribes to tracker events |

The dependency arrow only points one way: `HistoryStore` subscribes to
`ContactTracker`, never the reverse. The tracker has no database handle, no
file path, and does not import `sqlite3`. That constraint is what guarantees a
per-cycle update costs zero writes to the SD card, and it is what makes the
tracker directly unit-testable with synthetic `Aircraft` lists and no mocking.

`Controller.GetState()` composes the API snapshot from `SystemState` and
`ContactTracker`. `SystemStateSnapshot` is unchanged on the wire.

### state.py (Hardware and service state)

Uptime, whether the loop is running, which display is active, whether readsb is
feeding us, and the last update timestamp. Nothing about aircraft. Guarded by an
`RLock`.

### tracker.py (The live air picture)

A **contact** is one aircraft's *visit* to our airspace: from first detection
until the receiver stops hearing it for longer than `history.contact_gap_seconds`
(default 300). Contacts persist across sweeps, so the system can finally tell
"new contact this sweep" apart from "overhead for ten minutes".

`update(aircraft_list)` runs once per hardware cycle, replacing the old
`SystemState.update_aircraft()`. It opens contacts for unseen hexes, merges
telemetry and identity into known ones, re-runs the display-target selection,
and sweeps for departures. The departure sweep runs **even when the sweep list
is empty**, or contacts would never close during quiet periods.

The tracker takes ownership of the `Aircraft` objects passed in, so a cycle
costs zero model copies. External reads (`all_aircraft`, `contacts`,
`get_contact`) return copies.

#### Best-known identity

Identity arrives late and inconsistently: readsb sends no type or
registration (those come from the aircraft database, when it knows the hex),
the callsign is often missing for the first sweeps or for the whole visit, and
the route only ever comes from FlightAware. The last sweep is routinely *less*
identified than what we knew mid-visit, so the fields in `IDENTITY_FIELDS` —
`flight`, `registration`, `aircraft_type`, `origin`, `destination` and the
airport city and name for each end — are **sticky**: the tracker keeps the best
non-unknown value it has ever seen and never blindly overwrites with the latest
sweep. Positional telemetry (lat, lon, altitude, speed, heading, distance,
bearing) always takes the latest value.

A consequence worth exploiting: enrichment is a per-*contact* event rather than
a per-sweep one. `RouteEnricher` (`controller/enrichment.py`) subscribes to the
tracker and looks the route up while a contact's origin or destination is
unknown, and the answer sticks for the rest of the visit:

1. **Flight number first, then registration.** A contact with neither has
   nothing to ask by, so it waits; one that gains a callsign or registration
   later in the visit is looked up then. A registration identical to the
   callsign (a GA aircraft squawking its tail number) is only asked once.
2. **An attempt counts once it has an answer.** A `FOUND` resolves the visit
   and a `NOT_FOUND` moves on to the next ident. An `ERROR` (no API key, 429,
   5xx, timeout, unreadable JSON) records nothing, so the same ident is asked
   again after a backoff of 30 s doubling to at most 5 minutes. Recording the
   attempt before the call is what used to make a single transient failure
   cost the whole visit its route.
3. **A new visit starts over.** `ContactClosed` drops the per-hex state.

An aircraft looked up by registration has no callsign, so the enricher also
fills `flight` from the route's ident when the contact has none. The TTL cache
in `flightaware.py` still answers repeat questions for free (a flight seen on
consecutive days, or two visits close together).

#### The event contract

Three transitions, defined as dataclasses in `models.py`. **This is the
load-bearing interface for later phases** — Phase 3 streams these over SSE and
Phase 4 dead-reckons between them.

* **`ContactOpened(contact)`** — a hex not seen within the gap window.
* **`ContactUpdated(contact, previous)`** — telemetry refresh on a known track.
  `previous` is the `Aircraft` the contact carried before this sweep, so a
  subscriber can compute deltas without keeping its own shadow copy.
* **`ContactClosed(contact)`** — gap timeout exceeded, or a clean shutdown.
  Carries the completed record.

Subscribe with `tracker.subscribe(handler)`. Two rules matter:

1. **Handlers are never invoked while the tracker lock is held.** `HistoryStore`
   does SQLite I/O in its handler, and dispatching under the lock would block
   every API read for the duration of a disk write. The pattern is: mutate under
   lock → collect events into a local list → release lock → dispatch.
2. **A subscriber that raises cannot kill the hardware loop.** Every handler call
   is wrapped and failures are logged.

#### Display target selection

The sticky-closest logic that used to live in `Controller._pick_closest` is now
`ContactTracker.current_display_target`. It reasons about whether a contact
persists across cycles, which is tracker behaviour and had no business being an
orchestrator side effect. All four rules are preserved exactly:

1. Pick the closest when nothing is displayed.
2. Keep the current aircraft while it remains in range.
3. Switch only when another is *strictly* closer.
4. Fall back to the closest when the current one leaves range.

"Still in range" means heard within `display.hold_seconds` (default 60), not
merely still an open contact. A receiver at the edge of its range misses sweeps
all the time, and dropping the target on the first missed sweep is what made
the display flick away from an aircraft and straight back. The hold is
deliberately far shorter than the contact gap, which would freeze the display
on an aircraft that has really gone. A held target keeps the distance it was
last heard at, so a strictly closer aircraft still takes over (rule 3), and an
empty sweep keeps a held target up rather than blanking the screen.

Rule 3 compares against the target's distance as of the *previous* cycle it was
heard in. That one-cycle hysteresis is what stops the display thrashing between
two converging aircraft.

This is *which aircraft is the target*. How often the screen may follow it is
the display gate's job (see controller.py).

#### Known behaviour

If `readsb` dies, `_read_aircraft` returns `[]` and every contact will close
after the gap timeout, recording a mass departure that never happened. Accepted
for now — but the History UI will eventually want to tell "quiet sky" apart from
"receiver down", which needs a receiver-health signal rather than an empty sweep.

### history.py (Contact persistence)

SQLite at `data/history.db`, created on first run. `schema_version` is 2: each
contact also records its `operator`, the ICAO designator from an airline
callsign (`ACA` for `ACA857`, NULL for a light aircraft broadcasting its
registration), and the same file holds the reference tables (see
`reference.py` below). There is no migration. A database written by another
version is moved aside as `history.v<N>.db` and a fresh one started, rather
than failing every insert against an old table.

#### Write policy: write on close, not on ping

**A contact is only worth writing once, when it closes.** While an aircraft is
in range everything we care about is still changing, so repeated writes would be
pure waste of the resource we are protecting.

* Live tracks stay in the tracker's memory. Zero I/O.
* On `ContactClosed`, write one row.

That is roughly one insert per aircraft per visit — a few hundred a day, against
the ~864,000 we would get logging every sweep at 2s intervals. Three orders of
magnitude, falling out of the design rather than needing a batching layer.

**Backstop flush:** every `history.flush_seconds` (default 300), currently-open
contacts are written in a single transaction with `closed = 0`. Losing a few
minutes of open contacts to a power cut is acceptable; losing hours is not.

#### The `closed` flag

A backstop flush writes `closed = 0`; contact closure updates the row to
`closed = 1`. **On startup, any surviving `closed = 0` rows are orphans from an
unclean shutdown** and are marked closed — they are as complete as they will
ever be. This turns a power cut from data loss into slightly-truncated records,
for free.

To update rather than duplicate a flushed row, `HistoryStore` keeps a private
`(hex, first_seen) → rowid` map. There is deliberately **no database id on the
`Contact` model** — that would leak persistence into the tracker and break the
separation.

#### Connections

* PRAGMAs on connect: `journal_mode=WAL`, `synchronous=NORMAL`,
  `busy_timeout=5000`. WAL is chosen primarily so API reads can proceed
  concurrently with hardware-thread writes, not for wear.
* Single writer, owned by the hardware thread, guarded by a lock.
* Readers get their own connection via `threading.local()`. One shared
  connection with `check_same_thread=False` would serialise API reads behind
  hardware writes.

#### Counters

`_push_to_display` reads `daily_seen` and `total_seen` on **every** hardware
cycle. These are cached in memory, refreshed at most every 60 seconds, and
invalidated on contact close — they must never become SQL queries on that path.

* `daily_seen` = distinct hexes whose visit started since local midnight.
* `total_seen` = **sum of daily uniques**, matching the previous in-memory
  behaviour so the number on the E-Ink screen does not visibly jump after this
  deploy. Note that this double-counts an aircraft seen on multiple days — a
  daily commuter flight counts once per day. Computed from the per-day distinct
  counts in `contacts`, plus `daily_stats.unique_aircraft` for days already
  rolled off by retention.
* `distinct_aircraft_ever` = distinct hexes across all retained contacts. This
  is the number most people *think* "total seen" means, so it gets its own name
  rather than quietly redefining the existing one. Exposed on
  `/api/history/stats` for the future History UI.

Because these now come from disk, **`total_seen` no longer resets to zero on
every service restart.** That was the live user-visible bug this phase fixes.

#### Logbook and Timeline queries

`GetDays`, `GetDayContacts` and `GetAircraftVisits` back
`/api/history/days`, `/api/history/days/{date}/contacts` and
`/api/history/aircraft/{hex}`. Days are local and a visit belongs to the day it
began. Each query also takes the tracker's open contacts, because a visit still
in range has no row until it closes or the backstop flush writes it. A visit
with a row is shown with the live values and the row's id. One without a row
gets a stable negative id (`data/visits.py live_contact_id`) until it is
written, so the dashboard picks visits by airframe and first-heard time rather
than by id. Days rolled up by retention come from `daily_stats`. `outage_from`
is always null for now, because nothing records when the service or receiver
was down.

**Visit kind** (`data/visits.py visit_kind`) is worked out per query, never
stored, so changing the home airport re-labels history at once. Against the
home airport's codes (its ICAO code, the code routes use for it, and, until
that is known, the ICAO code without its leading C or K):

| Kind | When |
|---|---|
| `local` | From home and back home, out and back to any one airport, or no route, no airline and never above 5,000 ft |
| `arrival` | To home |
| `departure` | From home |
| `overflight` | Anything else, including every visit when no home airport is set |

Stored rows get the same function as a SQLite function, registered for each
query, so the Logbook and the Overview's totals cannot disagree.

#### Overview and Aircraft reports

`data/history_reports.py` (`HistoryReports`) backs `/api/history/summary`,
`/series`, `/breakdown`, `/heatmap`, `/operators`, `/regulars` and `/rare`. Each
is a few SQL aggregates over `HistoryStore.Query()`'s `visits` view: the
stored contacts plus the ones in range now, which go into a TEMP table held in
memory on the request's own connection, so "today" agrees with the day strip.
A period is whole local days ending now (`7d` is today so far and the six days
before). The comparison figure is the same span just before (for today,
last week's same weekday up to the same time), or null when that span reaches
past `history.retention_days`. Regulars need two visits at least, and no more
than `per_operator` come from one operator.

On 90 days of sample traffic (about 15,000 contacts) the slowest report, the
90-day summary, takes about 75 ms on a desktop machine.

#### Sample traffic

`tools/seed_history.py` fills a database with realistic traffic for working on
the History and Aircraft pages without a receiver. The receiver sits beside
Ottawa, so set `radar.home_airport` to `CYOW` to see arrivals and departures.
It adds names for the airlines, airports and types it uses. Each day is
generated from its date, so reseeding gives the same traffic, and it refuses a
database that already holds contacts unless given `--force`:

```bash
cd monitor-service
python -m tools.seed_history --db ../data/history.db --days 90
```

#### Retention

Once per day, contacts older than `history.retention_days` (default 90) are
rolled into `daily_stats` and deleted. Never on the write path. `PRAGMA optimize`
runs after pruning; there is deliberately **no scheduled `VACUUM`** — it rewrites
the entire database, which is exactly the kind of bulk write we are avoiding.

### controller.py (The Orchestrator)

The entry point of the application. It utilizes Python's threading module to solve the blocking issue of hardware loops:

* **Main Thread:** Runs `_hardware_loop()`, polling readsb JSON data, advancing
  the contact tracker, and pushing updates to the active physical display.
* **Daemon Thread:** Runs the FastAPI web server (uvicorn) on port 8000,
  listening for React dashboard requests.

#### The display gate

The tracker can change its target on any sweep; the screens should not.
`DisplayGate` (`controller/display_gate.py`) sits between
`tracker.current_display_target` and the active driver, and both drivers — the
E-Ink and the split-flap — get the same snapshot from it, so they keep the same
pace:

* **A different aircraft, or a different identity** (callsign, type,
  registration, route) is shown only once `display.refresh_seconds` (default
  120) has passed since the last change. Going to the idle screen, and back,
  waits the same interval; the first frame after start-up does not wait.
* **Details filling in** — the same aircraft, where every change is a `???`
  becoming a value (the route arriving from FlightAware, the type from the
  database) — go out at once, and do not restart the interval.
* **Altitude, heading and speed** for the aircraft already shown are refreshed
  at most every `display.telemetry_refresh_seconds` (default 300; 0 never
  redraws for telemetry alone).

Between those, the gate hands back the same snapshot, and each driver redraws
only when what it would show has changed. All three settings are read every
cycle, so a change from the dashboard applies without a restart.

#### Telemetry is normalised in the model, not the parsers

`Aircraft` declares `altitude`, `speed` and `heading` as `int`, and the feeds do
not agree. readsb sends `"gs": 208.9` and `"track": 164.17`, AeroAPI does the
same for groundspeed and heading, `alt_baro` is the literal string `"ground"`
for an aircraft on the deck, and any field the aircraft has not transmitted
arrives as `None`. Pydantic will not narrow a fractional float to `int`, so
each of these raises a validation error.

That mattered more than it sounds. The error surfaced inside `_hardware_loop()`,
which logs it and skips the cycle — so the display froze for exactly as long as
an aircraft was within range, and worked perfectly whenever the sky was empty.

`mode="before"` field validators on `Aircraft` round whatever arrives and fall
back to `0` for anything unreadable, so a bad field costs one value rather than
the whole sweep. `heading` additionally wraps modulo 360, because `359.7`
rounds to `360` — the same direction as `0`, but a character wider in a
three-column cell. `StateInformation.range` gets the same treatment: it comes
straight from `radar.max_range_nm`, and `/api/config` validates that a key
exists but not what type its value is.

This lives in the model rather than in `_read_aircraft` and `_read_aircraft_dev`
deliberately. It is the one point every `Aircraft` passes through — live readsb,
dev-mode FlightAware, and contacts rehydrated from the history database — so a
third feed cannot reintroduce the bug. `int` is kept as the contract rather
than widening the fields to `float`: the E-Ink panel renders them straight into
fixed-width columns with `f"{heading}"`, `Contact`'s envelope fields are ints,
and `history.py` stores `max_speed` as `INTEGER`.

#### Clean shutdown

`Shutdown()` is **idempotent and safe from any thread**. It sets the stop flag,
wakes the hardware loop out of its sleep, and — if called from another thread —
waits for the drain to finish.

The actual flush always happens on the hardware thread, in `_finalize()`: SQLite
connections are thread-affine, and a signal handler finalising inline could
re-enter the writer mid-statement. `_finalize()` closes all open contacts through
the tracker (emitting `ContactClosed` so `HistoryStore` persists them), then
closes the database.

Every shutdown route is wired in:

* `SIGTERM` and `SIGINT` handlers. `systemctl restart` sends SIGTERM, so this
  covers both the systemd path *and* the dashboard's Restart Services button.
* FastAPI's shutdown event, as a secondary hook.
* `POST /api/shutdown`, which blocks until the flush has actually happened.

The systemd unit sets `TimeoutStopSec=30`, comfortably above the 10s shutdown
timeout plus one hardware cycle. Dropping it below ~15s risks a SIGKILL
mid-flush, which shows up as `closed = 0` orphans on the next start.

### api.py and routes/ (The Web Interface)

`api.py` assembles the FastAPI app (CORS, the shutdown hook) and mounts one
router per area of the dashboard from `controller/routes/`:

| Router | Paths |
| --- | --- |
| `live.py` | `/api/flights`, `/api/state`, `/api/mode` |
| `config.py` | `/api/config` |
| `history.py` | `/api/history/*` |
| `reference.py` | `/api/reference`, `/api/airlines/{icao}/logo` |
| `maps.py` | `/api/map/tiles/{z}/{x}/{y}.png` |
| `network.py` | `/api/wifi`, `/api/network/link`, `/api/network/scan` |
| `splitflap.py` | `/api/splitflap/*` |
| `system.py` | `/api/system/info`, `/api/git-pull`, `/api/update-db`, `/api/restart-service`, `/api/shutdown` |
| `logs.py` | `/api/logs`, `/api/logs/file` |

Each router is tagged with its area, so FastAPI's `/docs` page groups the
endpoints the same way. Request and response models live in
`controller/schemas/`, one module per area. Each mirrors a section of the
dashboard's `src/api/types.ts`, so change the two together.

Endpoints marked `TODO: implement` are part of the contract but not built
yet. One that returns data answers an empty value of its model (`[]`, zero
counts, null fields), so the dashboard shows its empty state. An action, file
or image answers `501` through `routes/deps.not_implemented()`, with a
sentence the dashboard's error dialog shows. `tests/test_api_contract.py`
holds each of them to that until it is built. Routes reach the running Controller through the
`ControllerDep` dependency (`routes/deps.py`), which reads what
`Controller.Run()` attached with `api.AttachController()`. A test can therefore
serve the app with a stand-in controller and nothing else
(`tests/test_api_routes.py`, which also pins the route table).

Some examples of the API are as follows:
* GET /api/flights: Returns active overhead flights.
* GET /api/state: Returns the composed system state snapshot.
* POST /api/mode: Toggles between 'E-Ink' and 'Split-Flap'.
* POST /api/git-pull: Executes an OS-level subprocess call to update the repo.
* POST /api/update-db: Uses FastAPI's BackgroundTasks to download the 50MB aircraft database without blocking the UI.
* GET /api/history/contacts: Recent completed contacts, most recent first.
* GET /api/history/stats: Aggregate history stats for a range.

`/api/flights` and `/api/state` are unchanged on the wire. The dashboard needs
no frontend changes for this phase.

#### History endpoints

**`GET /api/history/contacts?before=<last_seen>&before_id=<id>&limit=50`** —
most recent first, **keyset-paginated, not `OFFSET`-paginated**. Rows are
inserted underneath the cursor as aircraft come and go, and offset pagination
silently skips and repeats rows under exactly those conditions. Page forward
using the `next_before` / `next_before_id` values from the previous response.

**`GET /api/history/stats?range=today|week|all`** — contact count, distinct
aircraft, closest approach and which aircraft made it, and busiest hour. All
computed **in SQL**: never make a client page through thousands of contacts to
work out "closest approach today".

### paths.py (Where the shared files live)

`data/` at the top of the repo is shared by the service and the dashboard.
`utils/paths.py` resolves it once, from its own location, and every module
takes its paths from there: fonts, logos, weather icons, aircraft colours, the
aircraft database and `history.db`. Before this, the database path was built
relative to the service's folder, so the service looked for
`monitor-service/data/aircraft_database.csv`, found nothing, and every aircraft
came out `???`.

### aircraft_database.py (Local Caching)

Looks up an ICAO hex in the OpenSky Network aircraft database
(`data/aircraft_database.csv`) for its type and registration, so neither costs a
FlightAware call.

* **Loaded in the background.** Half a million rows take a while on a Pi
  Zero 2 W; lookups come back unknown until the load finishes rather than
  holding up the first sweep.
* **Compact in memory.** Rows with neither a registration nor a type are
  skipped, and each entry is an integer key and one `"REG\tTYPE"` string —
  about 60 MB rather than the ~170 MB a dict per row costs, on a board with
  512 MB.
* **Either quoting style.** Older exports quote with `"`, newer ones with `'`;
  the quote character is sniffed from the header.
* **Updates go to a separate file.** `POST /api/update-db` downloads from
  `aircraft_database.url` to a temporary file next to the database, checks it
  parses into at least 10,000 aircraft, and only then moves it into place as
  `data/aircraft_database.downloaded.csv` (gitignored) and reloads. A failed or
  truncated download leaves the current database in use. When the downloaded
  file exists it is preferred over the bundled one, so a `git pull` never
  conflicts with an update; delete it to go back to the bundled copy.

### flightaware.py (External Routing)

Wraps the FlightAware AeroAPI `GET /flights/{ident}` for the route, which raw
ADS-B does not carry.

* `LookupRoute(ident, identType)` asks by flight number, or with
  `ident_type=registration` by tail number (dashes removed: `C-FRSA` is asked as
  `CFRSA`). It returns `FOUND` with a `Route`, `NOT_FOUND`, or `ERROR`, so the
  caller can tell "FlightAware has nothing" from "FlightAware did not answer".
  429, 5xx, timeouts and unreadable JSON are errors; other 4xx and a list with
  no usable flight are not-found.
* **Picking the flight.** The response lists several days of flights under the
  same ident. The one airborne now (departed, not landed, latest departure
  first) wins; otherwise the scheduled departure nearest now, within 12 hours.
  Cancelled flights are skipped. Taking the first entry, as before, could show
  tomorrow's flight.
* **Airport codes** are the IATA code, or the ICAO code when an airport has no
  IATA code (small fields such as CNU8), so they no longer come out `???`. The
  airport's city and name come back with them for the E-Ink ticket.
* Every request has a 10 second timeout, so a stalled connection cannot hold
  the hardware loop.

Includes a time-to-live memory cache per ident, `flightaware.cache_ttl` (default
3600 seconds).

Every route answer also carries both airports in full (`Route.origin_airport`,
`Route.destination_airport`: code, ICAO, IATA, name, city), which is how the
reference store learns airports. Three more lookups serve it, each sorted into
`FOUND` / `NOT_FOUND` / `ERROR` the same way: `LookupAirport(icao)`
(`/airports/{id}`), `LookupOperator(code)` (`/operators/{id}`) and
`LookupAircraftType(code)` (`/aircraft/types/{type}`).

### reference.py (Names behind the codes)

`data/reference.py` keeps the names behind airport, airline and aircraft type
codes in three tables in `history.db` (`airports`, `airlines`,
`aircraft_types`), loaded into memory at start so `GET /api/reference` never
waits on SQL. Everything comes from FlightAware:

* **Airports** arrive free with every route lookup: `RouteEnricher` hands both
  ends of each answer to the store. They are keyed by the code contacts carry
  (IATA, or ICAO where there is none), with the ICAO code beside it.
* **Airlines and aircraft types** are asked for by `controller/reference.py`'s
  `ReferenceResolver`, once per code over the life of the appliance. It
  subscribes to the tracker like `RouteEnricher`, but only queues codes on the
  hardware thread; its own thread asks, one request every 10 seconds at most,
  retrying unanswered codes with a backoff of up to an hour. A code
  FlightAware does not know is recorded too, and asked again after 30 days.
* **The home airport** (`radar.home_airport`) is resolved by ICAO code when
  the service starts and when it is saved, and on demand by
  `GET /api/reference/airports/{icao}` for the dashboard's Backend page.

`Note*()` may be called from any thread and only touches memory. The hardware
loop calls `ReferenceStore.Tick()` every cycle, which writes whatever changed in
one transaction. Once the airports and airlines nearby are all known, that
writes nothing.

Airline logos are served from `data/logos/{ICAO}.png` by
`GET /api/airlines/{icao}/logo`, and the reference data gives each airline a
`logo_url` only when its file exists.

### System and logs

* `GET /api/system/info` reports the running code's commit and branch
  (`utils/version.py`, read from the checkout when the service starts, so a
  pull shows only after the restart that applies it), when the service
  started, the aircraft database in use (rows held and when its file was
  written), and the live log and `history.db` (plus its WAL) sizes.
* `GET /api/update-db` follows the download `POST /api/update-db` started:
  `updating`, `progress` (0 to 1, when the server sends a length), when it
  started and finished, and why the last one failed.
* `GET /api/logs/file` streams the whole live log as one text file: the
  rotated backups oldest first, then the file being written.

### network.py (The Pi's connection)

`GET /api/network/link` and `GET /api/network/scan` read the tools the image
already has. `ip -4 route get 1.1.1.1` gives the interface traffic leaves by
and its address. When that interface is Wi-Fi, `wpa_cli status` and
`signal_poll` give the network and its signal. `wpa_cli scan_results` lists
what the last scan heard, one entry per network name, strongest first, with
hidden networks left out. A new scan is asked for at most once a minute.
`wpa_cli` prints non-ASCII names as `\xNN` escapes, which are decoded. A tool
that is missing or fails leaves its fields null rather than failing the
request, so a dev machine gets the hostname and little else.

### map_tiles.py (The map under the radar)

`GET /api/map/tiles/{z}/{x}/{y}.png` serves the dashboard's map from
`data/map-tiles/`. A tile not there yet is fetched from `map.tile_url`
(OpenStreetMap by default) with a User-Agent that names the app, as the tile
usage policy asks, then kept. A kept tile is used as it is for 30 days and then
fetched again. If that refresh fails (the Pi is offline, the server is
struggling, a captive portal answers with HTML), the old tile is served
instead. A tile off the map is a 404 without asking. No tile at all is a 502,
and the dashboard leaves that square blank. A receiver's map is a few dozen
tiles, but the cache is capped at 4,000 all the same: past that, the oldest
tenth is dropped. Writes go through a temporary file and a rename, so a power
cut cannot leave half a tile.

### logs.py (Two handlers, split by level and destination)

The database write policy is carefully frugal, so the logger has to be too — the
old configuration (50MB × 2 backups, with a per-cycle INFO line in dev mode and
an INFO line on every FlightAware cache hit) produced a write stream that
dwarfed the contact inserts.

1. **Live handler → tmpfs** (`/var/log/airspace-monitor/system.log`). Level INFO
   by default. This is what `/api/logs` tails to feed the dashboard Logs view.
   Being in RAM, writes are free.
2. **Persistent handler → SD** (`system.error.log` next to the service). Level
   **WARNING and above only**. This survives reboots and is what we actually
   need for diagnosing failures.

This delivers the "flush periodically" intent more cleanly than copying files on
a timer: the entries worth keeping are written immediately and are low-volume,
and the high-volume chatter never touches the card at all.

**Sizing is for RAM, not disk.** A Pi Zero 2 W has 512MB. The live handler is
5MB × 2 backups and the persistent one 2MB × 2 — the old 50MB × 2 on tmpfs would
have eaten nearly a third of available memory, and `/api/logs` only reads the
last 200 lines anyway. `os/setup.sh` mounts a dedicated 32MB tmpfs for the live
log rather than relying on DietPi's shared 20MB RAMlog.

The on-disk format is unchanged and must stay that way — `/api/logs` parses it
by splitting on spaces and the dashboard expects `timestamp`, `level`, `source`,
`message`.

Under systemd, stdout goes to the journal, which is another write stream on the
same card, so the console handler drops to WARNING when no TTY is attached.

`log_level` (default `INFO`) is configurable and applies to the live handler
only. The persistent handler stays pinned at WARNING regardless — that split is
the design, not a default.

### Hardware Drivers

1. eink_display.py: Handles SPI communication and Pillow (PIL) image generation for the E-Ink dashboard.

   Everything above `_writeToScreen` draws in reading order, so no layout code
   carries the case's orientation. `_orient_for_panel` is the single place that
   knows the panel is mounted upside down in it, and `eink.rotate_180` is what
   turns that off for a panel mounted the other way up. It is a `ROTATE_180`
   transpose rather than a resample, so the image is permuted, not softened,
   which matters on a seven-colour panel that cannot dither cleanly.

   The rotation applies to the hardware write path only. `DevDisplay` overrides
   `_writeToScreen` to draw into a Tk window, which is not in the case, so the
   desktop preview stays upright.

   **The panel must be woken before every write.** Waveshare's `sleep()` is not
   just a power state: it ends in `epdconfig.module_exit()`, which calls
   `SPI.close()` and drops the panel's power pin. Writing after that goes to a
   closed file descriptor and raises `[Errno 9] Bad file descriptor`, so
   `_writeToScreen` calls `init()` first — re-opening SPI and re-running the
   power-on sequence, which is what Waveshare's own examples do before each
   refresh — and sleeps the panel again in a `finally`, failed write included,
   so the next cycle starts from the state `init()` expects instead of leaking
   a descriptor per attempt. The constructor ends with a `sleep()` for the same
   reason: wake and sleep are always a pair. Left unpaired, the first update
   after start-up worked and every one after it failed.

   `_writeToScreen` returns whether the panel took the image, and
   `write_no_flight` / `write_flight_data` record what they drew only on
   a `True`. That is load bearing: `_should_update_screen` refuses a repeat of
   the same state, so recording a failed write would suppress every retry until
   the aircraft changed, turning one bad write into a frozen panel. Panel
   errors are logged against the `EInk` logger rather than left to propagate,
   since the hardware loop reports anything that reaches it as a bare
   `Hardware loop error` and a display fault should not look like a fault in
   the radar sweep.

   The driver has no timer of its own any more: it redraws whenever what it
   would show changes, and the display gate decides how often that can be. A
   full seven-colour refresh takes most of half a minute and the panel has a
   finite number of them in it, which is why the gate's interval defaults to
   two minutes.

   **The route block.** Under each airport code sit the city, in capitals, and
   the airport name beneath it, in a column of their own either side of the
   arrow. Each line is one line only: the city drops a size or two to fit
   (`FORT LAUDERDALE`), and the airport name is cut with `...` rather than
   wrapped (`OTTAWA MACDONALD-CARTI...`). Both are black: on the seven-colour
   panel, small coloured text cannot be dithered and loses its contrast.
   Unknown values are left blank rather than drawn as `???`.

2. splitflap_display.py: `SplitFlapDisplay`, the `Display` implementation for the mechanical
split-flap. It holds a `SplitFlapDriver` and decides what to put on it, leaving altitude and
speed off, because they change every sweep and here every change is a row of flaps turning
over. It also owns the calibration state (see below).

   A flight has three things to say: its **flight number** (logo flap and
   number), its **route** (`YOW-LHR`), and the **aircraft** (type and
   registration). How they share the display depends on its rows:

   * As many rows as pieces, or more: everything at once, and nothing moves
     until the gate hands over a different flight.
   * One row: the row pages through flight number, route and aircraft.
   * Two rows: the flight number stays on the top row and the second pages
     through route and aircraft.

   A page is up for `splitflap.page_seconds` (default 20; 0 stays on the first
   page). Paging is separate from changing the flight: the flight shown changes
   only when the display gate allows it, and a new flight starts again from its
   first page. Within each page the longest wording that fits the row is used,
   falling back to shorter ones (`B789 CFVLQ`, then `B789`).

   **The live side.** `/api/splitflap/*` (routes/splitflap.py) is what the
   Settings page reads and runs, through `controller.SplitFlap()`, which is
   None in development mode (DevDisplay stands in there and the routes say so):

   | Endpoint | What it does |
   |---|---|
   | `GET /api/splitflap/state` | Connected or not, the port in use, the firmware build, when the flaps were last written, the flaps the modules *report* row by row (null while disconnected), whether a calibration is running, and how the last one ended |
   | `GET /api/splitflap/ports` | The serial ports pyserial can see, for the port picker |
   | `GET /api/splitflap/modules` | Per module, in flap order: `homed`, `rehomed` (re-homed automatically at least once), `homing`, `gave_up`, `fault` or `unknown`, with the count and time of its automatic re-homes since the start |
   | `POST /api/splitflap/test` | `rehome` every module, `cycle` every flap (one forced full turn, ending where it started), or show `text` from the leftmost flap of the top row; answers the tokens no flap carried. The result is held from the hardware loop for 30 s (text 60 s), then the loop writes the display again. 409 while calibrating |
   | `POST /api/splitflap/charsets`, `DELETE /api/splitflap/charsets/{name}` | Add a set (a new key, so not something `POST /api/config` will write) or remove one no flap uses. `default` cannot be removed; a name starting with `_` is refused, since the service reads those as commented out |
   | `POST /api/splitflap/calibrate` | The calibration below, on demand and on a thread of its own: answers 202 straight away, and `state` follows it |

   Saving any key the driver is built from (`enabled`, `port`, `rows`,
   `channels`, `charsets`, `auto_rehome`) through `POST /api/config` calls
   `SplitFlapDisplay.Reconfigure()`, which closes the serial port and builds
   the driver again from the config, so flap settings apply without a
   restart. One calibration runs at a time; a rebuild abandons one under way.

   **Quiet hours** (`display/quiet_hours.py`) hold the flaps still for a
   nightly window, read from `splitflap.quiet_hours` every cycle. Times are
   the Pi's local time, a window may run past midnight, and it belongs to the
   night it opens on: 22:00 to 07:00 on Fridays covers Friday 23:00 and
   Saturday 06:00 but not Saturday 23:00. With `blank` set the flaps turn to
   blank once as the window opens; without it, the last aircraft stays up.
   Tracking, history and the dashboard carry on, and a test run from the
   dashboard still runs (and is blanked again after its hold). A start equal
   to the end, or a value that does not parse, means no window: the flaps
   moving at night is the lesser failure.

The display itself is the `splitflap/` package, which knows nothing about aircraft:

| Module | What is in it |
|---|---|
| `splitflap/config.py` | `SplitFlapConfig`, `SplitFlapPosition`, `SplitFlapCharset`: the display as config.json describes it, and the flap tokens (`{ACA}857`) that name what is on a spool. Both the service and the calibration tool build theirs with `SplitFlapConfig.from_service_section()` |
| `splitflap/protocol.py` | The wire format Scott Bezek's Chainlink firmware speaks: COBS framing, a CRC32 trailer and the protobuf messages in `proto/splitflap.proto`, hand-rolled so the service needs no protobuf runtime. Frames in and out as bytes, and everything the firmware tells us: its enums, its messages, and the `SplitFlapStatus` / `SplitFlapModuleStatus` snapshots built out of them, with the questions worth asking of one (`idle`, `text`, `faults`, `healthy`). It knows nothing about serial ports |
| `splitflap/driver.py` | `SplitFlapDriver`: the connection. Thread-safe, queues writes and retries them until acknowledged, tracks every module's state, re-homes modules that fall into `SENSOR_ERROR` (rate limited, then gives up), and reconnects when the USB port drops |
| `splitflap/calibrate.py` | The command line tool for building and checking a display (see below) |

## Configuration

`config.json` is nested, and every key is addressed with dots:
`ConfigManager.Get("radar.home_lat")` reads one value, `Get("radar")` returns
the whole object, and `Set("radar.home_lat", 43.65)` writes one value without
disturbing its siblings. `POST /api/config` accepts either shape —
`{"radar": {"home_lat": 43.65}}` or `{"radar.home_lat": 43.65}` — applies only
the keys sent, and ignores (and reports) keys the config does not define.
Loading merges the file over the defaults object by object, so keys added to
`utils/config.py` later are always present. The exception is an object whose
entries the user names (`WHOLE_OBJECTS`: so far only `splitflap.charsets`):
once the file has one it is taken whole, so deleting an entry sticks.

That merge is what lets `os/setup.sh` seed a config at install time: it writes a
`config.json` holding nothing but `radar.home_lat`, `radar.home_lon` and
`radar.home_airport`, taken from `airspace-monitor.conf` on the boot partition,
and every other key still comes from the defaults. It only writes when there is no `config.json` already,
so re-running the installer never overwrites a configured appliance.

| Key | Default | Meaning |
|---|---|---|
| `radar.home_lat` / `radar.home_lon` | `0.0` | Where the receiver is. Every distance and bearing is computed from here, and the tracker shows whichever aircraft is closest, so an error here shows the wrong aircraft rather than merely misplacing it on the radar. `scripts/flash.sh` collects this and `os/setup.sh` seeds it on first boot; the defaults put the receiver in the Atlantic |
| `radar.max_range_nm` | 50 | Aircraft further away than this are dropped on read |
| `radar.home_airport` | `""` | The airport beside the receiver, by ICAO code (`CYOW`). History tells arrivals and departures from overflights by it. `POST /api/config` stores it in capitals and refuses anything that is not four letters or digits with a 422; `scripts/flash.sh` asks for it, optionally |
| `eink.rotate_180` | `true` | Turns the finished image 180 degrees on its way to the panel. On by default: the case in this repo holds the panel upside down. Set `false` for a panel mounted the other way up, or a bare one on the bench |
| `display.refresh_seconds` | 120 | Shortest time between showing one flight and the next, on both displays |
| `display.hold_seconds` | 60 | How long the displayed aircraft stays the target after the receiver stops hearing it |
| `display.telemetry_refresh_seconds` | 300 | How often altitude, heading and speed are redrawn for the aircraft already shown; 0 never redraws for them alone |
| `flightaware.url` / `flightaware.api_key` | `""` | AeroAPI base URL and key. Without a key no lookup is made and routes stay blank |
| `flightaware.cache_ttl` | 3600 | Seconds a route answer is reused |
| `map.tile_url` | OpenStreetMap | Where the dashboard's map tiles are fetched from, once each; `{z}`, `{x}` and `{y}` are filled in |
| `aircraft_database.url` | OpenSky CSV | Where `POST /api/update-db` downloads the aircraft database from |
| `history.contact_gap_seconds` | 300 | How long a hex may go unheard before the visit is closed |
| `history.flush_seconds` | 300 | Backstop flush interval for open contacts |
| `history.retention_days` | 90 | Contacts older than this are rolled into `daily_stats` and deleted |
| `log_level` | `"INFO"` | Level for the live log; the persistent log stays at WARNING |
| `splitflap.enabled` | `false` | Whether the service talks to the split-flap display at all |
| `splitflap.port` | `""` | Serial port of the Chainlink controller; empty auto-detects it |
| `splitflap.rows` | `[]` | How the channels are grouped into rows of flaps, e.g. `[14, 14, 14]`; empty is one row |
| `splitflap.channels` | `[]` | One `{channel, charset}` per flap, left to right then top to bottom |
| `splitflap.charsets` | two | The flaps on each kind of spool, in the order they fall. Multi-character names are logo flaps (`{ACA}`). Taken whole from the file rather than merged with the defaults, so a removed set stays removed |
| `splitflap.page_seconds` | 20 | How long each page of a flight is up, when the rows cannot show it all at once |
| `splitflap.charsets.<name>.fallback` | none | The flap shown when text asks the set for one it does not carry. Without it the service uses the blank flap if the set has one, and otherwise leaves the module where it is. Saving `""` removes it; `POST /api/config` refuses a fallback that is not one of the set's flaps, including flaps saved without the set's current fallback (422) |
| `splitflap.auto_rehome` | on | Re-home modules that fall into `SENSOR_ERROR`, rate limited |
| `splitflap.quiet_hours` | off, 22:00–07:00 every night, blank | `enabled`, `start` and `end` (`"HH:MM"`, local), `days` (the nights it opens on: `mon` … `sun`) and `blank`. `POST /api/config` refuses a time that is not `HH:MM`, an unknown or empty list of days and a switch that is not true or false (422) |
| `splitflap.calibration.calibrated` | `false` | Set once home offsets have been saved to the display's flash |

The Settings UI exposes the FlightAware, radar (home airport included),
history and display timing keys (the split-flap page time among them), and
Settings > Split-Flap the rest of the `splitflap` section; the rest are edited
in the file. `log_level`, `history.contact_gap_seconds`,
`history.flush_seconds` and `history.retention_days` are applied to the live
objects on save, the `display.*` timings, `splitflap.page_seconds` and
`splitflap.quiet_hours` are read every cycle, and the rest of the `splitflap`
section rebuilds the driver on save, so none of these needs a restart.

### Split-flap calibration

Home offsets live in the ESP32's flash, not in our config — what the config
remembers is whether they have ever been saved. On the first start where
`splitflap.calibration.calibrated` is false, the service homes every module,
checks none of them are faulted, asks the firmware to save the offsets, and
records that it did. A failed attempt leaves the flag alone, so the next start
tries again. Clearing the flag forces a fresh pass, and Settings > Split-Flap
can run one straight away (`POST /api/splitflap/calibrate`), reporting how it
ended without a trip to the log.

That automatic pass only persists the offsets the modules homed to. The
per-flap procedure that measures them (nudge a tenth of a flap at a time, name
the flap that is showing) needs someone watching the display, so it lives in
`monitor-service/splitflap/calibrate.py`, with a wrapper that stops the service
first — only one program can hold the serial port — and starts it again
afterwards:

```bash
./scripts/calibrate-splitflap.sh
```

The tool is also what to reach for when a display is being built or has gone
wrong. Every command takes `--config_dir` (default `.`) and an optional
`--port`, and anything after the script name is passed straight through:

| Command | What it is for |
|---|---|
| `calibrate [POS ...]` | Measure home offsets, then save them to the ESP32's flash (the default) |
| `status [--watch]` | Module states, home-sensor counters, loopback health, firmware build |
| `cycle [--delay N]` | Step every module through every flap: checks the charset matches the spool |
| `show "{ACA}857"` | Write text and report what wasn't on the flaps |
| `rehome [POS ...]` | Clear error counters and look for home again |
| `reset` | Hard-reset the ESP32 through the USB bridge |
| `ports` | List serial ports, marking the ones that look like an ESP32 |
| `forget` | Drop the saved calibration state, so the service calibrates on its next start |

A finished `calibrate` records `splitflap.calibration` in config.json itself,
so the service leaves the offsets alone from then on.

## Tests

```bash
pip install -r monitor-service/dev.requirements.txt
cd monitor-service && python -m pytest tests/ -q
```

`tests/test_tracker.py` covers the tracker with synthetic `Aircraft` lists and a
supplied clock. There is nothing to mock — **if a test in that file ever needs a
mock, the separation between tracker, state and history has gone wrong.**
`tests/test_history.py` exercises the store against a real SQLite file in a
`tmp_path`. `tests/test_aircraft_coercion.py` feeds readsb-shaped payloads --
fractional speeds and tracks, `"ground"`, absent fields -- through the real
`_read_aircraft`, built on a bare `Controller.__new__` so the parser can be
exercised without starting displays or the FlightAware client.
`tests/test_eink_display.py` drives the panel through a fake, so the rotation
and image handling are checked without hardware.

`tests/test_display_gate.py` runs the gate on a supplied clock: the interval,
fill-ins, telemetry refresh and idle. `tests/test_route_enrichment.py` drives a
real tracker against a fake FlightAware client, so the order of idents, the
backoff after errors and the reset between visits are checked without the
network. `tests/test_flightaware.py` covers flight selection, the ICAO fallback
and how HTTP outcomes map to `FOUND` / `NOT_FOUND` / `ERROR`.
`tests/test_network.py` drives the link and scan from recorded `ip` and
`wpa_cli` output. `tests/test_system_info.py` covers the code version from a real git
checkout, the log download and the system info sizes; download progress is in
`tests/test_aircraft_database.py`. `tests/test_map_tiles.py` covers the tile
cache: fetched once, refreshed
when old, served stale when offline, nothing kept from a non-PNG answer, and
the cap. `tests/test_history_reports.py` checks each aggregate exactly on a handful of
visits, then checks on 90 seeded days that every page agrees on the count.
`tests/test_history_days.py` covers visit kinds, home airport codes, the day
strip (empty days, rolled-up days, open visits counted once) and the day and
airframe queries with visits still in range. `tests/test_reference.py` covers
the reference lookups, the store's
write-only-what-changed policy and restart, the resolver's queue and backoff,
operators from callsigns, setting aside an old database, and the reference
endpoints. `tests/test_splitflap_live.py` feeds the driver state reports to
pin its re-home history, and runs the display's live side, the tests,
one-at-a-time calibration, the driver rebuild and the character set endpoints
against a stand-in driver. `tests/test_splitflap_quiet.py` covers the quiet
hours window (past midnight, by night, empty and broken windows), the display
blanking once and holding, and what `POST /api/config` accepts for quiet hours
and fallback flaps.
`tests/test_aircraft_database.py` loads the real bundled CSV, so a path or
format mistake fails a test rather than turning every aircraft into `???`.