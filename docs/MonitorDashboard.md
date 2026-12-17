# Monitor Dashboard (Frontend)

## Overview

The monitor-dashboard is the web-based Command Center for the Airspace Monitor project. It provides a visual interface to track overhead flights, look back over what the receiver has heard, configure backend settings, view live system logs, toggle hardware display modes, and perform system administration tasks directly on the Raspberry Pi without needing SSH access.

## Tech Stack

* **Framework:** React 19 with TypeScript
* **Build Tool:** Vite
* **Styling:** Tailwind CSS v4 on top of the Airspace Monitor design system (tokens and `am-*` component classes in `src/styles/`)
* **Type:** Barlow and IBM Plex Mono, self-hosted through `@fontsource` so the Pi needs no internet to draw them
* **Icons:** Lucide React
* **Map:** OpenStreetMap raster tiles under the radar, laid out by `lib/mapTiles.ts` (no map library)

## Architecture

The dashboard is decoupled from the hardware controller. During development, it runs as a standalone Vite application (port 5173). In production, it is built into static files (`dist/`) that are served directly by the Python backend.

### Routing

Routes live in the URL hash (`#/history/logbook`), so a reload or a shared link lands on the same page. `lib/navigation.ts` is the single list of views, their sections and which of them fill the window; `lib/useRoute.ts` keeps the hash and the view in step.

| Section | Pages |
| --- | --- |
| Dashboard | Live (`#/dashboard`), Aircraft (`#/dashboard/aircraft`) |
| History | Overview (`#/history`), Logbook (`#/history/logbook`), Timeline (`#/history/timeline`) |
| Live Logs | `#/logs` |
| Settings | Overview (`#/settings`), Backend, Split-Flap, Network, System |

### Source Layout

```
src/
  api/          Typed calls to the service. service.ts = endpoints that exist; history.ts and
                reference.ts = endpoints that do not yet, answered by src/mocks/
  mocks/        Dummy handlers: seeded sample history, reference lookups, simulated latency
  components/
    ui/         Design-system primitives (Button, Panel, Tag, Switch, dialogs, ...)
    shell/      Sidebar, wordmark, theme switch, app frame
    radar/      Radar scope and map underlay
    flight/     Flight ticket and airline mark
    history/    Charts, KPI tiles, day strip, rank lists
    settings/   ConfigGate (loading/failed states around the config-backed pages)
  views/        One folder per section; each page is a component
  lib/          Hooks and pure helpers (formatting, polling, preferences, routing)
  styles/       tokens.css (theme variables), components.css (am-*), and one sheet per area
vite/           Dev-server middleware (the dummy airline-logo handler)
```

### Theming and Preferences

Dark and light themes are the design system's token sets, switched by `data-theme` on `<html>`. A script in `index.html` applies the saved theme before first paint. The theme, the collapsed sidebar and the map's overlay, motion and style are kept in `localStorage` under the `airspace.` prefix (`lib/preferences.ts`).

## Key Components

1. **Navigation Rail:** Dashboard, History, Live Logs and Settings, with each section's pages beneath it. It shows the service and receiver state, collapses to an icon rail (sections open as fly-outs), and carries the theme switch.

2. **Live Dashboard:** A full-bleed radar scope over an OpenStreetMap underlay scaled to the receiver's range. A floating dock holds the map settings (radar overlay, sweep motion, map style: Muted, Colour or Off). Selecting a target from the scope or the list opens its flight ticket along the bottom.

3. **Active Targets:** The live list of aircraft in range (callsign, type, range, altitude, speed). It can be tucked away to give the map the whole window, and keeps the selected aircraft in view.

4. **Dashboard → Aircraft:** Who flies over us: a card per airline and operator (visits, fleet mix, most-seen airframe) for 7, 30 or 90 days, the regular airframes with their usual routes, and the rare aircraft types.

5. **History → Overview:** Headline figures with sparklines, contacts by hour or day (outages hatched), a weekday-by-hour heat map, and the top airlines, aircraft types, closeness bands and routes, for Today, 7, 30 or 90 days.

6. **History → Logbook:** Every visit on a chosen day, picked from a two-week day strip. Searchable, sortable and filterable by kind (arrival, departure, overflight, local), with the day exportable as CSV.

7. **History → Timeline:** The same day drawn as lanes against time, in 1, 2 or 4 hour windows, with a ticket for the chosen visit and that aircraft's other visits.

8. **Live Logs Viewer:** A system console of `readsb`, API and system events, with search, level filters (with counts), a source filter, a time window and sortable columns.

9. **Settings → Overview:** A "Needs Attention" list worked out from the live state, and a card per settings page.

10. **Settings → Backend:** Receiver position and range, the FlightAware and OpenWeatherMap credentials and cache lifetimes, the three `history.*` values and the live log level. Fields are validated before they can be saved, the header counts unsaved changes, and only the dotted keys that changed are sent to `POST /api/config`. Shortening history retention confirms first, since it deletes rows on the service's next sweep.

11. **Settings → Split-Flap:** Rows and flaps with a character set and Chainlink channel per flap, the character sets themselves (editable, with a token-aware bulk field where `{ACA}` is one flap), auto re-home limits, and calibration. Duplicate or out-of-range channels are refused here rather than written, because a wrong channel fails silently on the hardware.

12. **Settings → Network:** The saved `wpa_supplicant` networks, with add and remove wired to `/api/wifi`. Removal confirms, because the request that removes a network may be travelling over it.

13. **Settings → System:** Service state, hardware output (Split-Flap or E-Ink), the software and data actions, and the power actions.

14. **Feedback:** Successes are toasts. Failed actions open a modal carrying the service's own output (`ErrorDialogProvider`), since a toast that expires is the wrong way to report a save that did not happen. Polling failures stay in the console; the rail's status rows are the signal for a service that has gone quiet. A render crash shows a recovery screen rather than a blank page (`ErrorBoundary`).

## System Administration

Available on the Settings → System page, allowing for rapid system management:
1. **Update Codebase:** Triggers a `git pull` via the Python backend to fetch the latest code.
2. **Update Aircraft DB:** Initiates a background download of the latest OpenSky CSV database.
3. **Restart Services:** Restarts the underlying Python service without requiring a full OS reboot. Confirms first.
4. **Shut Down:** Stops the service cleanly via `POST /api/shutdown`, which flushes open contacts and closes the history database. Confirms first, and says that only a power cycle brings it back.

## Sample Data and Missing Endpoints

Every call to an endpoint the service does not serve yet is marked in the code with `TODO: API call to fetch <description> required` (search for `TODO: API call`), with the endpoint we propose beside it.

* **History and Aircraft pages** read from `src/api/history.ts`, which answers from a seeded generator in `src/mocks/` (stable per calendar date, with a simulated outage). While `HISTORY_IS_SAMPLE` is true these pages show a **Sample Data** tag. To wire one up, replace the function body with a `getJson()` call from `lib/api.ts`; the wire types in `src/api/types.ts` are the contract.
* **Reference lookups** (airline, airport and aircraft type names) come from `src/api/reference.ts`, answered by `src/mocks/referenceData.ts` until `GET /api/reference` exists (`REFERENCE_IS_SAMPLE`).
* **Airline logos** are served in development by a Vite middleware (`vite/mockApi.ts`) from `data/logos/{ICAO}.png` at `GET /api/airlines/{icao}/logo`. A built dashboard has no such handler, so marks fall back to a plane icon until the service serves the route.
* **Map tiles** are fetched from OpenStreetMap by the browser until the service has a caching tile proxy (`lib/mapTiles.ts`).
* **Settings controls** without an endpoint are drawn but disabled, with a "Not Wired Up Yet" note: the split-flap live state, serial port list, display tests, adding or removing a character set, per-set fallback flap, quiet hours, module health and re-running calibration; the network's live link and which saved networks are in range; the commit and branch, uptime, aircraft CSV details, log and `history.db` sizes, aircraft DB update progress and a full log download.

## Development Setup

The `vite.config.ts` file includes a proxy configuration. Any fetch requests made to `/api/*` are automatically forwarded to `http://127.0.0.1:8000` to prevent CORS errors while testing against the local Python FastAPI server. The dummy logo handler answers before the proxy.

```bash
# Install dependencies
npm install

# Run local development server
npm run dev

# Type-check, lint and build for production
npm run lint
npm run build
```
