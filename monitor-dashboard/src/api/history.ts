import { respond } from '../mocks/latency';
import * as sample from '../mocks/historyHandlers';
import type {
    AircraftVisits,
    HistoryBreakdown,
    HistoryContact,
    HistoryDay,
    HistoryHeatmap,
    HistoryRange,
    HistorySeries,
    HistorySummary,
    OperatorsReport,
    RareType,
    RegularAircraft,
} from './types';

/**
 * The History and Aircraft pages' conversation with the service.
 *
 * None of these endpoints exist yet. Each function answers from the dummy
 * handler in src/mocks/ so the pages can be built and checked, and carries a
 * TODO with the endpoint it should call. Replace each body with a getJson()
 * call (see lib/api.ts) and drop the mock import once the service serves it.
 *
 * While HISTORY_IS_SAMPLE is true the pages show a "Sample Data" tag, so no
 * one mistakes the generated figures for what the receiver heard.
 */
export const HISTORY_IS_SAMPLE = true;

/** Contacts and aircraft per day for the last `count` days, oldest first. */
export function fetchHistoryDays(count: number, signal?: AbortSignal): Promise<HistoryDay[]> {
    // TODO: API call to fetch the per-day contact and aircraft counts for the day strip required.
    // Proposed: GET /api/history/days?count=14 -> HistoryDay[] (from contacts plus daily_stats for swept days).
    return respond(() => sample.historyDays(count), signal);
}

/** Every visit that started on a local date (YYYY-MM-DD), earliest first. */
export function fetchDayContacts(date: string, signal?: AbortSignal): Promise<HistoryContact[]> {
    // TODO: API call to fetch all contacts for one local day, with operator and visit kind, required.
    // Proposed: GET /api/history/contacts?day=YYYY-MM-DD -> HistoryContact[]. Extends the existing
    // keyset endpoint with a day filter, an `operator` designator and a `kind` (arrival, departure,
    // overflight, local) worked out from the route and the home airport.
    return respond(() => sample.dayContacts(date), signal);
}

/** Other visits by one airframe, newest first, with the total held. */
export function fetchAircraftVisits(hex: string, limit: number, signal?: AbortSignal): Promise<AircraftVisits> {
    // TODO: API call to fetch an aircraft's other visits and its total visit count required.
    // Proposed: GET /api/history/aircraft/{hex}?limit=4 -> AircraftVisits (uses idx_contacts_hex).
    return respond(() => sample.aircraftVisits(hex, limit), signal);
}

/** Headline numbers and records for a period. */
export function fetchHistorySummary(range: HistoryRange, signal?: AbortSignal): Promise<HistorySummary> {
    // TODO: API call to fetch the history summary (counts, comparison, sparklines, busiest hour, typical visit, records) required.
    // Proposed: GET /api/history/summary?range=today|7d|30d|90d -> HistorySummary. Grows the existing /api/history/stats.
    return respond(() => sample.historySummary(range), signal);
}

/** Contacts by hour (today) or by day, for the column chart. */
export function fetchHistorySeries(range: HistoryRange, signal?: AbortSignal): Promise<HistorySeries> {
    // TODO: API call to fetch contacts per hour or per day, with outages and the average, required.
    // Proposed: GET /api/history/series?range=today|7d|30d|90d -> HistorySeries.
    return respond(() => sample.historySeries(range), signal);
}

/** Top operators, types, closeness bands and routes for a period. */
export function fetchHistoryBreakdown(range: HistoryRange, signal?: AbortSignal): Promise<HistoryBreakdown> {
    // TODO: API call to fetch the history breakdown (top airlines, aircraft types, closeness bands, busiest routes) required.
    // Proposed: GET /api/history/breakdown?range=today|7d|30d|90d -> HistoryBreakdown.
    return respond(() => sample.historyBreakdown(range), signal);
}

/** Average contacts by weekday and hour over the last `days` full days. */
export function fetchHistoryHeatmap(days: number, signal?: AbortSignal): Promise<HistoryHeatmap> {
    // TODO: API call to fetch the weekday-by-hour average contacts for the heat map required.
    // Proposed: GET /api/history/heatmap?days=28 -> HistoryHeatmap.
    return respond(() => sample.historyHeatmap(days), signal);
}

/** Every operator seen in a period, with its fleet mix and most-seen airframe. */
export function fetchOperators(range: HistoryRange, signal?: AbortSignal): Promise<OperatorsReport> {
    // TODO: API call to fetch visits per airline and operator (aircraft count, type mix, most-seen airframe) required.
    // Proposed: GET /api/history/operators?range=7d|30d|90d -> OperatorsReport.
    return respond(() => sample.operatorsReport(range), signal);
}

/** The airframes seen most often, at most `perOperator` from any one operator. */
export function fetchRegulars(days: number, perOperator: number, limit: number, signal?: AbortSignal): Promise<RegularAircraft[]> {
    // TODO: API call to fetch the regular airframes (visits, usual route, last seen) required.
    // Proposed: GET /api/history/regulars?days=90&per_operator=3&limit=10 -> RegularAircraft[].
    return respond(() => sample.regulars(days, perOperator, limit), signal);
}

/** Aircraft types seen fewer than `maxVisits` times, rarest first. */
export function fetchRareTypes(days: number, maxVisits: number, limit: number, signal?: AbortSignal): Promise<RareType[]> {
    // TODO: API call to fetch the rare aircraft types (visits, operator, last sighting) required.
    // Proposed: GET /api/history/rare?days=90&max_visits=100&limit=4 -> RareType[].
    return respond(() => sample.rareTypes(days, maxVisits, limit), signal);
}
