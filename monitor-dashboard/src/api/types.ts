/**
 * Wire shapes for the endpoints the redesign needs that the service does not
 * serve yet. Each one is the contract a future backend task implements: field
 * names follow the existing history endpoints (snake_case, epoch seconds,
 * null for unknown), and every time is the receiver's local time.
 */

// ------------------------------------------------------------- Reference

export interface AirlineInfo {
    /** Display name, in the airline's own casing: "Air Canada", not "AIR CANADA". */
    name: string;
    /** A URL for the airline's mark, or null when there is none on file. */
    logo_url: string | null;
}

export interface AirportInfo {
    city: string;
    name: string;
}

/** Lookups for the codes in flights and contacts. */
export interface ReferenceData {
    /** By ICAO airline designator: ACA, JZA, WJA. */
    airlines: Record<string, AirlineInfo>;
    /** By IATA airport code: YOW, YYZ, FRA. */
    airports: Record<string, AirportInfo>;
    /** By ICAO type designator: B789 → "Boeing 787-9". */
    aircraft_types: Record<string, string>;
}

// --------------------------------------------------------------- History

/** The periods the History and Aircraft pages offer. */
export type HistoryRange = 'today' | '7d' | '30d' | '90d';

/**
 * How a visit related to the field: landing at the home airport, leaving it,
 * passing over at cruise, or local flying (circuits, training, sightseeing).
 */
export type VisitKind = 'arrival' | 'departure' | 'overflight' | 'local';

/**
 * One visit: an aircraft from first heard to last. This is the existing
 * /api/history/contacts row plus `operator` and `kind`, which the service
 * does not work out yet.
 */
export interface HistoryContact {
    id: number;
    hex: string;
    flight: string | null;
    registration: string | null;
    aircraft_type: string | null;
    /** ICAO airline designator, or null for private and training flights. */
    operator: string | null;
    origin: string | null;
    destination: string | null;
    first_seen: number;
    last_seen: number;
    closest_nm: number;
    closest_bearing: number | null;
    min_altitude: number | null;
    max_altitude: number | null;
    max_speed: number | null;
    /** False while the aircraft is still in range. */
    closed: boolean;
    kind: VisitKind;
}

/** One day in the day strip. */
export interface HistoryDay {
    /** Local date, YYYY-MM-DD. */
    date: string;
    contact_count: number;
    aircraft_count: number;
    /** When the receiver went quiet that day, if it did; the rest of the day has no data. */
    outage_from: number | null;
}

export interface MostVisited {
    hex: string;
    registration: string | null;
    aircraft_type: string | null;
    operator: string | null;
    visits: number;
}

/** The headline numbers and records for a period. */
export interface HistorySummary {
    range: HistoryRange;
    since: number;
    until: number;
    contact_count: number;
    /** The same span just before, or for `today` the same weekday last week up to this time; null if not held. */
    previous_contact_count: number | null;
    aircraft_count: number;
    /** Aircraft seen more than once in the period. */
    repeat_aircraft_count: number;
    /** Contacts per day, oldest first; per hour so far for `today`. For the sparkline. */
    contact_series: number[];
    /** Distinct aircraft per day, oldest first; null for `today`. */
    aircraft_series: number[] | null;
    busiest_hour: number | null;
    busiest_hour_count: number;
    median_visit_minutes: number | null;
    /** Share of contacts that were overflights, 0 to 1. */
    overflight_share: number;
    records: {
        closest: HistoryContact | null;
        highest: HistoryContact | null;
        fastest: HistoryContact | null;
        longest: HistoryContact | null;
        most_visits: MostVisited | null;
    };
}

export interface HistorySeriesPoint {
    /** Start of the bucket. */
    start: number;
    count: number;
    /** Set on a day the receiver went quiet. */
    outage_from: number | null;
}

/** Contacts by hour (today) or by day (longer periods), for the column chart. */
export interface HistorySeries {
    range: HistoryRange;
    unit: 'hour' | 'day';
    points: HistorySeriesPoint[];
    /** The reference line: an average over comparable full buckets. */
    average: number;
}

export interface RankedCount {
    /** null groups the contacts with no code (private flights for operators). */
    code: string | null;
    contacts: number;
}

export interface RouteCount {
    /** The pair in either order; counted both ways. */
    airports: [string, string];
    contacts: number;
}

export interface ClosenessBand {
    min_nm: number;
    max_nm: number;
    contacts: number;
}

/** What made up a period: who flew, in what, how close, between where. */
export interface HistoryBreakdown {
    range: HistoryRange;
    contact_count: number;
    /** Top operators, most contacts first. */
    operators: RankedCount[];
    operator_count: number;
    types: RankedCount[];
    type_count: number;
    closeness: ClosenessBand[];
    routes: RouteCount[];
}

/** Average contacts for each weekday and hour over the last `days` full days. */
export interface HistoryHeatmap {
    days: number;
    /** [weekday 0 = Sunday][hour 0–23]. */
    averages: number[][];
}

export interface AircraftVisits {
    hex: string;
    /** Every retained visit by this airframe. */
    total: number;
    /** Newest first. */
    visits: HistoryContact[];
}

// -------------------------------------------------------------- Aircraft

export interface OperatorStats {
    /** null for private and training flights. */
    code: string | null;
    visits: number;
    aircraft: number;
    /** Most flown types first. */
    types: { aircraft_type: string; visits: number }[];
    top_airframe: { registration: string; visits: number } | null;
}

export interface OperatorsReport {
    range: HistoryRange;
    visit_count: number;
    /** Every operator seen, most visits first. */
    operators: OperatorStats[];
}

export interface RegularAircraft {
    hex: string;
    registration: string | null;
    aircraft_type: string | null;
    operator: string | null;
    visits: number;
    /** The route it flies most, or null for local flying. */
    usual_route: { origin: string; destination: string } | null;
    last_seen: number;
}

export interface RareType {
    aircraft_type: string;
    /** The operator that flew it most. */
    operator: string | null;
    visits: number;
    last_seen: number;
    last_origin: string | null;
    last_destination: string | null;
    last_altitude: number | null;
}
