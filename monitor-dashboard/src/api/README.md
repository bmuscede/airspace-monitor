# src/api: every call the dashboard makes to the service

Each module here matches one router in `monitor-service/controller/routes/`. Every request goes through `client.ts`, so views never call `fetch()` themselves. To find who calls an endpoint, search for its function name.

`types.ts` holds the wire shapes. Each section mirrors a module in `monitor-service/controller/schemas/`, so change the two together.

| Module | Service router | Endpoint | Function | Called from |
| --- | --- | --- | --- | --- |
| `live.ts` | `live.py` | `GET /api/flights` | `fetchFlights` | `lib/useLiveData.ts` |
| | | `GET /api/state` | `fetchServiceState` | `lib/useLiveData.ts` |
| | | `POST /api/mode` | `setDisplayMode` | `App.tsx` |
| `config.ts` | `config.py` | `GET /api/config` | `fetchConfig` | `lib/useSettings.ts` |
| | | `POST /api/config` | `updateConfig` | `lib/useSettings.ts` |
| `history.ts` | `history.py` | `GET /api/history/stats` | `fetchHistoryContactCount` | `App.tsx` |
| | | `GET /api/history/days` | `fetchHistoryDays` | History → Logbook, Timeline |
| | | `GET /api/history/days/{date}/contacts` | `fetchDayContacts` | History → Logbook, Timeline |
| | | `GET /api/history/aircraft/{hex}` | `fetchAircraftVisits` | History → Timeline |
| | | `GET /api/history/summary` | `fetchHistorySummary` | History → Overview |
| | | `GET /api/history/series` | `fetchHistorySeries` | History → Overview |
| | | `GET /api/history/breakdown` | `fetchHistoryBreakdown` | History → Overview |
| | | `GET /api/history/heatmap` | `fetchHistoryHeatmap` | History → Overview |
| | | `GET /api/history/operators` | `fetchOperators` | Dashboard → Aircraft |
| | | `GET /api/history/regulars` | `fetchRegulars` | Dashboard → Aircraft |
| | | `GET /api/history/rare` | `fetchRareTypes` | Dashboard → Aircraft |
| `reference.ts` | `reference.py` | `GET /api/reference` | `fetchReferenceData` | `components/ReferenceProvider.tsx` |
| | | `GET /api/reference/airports/{icao}` | `resolveAirport` | Settings → Backend (home airport) |
| | | `GET /api/airlines/{icao}/logo` | none: the `logo_url` in the reference data | `components/flight/AirlineMark.tsx` (as an image) |
| `maps.ts` | `maps.py` | `GET /api/map/tiles/{z}/{x}/{y}.png` | `mapTileUrl` | `components/radar/MapUnderlay.tsx` (as images) |
| `network.ts` | `network.py` | `GET`, `POST /api/wifi`, `DELETE /api/wifi/{ssid}` | `fetchWifiNetworks`, `addWifiNetwork`, `removeWifiNetwork` | `lib/useWifi.ts` |
| | | `GET /api/network/link` | `fetchNetworkLink` | Settings → Overview, Network |
| | | `GET /api/network/scan` | `fetchVisibleNetworks` | Settings → Network |
| `splitflap.ts` | `splitflap.py` | `GET /api/splitflap/state` | `fetchSplitFlapState` | `views/settings/useSplitFlapLive.ts` |
| | | `GET /api/splitflap/ports` | `fetchSerialPorts` | `views/settings/useSplitFlapLive.ts` |
| | | `GET /api/splitflap/modules` | `fetchModuleHealth` | `views/settings/useSplitFlapLive.ts` |
| | | `POST /api/splitflap/test` | `runDisplayTest` | Settings → Split-Flap |
| | | `POST /api/splitflap/charsets` | `createCharset` | Settings → Split-Flap |
| | | `DELETE /api/splitflap/charsets/{name}` | `deleteCharset` | Settings → Split-Flap |
| | | `POST /api/splitflap/calibrate` | `runCalibration` | `views/settings/useSplitFlapLive.ts` |
| `system.ts` | `system.py` | `GET /api/system/info` | `fetchSystemInfo` | Settings → Overview, Backend, System |
| | | `POST /api/git-pull` | `pullLatestCode` | `App.tsx` |
| | | `POST /api/update-db` | `startAircraftDbUpdate` | `lib/useAircraftDbUpdate.ts` |
| | | `GET /api/update-db` | `fetchAircraftDbUpdate` | `lib/useAircraftDbUpdate.ts` |
| | | `POST /api/restart-service` | `restartService` | `App.tsx` |
| | | `POST /api/shutdown` | `shutdownService` | `App.tsx` |
| `logs.ts` | `logs.py` | `GET /api/logs` | `fetchLogs` | `lib/useLiveData.ts` |
| | | `GET /api/logs/file` | `downloadLogFile` | Settings → System |

## Endpoints the service has not built yet

There are none at the moment. The convention stays for the next one added to the contract ahead of its implementation: an endpoint marked `TODO: implement` on the service side still answers. One that returns data answers with an empty value of its model: `[]`, zero counts, or null fields. The page then shows its empty state. An action, file or image answers `501` with a sentence such as "The monitor service does not run display tests yet." `client.ts` turns that sentence into the error dialog's message. Images treat a 501 like any failed load.
