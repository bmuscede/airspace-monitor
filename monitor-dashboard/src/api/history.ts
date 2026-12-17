import { getJson, withQuery } from './client';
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
 * The receiver's history: monitor-service/controller/routes/history.py.
 * Feeds History (Overview, Logbook, Timeline) and Dashboard > Aircraft.
 */

/** GET /api/history/stats?range=all, for the contact count on Settings. Null when it cannot be read. */
export function fetchHistoryContactCount(signal?: AbortSignal): Promise<number | null> {
    return getJson<{ contact_count?: unknown }>(withQuery('/api/history/stats', { range: 'all' }), { signal }).then(data => {
        const count = Number(data?.contact_count);
        return Number.isFinite(count) ? count : null;
    });
}

// --- Logbook and Timeline

/** GET /api/history/days: contacts and aircraft per day for the last `count` days, oldest first. */
export function fetchHistoryDays(count: number, signal?: AbortSignal): Promise<HistoryDay[]> {
    return getJson<HistoryDay[]>(withQuery('/api/history/days', { count }), { signal });
}

/** GET /api/history/days/{date}/contacts: every visit that started on a local date, earliest first. */
export function fetchDayContacts(date: string, signal?: AbortSignal): Promise<HistoryContact[]> {
    return getJson<HistoryContact[]>(`/api/history/days/${encodeURIComponent(date)}/contacts`, { signal });
}

/** GET /api/history/aircraft/{hex}: one airframe's visits, newest first, with the total held. */
export function fetchAircraftVisits(hex: string, limit: number, signal?: AbortSignal): Promise<AircraftVisits> {
    return getJson<AircraftVisits>(withQuery(`/api/history/aircraft/${encodeURIComponent(hex)}`, { limit }), { signal });
}

// --- Overview

/** GET /api/history/summary: headline numbers and records for a period. */
export function fetchHistorySummary(range: HistoryRange, signal?: AbortSignal): Promise<HistorySummary> {
    return getJson<HistorySummary>(withQuery('/api/history/summary', { range }), { signal });
}

/** GET /api/history/series: contacts by hour (today) or by day, for the column chart. */
export function fetchHistorySeries(range: HistoryRange, signal?: AbortSignal): Promise<HistorySeries> {
    return getJson<HistorySeries>(withQuery('/api/history/series', { range }), { signal });
}

/** GET /api/history/breakdown: top operators, types, closeness bands and routes for a period. */
export function fetchHistoryBreakdown(range: HistoryRange, signal?: AbortSignal): Promise<HistoryBreakdown> {
    return getJson<HistoryBreakdown>(withQuery('/api/history/breakdown', { range }), { signal });
}

/** GET /api/history/heatmap: average contacts by weekday and hour over the last `days` full days. */
export function fetchHistoryHeatmap(days: number, signal?: AbortSignal): Promise<HistoryHeatmap> {
    return getJson<HistoryHeatmap>(withQuery('/api/history/heatmap', { days }), { signal });
}

// --- Dashboard > Aircraft

/** GET /api/history/operators: every operator seen in a period, with its fleet mix and most-seen airframe. */
export function fetchOperators(range: HistoryRange, signal?: AbortSignal): Promise<OperatorsReport> {
    return getJson<OperatorsReport>(withQuery('/api/history/operators', { range }), { signal });
}

/** GET /api/history/regulars: the airframes seen most often, at most `perOperator` from any one operator. */
export function fetchRegulars(days: number, perOperator: number, limit: number, signal?: AbortSignal): Promise<RegularAircraft[]> {
    return getJson<RegularAircraft[]>(withQuery('/api/history/regulars', { days, per_operator: perOperator, limit }), { signal });
}

/** GET /api/history/rare: aircraft types seen fewer than `maxVisits` times, rarest first. */
export function fetchRareTypes(days: number, maxVisits: number, limit: number, signal?: AbortSignal): Promise<RareType[]> {
    return getJson<RareType[]>(withQuery('/api/history/rare', { days, max_visits: maxVisits, limit }), { signal });
}
