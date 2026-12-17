import type { HistoryContact, VisitKind } from '../api/types';

/**
 * Seeded sample history: a stand-in for the contacts table while the History
 * endpoints do not exist. Ported from the redesign canvas, so the boards look
 * the way they were designed: a receiver beside an airport (YOW), regional
 * turboprops and narrow-bodies coming and going, long-haul overhead at cruise,
 * light aircraft doing circuits, and the odd receiver outage.
 *
 * Every day is generated from its calendar date, so a given day always holds
 * the same visits however many times it is asked for. Today is cut off at the
 * current time, with visits still in range marked open.
 */

export interface SampleVisit {
    id: number;
    /** Days before today: 0 is today. */
    daysAgo: number;
    /** Local midnight that day, epoch seconds. */
    midnight: number;
    /** Operator designator, or 'GA' for private and training flights. */
    op: string;
    hex: string;
    reg: string;
    type: string;
    flight: string | null;
    kind: VisitKind;
    from: string | null;
    to: string | null;
    /** Minutes after midnight. */
    start: number;
    end: number;
    live: boolean;
    closest: number;
    bearing: number;
    minAlt: number;
    maxAlt: number;
    spd: number;
}

/** The sample receiver sits beside this airport. */
export const SAMPLE_HOME_AIRPORT = 'YOW';

/** How many days of sample history exist: the service's default retention. */
export const SAMPLE_DAYS = 90;

function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

type Random = ReturnType<typeof rng>;

function weightedPick<T>(random: Random, list: readonly (readonly [T, number])[]): T {
    let total = 0;
    for (const entry of list) total += entry[1];
    let x = random() * total;
    for (const entry of list) {
        x -= entry[1];
        if (x <= 0) return entry[0];
    }
    return list[list.length - 1][0];
}

const between = (random: Random, a: number, b: number) => a + (b - a) * random();

/** Relative traffic by hour of day. */
const HOURS = [2, 1, 1, 1, 2, 4, 9, 14, 13, 11, 10, 10, 11, 11, 12, 13, 15, 16, 15, 12, 10, 8, 6, 3];

interface OperatorProfile {
    c: string;
    /** Share of traffic. */
    w: number;
    fleet: number;
    nat: 'C' | 'N' | 'G' | 'F' | 'PH' | 'D' | 'A6';
    types: readonly (readonly [string, number])[];
    ports?: readonly string[];
    /** Chance a flight passes over rather than landing or leaving. */
    over?: number;
    ovr?: readonly (readonly [string, string])[];
    night?: boolean;
}

const OPS: readonly OperatorProfile[] = [
    { c: 'JZA', w: 21, fleet: 60, nat: 'C', types: [['DH8D', 3], ['CRJ9', 2]], ports: ['YYZ', 'YUL', 'YHZ', 'YQB', 'YWG'], over: 0.04, ovr: [['YUL', 'YYZ']] },
    { c: 'ACA', w: 17, fleet: 120, nat: 'C', types: [['A320', 3], ['A321', 2], ['BCS3', 3], ['B38M', 2], ['B789', 1]], ports: ['YYZ', 'YVR', 'YYC', 'YEG', 'YHZ'], over: 0.22, ovr: [['YYZ', 'FRA'], ['YYZ', 'LHR'], ['YUL', 'YVR'], ['YYZ', 'CDG']] },
    { c: 'POE', w: 15, fleet: 55, nat: 'C', types: [['DH8D', 3], ['E295', 2]], ports: ['YTZ', 'YYZ', 'YHZ', 'YVR', 'YYC'], over: 0.04, ovr: [['YTZ', 'YQB']] },
    { c: 'WJA', w: 9, fleet: 70, nat: 'C', types: [['B738', 3], ['B38M', 2]], ports: ['YYC', 'YVR', 'YYZ', 'YWG', 'YEG'], over: 0.15, ovr: [['YYZ', 'YHZ'], ['YYC', 'YHZ'], ['YYZ', 'YYT']] },
    { c: 'RPA', w: 5, fleet: 40, nat: 'N', types: [['E75L', 1]], ports: ['EWR', 'ORD', 'IAD', 'LGA'], over: 0.1, ovr: [['ORD', 'YUL']] },
    { c: 'DAL', w: 4, fleet: 60, nat: 'N', types: [['A21N', 2], ['B712', 1], ['CRJ9', 2]], ports: ['DTW', 'MSP', 'ATL', 'JFK'], over: 0.3, ovr: [['ATL', 'YUL'], ['DTW', 'YUL']] },
    { c: 'UAL', w: 3, fleet: 60, nat: 'N', types: [['B39M', 2], ['B772', 1]], ports: ['ORD', 'IAD', 'EWR'], over: 0.7, ovr: [['DEN', 'YUL'], ['ORD', 'LHR']] },
    { c: 'TSC', w: 2.5, fleet: 18, nat: 'C', types: [['A321', 3], ['A332', 1]], ports: ['CUN', 'PUJ', 'MBJ'], over: 0.5, ovr: [['YUL', 'YYZ'], ['YYZ', 'CDG'], ['YUL', 'LIS']] },
    { c: 'JBU', w: 1.2, fleet: 30, nat: 'N', types: [['A320', 2], ['A21N', 1]], ports: ['BOS', 'JFK'], over: 0.8, ovr: [['FLL', 'YUL'], ['JFK', 'YUL']] },
    { c: 'FDX', w: 1.4, fleet: 25, nat: 'N', types: [['B763', 2], ['B752', 1]], ports: ['MEM', 'IND'], over: 0.3, ovr: [['CDG', 'MEM']], night: true },
    { c: 'BAW', w: 1.2, fleet: 20, nat: 'G', types: [['B772', 2], ['B789', 1]], over: 1, ovr: [['LHR', 'YYZ']] },
    { c: 'AFR', w: 1, fleet: 15, nat: 'F', types: [['A359', 1]], over: 1, ovr: [['CDG', 'YYZ']] },
    { c: 'KLM', w: 0.8, fleet: 12, nat: 'PH', types: [['B789', 1]], over: 1, ovr: [['AMS', 'YYZ']] },
    { c: 'DLH', w: 0.7, fleet: 12, nat: 'D', types: [['A346', 1], ['A359', 1]], over: 1, ovr: [['FRA', 'YYZ']] },
    { c: 'UAE', w: 0.07, fleet: 4, nat: 'A6', types: [['A388', 1]], over: 1, ovr: [['DXB', 'YYZ']] },
    { c: 'GA', w: 8, fleet: 40, nat: 'C', types: [['C172', 5], ['PA28', 3], ['DA40', 2], ['PC12', 1], ['BE58', 1], ['C208', 1]] },
];

const PROPS = new Set(['DH8D', 'C172', 'PA28', 'DA40', 'PC12', 'BE58', 'C208']);
const HEX_BASE: Record<OperatorProfile['nat'], number> = { C: 0xc00000, N: 0xa00000, G: 0x400000, F: 0x390000, PH: 0x480000, D: 0x3c0000, A6: 0x896000 };
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function registrationFor(nat: OperatorProfile['nat'], random: Random): string {
    const letter = () => LETTERS[Math.floor(random() * LETTERS.length)];
    switch (nat) {
        case 'C': return `C-${random() < 0.55 ? 'F' : 'G'}${letter()}${letter()}${letter()}`;
        case 'N': return `N${100 + Math.floor(random() * 899)}${letter()}${letter()}`;
        case 'G': return `G-${letter()}${letter()}${letter()}${letter()}`;
        case 'F': return `F-H${letter()}${letter()}${letter()}`;
        case 'PH': return `PH-B${letter()}${letter()}`;
        case 'D': return `D-AI${letter()}${letter()}`;
        default: return `A6-E${letter()}${letter()}`;
    }
}

interface Airframe {
    hex: string;
    reg: string;
    type: string;
}

const FLEETS: Record<string, Airframe[]> = Object.fromEntries(
    OPS.map((op, index) => {
        const random = rng(9001 + index * 131);
        return [
            op.c,
            Array.from({ length: op.fleet }, () => ({
                hex: (HEX_BASE[op.nat] + Math.floor(random() * 0x5ffff)).toString(16),
                reg: registrationFor(op.nat, random),
                type: weightedPick(random, op.types),
            })),
        ];
    })
);

/** Bearings overflights cross the scope on: the airways. */
const OVER_BEARINGS: readonly (readonly [readonly [number, number], number])[] = [
    [[128, 150], 5], [[308, 330], 5], [[38, 58], 3], [[218, 238], 3], [[350, 372], 2], [[165, 190], 2],
];

/** The calendar day as a number, so a date always seeds the same visits. */
function dayNumberOf(date: Date): number {
    return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5);
}

/** Local midnight `daysAgo` days before today. */
export function midnightOf(daysAgo: number, now = Date.now()): Date {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - daysAgo);
    return date;
}

/** Minutes since local midnight. */
export function minutesNow(now = Date.now()): number {
    return Math.floor((now - midnightOf(0, now).getTime()) / 60000);
}

/** Roughly one day in seventeen the receiver goes quiet mid-morning. */
function outageMinute(dayNumber: number): number | null {
    return dayNumber % 17 === 3 ? 9 * 60 + 12 : null;
}

interface GeneratedDay {
    dayNumber: number;
    outage: number | null;
    visits: Omit<SampleVisit, 'daysAgo' | 'midnight' | 'live'>[];
}

const dayCache = new Map<number, GeneratedDay>();

function generateDay(dayNumber: number): GeneratedDay {
    const cached = dayCache.get(dayNumber);
    if (cached) return cached;

    const random = rng(424242 + dayNumber * 7919);
    const weekday = new Date(dayNumber * 864e5).getUTCDay();
    const base = weekday === 6 ? 138 : weekday === 0 ? 152 : 184;
    const count = Math.round(base * (0.9 + 0.2 * random()));
    const outage = outageMinute(dayNumber);
    const cut = outage ?? 1440;
    const visits: GeneratedDay['visits'] = [];

    for (let k = 0; k < count; k++) {
        const op = OPS[weightedPick(random, OPS.map((o, j) => [j, o.w] as const))];
        const hour = weightedPick(random, HOURS.map((w, h) => [h, op.night ? (h >= 1 && h <= 5 ? 9 : 1) : w] as const));
        const start = hour * 60 + Math.floor(random() * 60);
        if (start >= cut) continue;

        const aircraft = FLEETS[op.c][Math.floor(random() * op.fleet)];
        const jet = !PROPS.has(aircraft.type);
        let kind: VisitKind;
        let from: string | null = null;
        let to: string | null = null;
        let closest: number, bearing: number, minAlt: number, maxAlt: number, spd: number, dur: number;
        let flight: string | null;

        if (op.c === 'GA') {
            kind = 'local';
            closest = between(random, 1, 34);
            bearing = Math.floor(random() * 360);
            minAlt = Math.round(between(random, 1500, 3500) / 100) * 100;
            maxAlt = minAlt + Math.round(between(random, 500, 4000) / 100) * 100;
            spd = Math.round(between(random, 95, aircraft.type === 'PC12' || aircraft.type === 'C208' ? 260 : 150));
            dur = Math.round(between(random, 18, 115));
            flight = random() < 0.45 ? null : aircraft.reg.replace('-', '');
        } else if (op.ovr && random() < (op.over ?? 0)) {
            kind = 'overflight';
            [from, to] = op.ovr[Math.floor(random() * op.ovr.length)];
            if (random() < 0.5) [from, to] = [to, from];
            closest = between(random, 2, 48);
            const span = weightedPick(random, OVER_BEARINGS);
            bearing = Math.round(between(random, span[0], span[1])) % 360;
            maxAlt = (30 + Math.floor(random() * 12)) * 1000;
            minAlt = maxAlt - (random() < 0.7 ? 0 : 2000);
            spd = Math.round(between(random, 440, 560));
            dur = Math.max(3, Math.round(((2 * Math.sqrt(2500 - closest * closest)) / spd) * 60));
            flight = op.c + (100 + Math.floor(random() * 1800));
        } else {
            kind = random() < 0.5 ? 'arrival' : 'departure';
            const ports = op.ports ?? [SAMPLE_HOME_AIRPORT];
            const port = ports[Math.floor(random() * ports.length)];
            from = kind === 'arrival' ? port : SAMPLE_HOME_AIRPORT;
            to = kind === 'arrival' ? SAMPLE_HOME_AIRPORT : port;
            closest = 0.2 + random() * random() * 2.8;
            bearing = Math.round(weightedPick(random, [[70, 3], [250, 4], [140, 2], [320, 2]]) + between(random, -9, 9) + 360) % 360;
            minAlt = Math.round(between(random, 0, 700) / 100) * 100;
            maxAlt = Math.round(between(random, jet ? 16000 : 11000, jet ? 27000 : 18000) / 500) * 500;
            spd = Math.round(between(random, jet ? 300 : 235, jet ? 390 : 300));
            dur = Math.round(kind === 'arrival' ? between(random, 13, 24) : between(random, 8, 15));
            const number =
                op.c === 'JZA' ? 7000 + Math.floor(random() * 2000) : op.c === 'POE' ? 100 + Math.floor(random() * 900) : 100 + Math.floor(random() * 1900);
            flight = op.c + number;
        }

        visits.push({
            id: dayNumber * 1000 + k,
            op: op.c,
            hex: aircraft.hex,
            reg: aircraft.reg,
            type: aircraft.type,
            flight,
            kind,
            from,
            to,
            start,
            end: Math.min(start + dur, cut),
            closest: Math.round(closest * 10) / 10,
            bearing,
            minAlt,
            maxAlt,
            spd,
        });
    }

    visits.sort((a, b) => a.start - b.start);
    const day = { dayNumber, outage, visits };
    dayCache.set(dayNumber, day);
    return day;
}

/** The visits of one day, `daysAgo` before today, cut off at the current time for today. */
export function sampleDay(daysAgo: number, now = Date.now()): { visits: SampleVisit[]; outage: number | null; midnight: number } {
    const midnightDate = midnightOf(daysAgo, now);
    const midnight = Math.floor(midnightDate.getTime() / 1000);
    const generated = generateDay(dayNumberOf(midnightDate));
    const cut = daysAgo === 0 ? minutesNow(now) : 1440;

    const visits = generated.visits
        .filter(visit => visit.start < cut)
        .map(visit => ({
            ...visit,
            daysAgo,
            midnight,
            live: daysAgo === 0 && visit.end > cut,
            end: Math.min(visit.end, cut),
        }));

    // Today's outage only counts once it has happened.
    const outage = generated.outage !== null && generated.outage < cut ? generated.outage : null;
    return { visits, outage, midnight };
}

/** Every visit from `fromDaysAgo` back to (but not including) `toDaysAgo`. */
export function sampleSpan(fromDaysAgo: number, toDaysAgo: number, now = Date.now()): SampleVisit[] {
    const out: SampleVisit[] = [];
    for (let i = fromDaysAgo; i < Math.min(toDaysAgo, SAMPLE_DAYS); i += 1) out.push(...sampleDay(i, now).visits);
    return out;
}

/** A sample visit in the wire shape the service is expected to return. */
export function toContact(visit: SampleVisit): HistoryContact {
    return {
        id: visit.id,
        hex: visit.hex,
        flight: visit.flight,
        registration: visit.reg,
        aircraft_type: visit.type,
        operator: visit.op === 'GA' ? null : visit.op,
        origin: visit.from,
        destination: visit.to,
        first_seen: visit.midnight + visit.start * 60,
        last_seen: visit.midnight + Math.max(visit.end, visit.start + 1) * 60,
        closest_nm: visit.closest,
        closest_bearing: visit.bearing,
        min_altitude: visit.minAlt,
        max_altitude: visit.maxAlt,
        max_speed: visit.spd,
        closed: !visit.live,
        kind: visit.kind,
    };
}
