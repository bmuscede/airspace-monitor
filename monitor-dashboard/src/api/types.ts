/**
 * Wire shapes for the service's typed endpoints. Each section mirrors a module
 * in monitor-service/controller/schemas/, which is the service's copy of the
 * same contract: change the two together. Field names are snake_case, times
 * are epoch seconds, dates are the receiver's local YYYY-MM-DD, and null means
 * "not known" rather than zero.
 */

// ------------------------------------------------------------- Reference
// controller/schemas/reference.py

export interface AirlineInfo {
    /** Display name, in the airline's own casing: "Air Canada", not "AIR CANADA". */
    name: string;
    /** A URL for the airline's mark, or null when there is none on file. */
    logo_url: string | null;
}

export interface AirportInfo {
    icao: string | null;
    iata: string | null;
    city: string | null;
    name: string | null;
}

/** An airport looked up by ICAO code, with the code contacts carry for it (IATA where there is one). */
export interface ResolvedAirport extends AirportInfo {
    code: string;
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
// controller/schemas/history.py

/** The periods the History and Aircraft pages offer. */
export type HistoryRange = 'today' | '7d' | '30d' | '90d';

/**
 * How a visit related to the field: landing at the home airport, leaving it,
 * passing over at cruise, or local flying (circuits, training, sightseeing).
 */
export type VisitKind = 'arrival' | 'departure' | 'overflight' | 'local';

/** One visit: an aircraft from first heard to last, with its operator and kind. */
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
// controller/schemas/history.py (the Aircraft page's half)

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

// ---------------------------------------------------------------- System
// controller/schemas/system.py

export interface CodeVersion {
    /** Abbreviated commit hash. */
    commit: string;
    branch: string | null;
    committed_at: number | null;
}

export interface AircraftDbInfo {
    rows: number;
    /** When the CSV in use was downloaded. */
    updated_at: number | null;
}

/** The build and housekeeping figures on Settings > System. */
export interface SystemInfo {
    version: CodeVersion | null;
    /** When this run of the service started. */
    started_at: number | null;
    aircraft_db: AircraftDbInfo | null;
    live_log_bytes: number | null;
    history_db_bytes: number | null;
}

/** Where the download POST /api/update-db started is. */
export interface AircraftDbUpdate {
    updating: boolean;
    /** 0 to 1 while downloading, when the size is known. */
    progress: number | null;
    started_at: number | null;
    finished_at: number | null;
    /** Why the last update failed, if it did. */
    error: string | null;
}

// --------------------------------------------------------------- Network
// controller/schemas/network.py

/** What the Pi is connected to right now. */
export interface NetworkLink {
    /** The interface traffic leaves by: wlan0, or eth0 on a wired Pi. */
    interface: string;
    /** The associated network, or null when not associated. */
    ssid: string | null;
    signal_dbm: number | null;
    ip_address: string | null;
    hostname: string | null;
}

/** A network the last scan heard. */
export interface VisibleNetwork {
    ssid: string;
    signal_dbm: number | null;
}

// ------------------------------------------------------------ Split-Flap
// controller/schemas/splitflap.py

/** How a calibration ended. */
export interface CalibrationResult {
    finished_at: number;
    saved: boolean;
    /** Why it was not saved, as a sentence; null when it was. */
    reason: string | null;
}

/** What the display is doing now, as opposed to how it is configured. */
export interface SplitFlapState {
    /** null while the service is not driving the display (off, or development mode). */
    connected: boolean | null;
    /** The port the service settled on, auto-detected or configured. */
    port: string | null;
    firmware: string | null;
    last_write_at: number | null;
    /** The flap tokens the modules report, row by row, or null when unknown. */
    showing: string[][] | null;
    /** True while the modules are being calibrated. */
    calibrating: boolean;
    /** The last calibration since the service started, or null. */
    last_calibration: CalibrationResult | null;
    /** True while quiet hours hold the flaps still. */
    quiet: boolean;
}

export interface SerialPort {
    device: string;
    description: string | null;
}

/**
 * homed: found home and needed no help since. rehomed: re-homed automatically
 * at least once. homing: looking for home now. gave_up: still lost after the
 * allowed re-homes. fault: sensor error, panic or disabled. unknown: no report.
 */
export type ModuleState = 'homed' | 'rehomed' | 'homing' | 'gave_up' | 'fault' | 'unknown';

export interface ModuleHealth {
    /** Position in flap order: 0 is the leftmost of the top row. */
    index: number;
    channel: number;
    state: ModuleState;
    /** Automatic re-homes since the service started. */
    rehome_count: number;
    last_rehome_at: number | null;
}

export type DisplayTest = { test: 'rehome' } | { test: 'cycle' } | { test: 'text'; text: string };

export interface DisplayTestResult {
    /** Flaps the text asked for that no module at that position carries. */
    missing: string[];
}
