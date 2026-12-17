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
} from '../api/types';
import { SAMPLE_DAYS, SAMPLE_HOME_AIRPORT, midnightOf, minutesNow, sampleDay, sampleSpan, toContact } from './sampleHistory';
import type { SampleVisit } from './sampleHistory';

/**
 * Dummy handlers for the History and Aircraft endpoints: each one answers
 * from the seeded sample history the way the service is expected to answer
 * from SQLite. The aggregation here is only a stand-in; the real endpoints
 * should do it in SQL, so the Pi never ships thousands of rows to a browser.
 */

export const RANGE_DAYS: Record<HistoryRange, number> = { today: 1, '7d': 7, '30d': 30, '90d': 90 };

const countBy = <K extends string | number>(items: readonly SampleVisit[], key: (visit: SampleVisit) => K | null) => {
    const counts = new Map<K, number>();
    for (const item of items) {
        const k = key(item);
        if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return counts;
};

const ranked = <K>(counts: Map<K, number>) => [...counts.entries()].sort((a, b) => b[1] - a[1]);

function groupBy<K>(items: readonly SampleVisit[], key: (visit: SampleVisit) => K): Map<K, SampleVisit[]> {
    const groups = new Map<K, SampleVisit[]>();
    for (const item of items) {
        const k = key(item);
        const group = groups.get(k);
        if (group) group.push(item);
        else groups.set(k, [item]);
    }
    return groups;
}

const distinctAircraft = (visits: readonly SampleVisit[]) => new Set(visits.map(visit => visit.hex)).size;

const pickBy = (visits: readonly SampleVisit[], better: (a: SampleVisit, b: SampleVisit) => boolean) =>
    visits.reduce<SampleVisit | null>((best, visit) => (best === null || better(visit, best) ? visit : best), null);

function isoDate(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Days ago for a local YYYY-MM-DD, or null when it is outside the sample. */
function daysAgoOf(date: string, now: number): number | null {
    const [y, m, d] = date.split('-').map(Number);
    const target = new Date(y, m - 1, d).getTime();
    const daysAgo = Math.round((midnightOf(0, now).getTime() - target) / 864e5);
    return daysAgo >= 0 && daysAgo < SAMPLE_DAYS ? daysAgo : null;
}

export function historyDays(count: number, now = Date.now()): HistoryDay[] {
    return Array.from({ length: Math.min(count, SAMPLE_DAYS) }, (_, k) => {
        const daysAgo = count - 1 - k;
        const { visits, outage, midnight } = sampleDay(daysAgo, now);
        return {
            date: isoDate(midnightOf(daysAgo, now)),
            contact_count: visits.length,
            aircraft_count: distinctAircraft(visits),
            outage_from: outage === null ? null : midnight + outage * 60,
        };
    });
}

export function dayContacts(date: string, now = Date.now()): HistoryContact[] {
    const daysAgo = daysAgoOf(date, now);
    if (daysAgo === null) return [];
    return sampleDay(daysAgo, now).visits.map(toContact);
}

export function aircraftVisits(hex: string, limit: number, now = Date.now()): AircraftVisits {
    const visits = sampleSpan(0, SAMPLE_DAYS, now)
        .filter(visit => visit.hex === hex)
        .sort((a, b) => a.daysAgo - b.daysAgo || b.start - a.start);
    return { hex, total: visits.length, visits: visits.slice(0, limit).map(toContact) };
}

export function historySummary(range: HistoryRange, now = Date.now()): HistorySummary {
    const span = RANGE_DAYS[range];
    const visits = sampleSpan(0, span, now);
    const nowMinutes = minutesNow(now);

    let previous: number | null = null;
    if (range === 'today') previous = sampleDay(7, now).visits.filter(visit => visit.start < nowMinutes).length;
    else if (span * 2 <= SAMPLE_DAYS) previous = sampleSpan(span, span * 2, now).length;

    const contactSeries =
        range === 'today'
            ? Array.from({ length: Math.floor(nowMinutes / 60) + 1 }, (_, h) => visits.filter(v => Math.floor(v.start / 60) === h).length)
            : Array.from({ length: span }, (_, k) => sampleDay(span - 1 - k, now).visits.length);
    const aircraftSeries =
        range === 'today' ? null : Array.from({ length: span }, (_, k) => distinctAircraft(sampleDay(span - 1 - k, now).visits));

    const [busiest] = ranked(countBy(visits, v => Math.floor(v.start / 60)));
    const durations = visits.map(v => v.end - v.start).sort((a, b) => a - b);
    const [mostVisited] = ranked(countBy(visits, v => v.hex));
    const mostVisitedSample = mostVisited ? visits.find(v => v.hex === mostVisited[0]) : undefined;
    const record = (visit: SampleVisit | null) => (visit ? toContact(visit) : null);

    return {
        range,
        since: Math.floor(midnightOf(span - 1, now).getTime() / 1000),
        until: Math.floor(now / 1000),
        contact_count: visits.length,
        previous_contact_count: previous,
        aircraft_count: distinctAircraft(visits),
        repeat_aircraft_count: [...countBy(visits, v => v.hex).values()].filter(n => n > 1).length,
        contact_series: contactSeries,
        aircraft_series: aircraftSeries,
        busiest_hour: busiest ? busiest[0] : null,
        busiest_hour_count: busiest ? busiest[1] : 0,
        median_visit_minutes: durations.length ? durations[Math.floor(durations.length / 2)] : null,
        overflight_share: visits.length ? visits.filter(v => v.kind === 'overflight').length / visits.length : 0,
        records: {
            closest: record(pickBy(visits, (a, b) => a.closest < b.closest)),
            highest: record(pickBy(visits, (a, b) => a.maxAlt > b.maxAlt)),
            fastest: record(pickBy(visits, (a, b) => a.spd > b.spd)),
            longest: record(pickBy(visits, (a, b) => a.end - a.start > b.end - b.start)),
            most_visits:
                mostVisited && mostVisitedSample
                    ? {
                          hex: mostVisited[0],
                          registration: mostVisitedSample.reg,
                          aircraft_type: mostVisitedSample.type,
                          operator: mostVisitedSample.op === 'GA' ? null : mostVisitedSample.op,
                          visits: mostVisited[1],
                      }
                    : null,
        },
    };
}

export function historySeries(range: HistoryRange, now = Date.now()): HistorySeries {
    if (range === 'today') {
        const { visits, midnight } = sampleDay(0, now);
        let pastWeek = 0;
        for (let i = 1; i <= 7; i += 1) pastWeek += sampleDay(i, now).visits.length;
        return {
            range,
            unit: 'hour',
            points: Array.from({ length: 24 }, (_, h) => ({
                start: midnight + h * 3600,
                count: visits.filter(v => Math.floor(v.start / 60) === h).length,
                outage_from: null,
            })),
            average: pastWeek / 7 / 24,
        };
    }

    const span = RANGE_DAYS[range];
    const days = Array.from({ length: span }, (_, k) => sampleDay(span - 1 - k, now));
    const full = days.filter((day, k) => k !== span - 1 && day.outage === null).map(day => day.visits.length);
    return {
        range,
        unit: 'day',
        points: days.map(day => ({
            start: day.midnight,
            count: day.visits.length,
            outage_from: day.outage === null ? null : day.midnight + day.outage * 60,
        })),
        average: full.reduce((a, b) => a + b, 0) / (full.length || 1),
    };
}

const CLOSENESS_BANDS: readonly [number, number][] = [[0, 1], [1, 5], [5, 15], [15, 30], [30, 50]];

export function historyBreakdown(range: HistoryRange, now = Date.now()): HistoryBreakdown {
    const visits = sampleSpan(0, RANGE_DAYS[range], now);
    const operators = ranked(countBy(visits, v => v.op));
    const types = ranked(countBy(visits, v => v.type));
    const routes = ranked(countBy(visits, v => (v.from && v.to ? [v.from, v.to].sort().join('|') : null)));

    return {
        range,
        contact_count: visits.length,
        operators: operators.slice(0, 6).map(([code, contacts]) => ({ code: code === 'GA' ? null : code, contacts })),
        operator_count: operators.length,
        types: types.slice(0, 6).map(([code, contacts]) => ({ code, contacts })),
        type_count: types.length,
        closeness: CLOSENESS_BANDS.map(([min, max], index) => ({
            min_nm: min,
            max_nm: max,
            contacts: visits.filter(v => v.closest >= min && (v.closest < max || index === CLOSENESS_BANDS.length - 1)).length,
        })),
        routes: routes.slice(0, 6).map(([pair, contacts]) => {
            const [a, b] = pair.split('|');
            // The home airport first reads better: Ottawa – Toronto.
            const airports: [string, string] = b === SAMPLE_HOME_AIRPORT ? [b, a] : [a, b];
            return { airports, contacts };
        }),
    };
}

export function historyHeatmap(days: number, now = Date.now()): HistoryHeatmap {
    const sums = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
    const weekdays = Array<number>(7).fill(0);
    for (let i = 1; i <= days; i += 1) {
        const weekday = midnightOf(i, now).getDay();
        weekdays[weekday] += 1;
        for (const visit of sampleDay(i, now).visits) sums[weekday][Math.floor(visit.start / 60)] += 1;
    }
    return { days, averages: sums.map((row, w) => row.map(sum => sum / (weekdays[w] || 1))) };
}

export function operatorsReport(range: HistoryRange, now = Date.now()): OperatorsReport {
    const visits = sampleSpan(0, RANGE_DAYS[range], now);
    const byOperator = groupBy(visits, v => v.op);

    const operators = [...byOperator.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([code, list]) => {
            const airframes = ranked(countBy(list, v => v.reg));
            return {
                code: code === 'GA' ? null : code,
                visits: list.length,
                aircraft: new Set(list.map(v => v.hex)).size,
                types: ranked(countBy(list, v => v.type)).map(([aircraft_type, n]) => ({ aircraft_type, visits: n })),
                top_airframe: airframes.length ? { registration: airframes[0][0], visits: airframes[0][1] } : null,
            };
        });

    return { range, visit_count: visits.length, operators };
}

export function regulars(days: number, perOperator: number, limit: number, now = Date.now()): RegularAircraft[] {
    const visits = sampleSpan(0, days, now);
    const byHex = groupBy(visits, v => v.hex);

    const perOp = new Map<string, number>();
    const out: RegularAircraft[] = [];
    for (const [hex, list] of [...byHex.entries()].sort((a, b) => b[1].length - a[1].length)) {
        const first = list[0];
        const taken = perOp.get(first.op) ?? 0;
        if (taken >= perOperator) continue;
        perOp.set(first.op, taken + 1);

        const [route] = ranked(countBy(list, v => (v.from && v.to ? [v.from, v.to].sort().join('|') : null)));
        const latest = list.reduce((a, b) => (a.midnight + a.start > b.midnight + b.start ? a : b));
        out.push({
            hex,
            registration: first.reg,
            aircraft_type: first.type,
            operator: first.op === 'GA' ? null : first.op,
            visits: list.length,
            usual_route: route
                ? (() => {
                      const [a, b] = route[0].split('|');
                      return a === SAMPLE_HOME_AIRPORT ? { origin: a, destination: b } : { origin: b, destination: a };
                  })()
                : null,
            last_seen: latest.midnight + latest.start * 60,
        });
        if (out.length >= limit) break;
    }
    return out;
}

export function rareTypes(days: number, maxVisits: number, limit: number, now = Date.now()): RareType[] {
    const visits = sampleSpan(0, days, now);
    const byType = groupBy(visits, v => v.type);

    return [...byType.entries()]
        .filter(([, list]) => list.length < maxVisits)
        .sort((a, b) => a[1].length - b[1].length)
        .slice(0, limit)
        .map(([type, list]) => {
            const [operator] = ranked(countBy(list, v => v.op));
            const latest = list.reduce((a, b) => (a.midnight + a.start > b.midnight + b.start ? a : b));
            return {
                aircraft_type: type,
                operator: operator && operator[0] !== 'GA' ? operator[0] : null,
                visits: list.length,
                last_seen: latest.midnight + latest.start * 60,
                last_origin: latest.from,
                last_destination: latest.to,
                last_altitude: latest.maxAlt,
            };
        });
}
