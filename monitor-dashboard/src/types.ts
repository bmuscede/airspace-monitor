/**
 * One aircraft from GET /api/flights (the service's `Aircraft` model).
 * Unknown identity fields arrive as the literal "???".
 */
export interface Flight {
  hex: string;
  flight: string;
  altitude: number;
  speed: number;
  heading: number;
  lat: number;
  lon: number;
  distance: number;
  bearing: number;
  origin: string;
  destination: string;
  type: string;
  reg: string;
  /** City and airport name for the route, from the same FlightAware lookup as the codes. */
  origin_city?: string;
  origin_name?: string;
  destination_city?: string;
  destination_name?: string;
}

/** The service's placeholder for an identity field it does not know. */
export const UNKNOWN = '???';

/** A field from the service, or null when it is missing or the "???" placeholder. */
export function known(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed && trimmed !== UNKNOWN ? trimmed : null;
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export const LOG_LEVELS: readonly LogLevel[] = ['DEBUG', 'INFO', 'WARN', 'ERROR'];

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value);
}

/**
 * The Backend page as a flat form. Field names are the validation keys and the
 * input names; `CONFIG_PATHS` in lib/config.ts is the only place that knows
 * where each one lives in the service's nested config.
 */
export interface Config {
  home_lat: number;
  home_lon: number;
  max_radar_range_nm: number;
  /** ICAO code (CYOW), or '' for none. */
  home_airport: string;
  flightaware_url: string;
  flightaware_api_key: string;
  flightaware_cache_ttl: number;
  openweathermap_url: string;
  openweathermap_api_key: string;
  openweathermap_cache_ttl: number;
  history_contact_gap_seconds: number;
  history_flush_seconds: number;
  history_retention_days: number;
  display_refresh_seconds: number;
  display_hold_seconds: number;
  display_telemetry_refresh_seconds: number;
  splitflap_page_seconds: number;
  log_level: LogLevel;
}

export const NUMERIC_CONFIG_KEYS = [
  'home_lat',
  'home_lon',
  'max_radar_range_nm',
  'flightaware_cache_ttl',
  'openweathermap_cache_ttl',
  'history_contact_gap_seconds',
  'history_flush_seconds',
  'history_retention_days',
  'display_refresh_seconds',
  'display_hold_seconds',
  'display_telemetry_refresh_seconds',
  'splitflap_page_seconds',
] as const;

export type NumericConfigKey = (typeof NUMERIC_CONFIG_KEYS)[number];

export const TEXT_CONFIG_KEYS = [
  'home_airport',
  'flightaware_url',
  'flightaware_api_key',
  'openweathermap_url',
  'openweathermap_api_key',
] as const;

export type TextConfigKey = (typeof TEXT_CONFIG_KEYS)[number];

/** One flap: the character set on its spool, and the channel it is wired to. */
export interface FlapModule {
  channel: number;
  charset: string;
}

/**
 * One character set. `flaps` is in spool order — index 0 is the home flap —
 * and each entry is one flap, so a multi-character entry is a symbol flap
 * (`ACA`), not three letters.
 */
export interface FlapCharset {
  name: string;
  flaps: string[];
  /**
   * The flap shown for text this set does not carry, or null to leave the
   * choice to the service: the blank flap when the set has one, otherwise
   * the module stays where it is.
   */
  fallback: string | null;
}

export interface AutoRehomeConfig {
  enabled: boolean;
  maxAttempts: number;
  windowSeconds: number;
  backoffSeconds: number;
}

export interface CalibrationState {
  calibrated: boolean;
  calibratedAt: number;
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** A nightly window in which the flaps hold still. Mirrors `splitflap.quiet_hours`. */
export interface QuietHoursConfig {
  enabled: boolean;
  /** Local time, "HH:MM". The window may run past midnight. */
  start: string;
  end: string;
  /** The nights the window opens on: Friday's runs into Saturday morning. */
  days: Weekday[];
  /** Turn the flaps to blank as the window opens, rather than leave the last aircraft up. */
  blank: boolean;
}

/** The Split-Flap page as a form. Mirrors the `splitflap` config section. */
export interface SplitFlapConfig {
  enabled: boolean;
  /** Empty means auto-detect, which is the service's default. */
  port: string;
  /** Flaps per row, top to bottom. Always sums to `modules.length`. */
  rows: number[];
  /** Flap order: row 1 left to right, then row 2, and so on. */
  modules: FlapModule[];
  charsets: FlapCharset[];
  autoRehome: AutoRehomeConfig;
  quietHours: QuietHoursConfig;
  calibration: CalibrationState;
}

/**
 * What the shell knows about the service, the receiver and the two long
 * actions on the System page. Polling fills the first two; the actions set
 * their own.
 */
export type ServiceStatus = 'checking' | 'online' | 'offline' | 'restarting';
export type ReceiverStatus = 'checking' | 'connected' | 'disconnected' | 'unknown';
export type GitStatus = 'idle' | 'pulling' | 'updated' | 'failed';
export type AircraftDbStatus = 'current' | 'updating' | 'failed';

export interface SystemStatus {
  service: ServiceStatus;
  receiver: ReceiverStatus;
  git: GitStatus;
  aircraftDb: AircraftDbStatus;
}

export interface LogEntry {
  id: number;
  timestamp: string;
  level: LogLevel;
  message: string;
  source: string;
}

export interface WifiNetwork {
  id: string;
  ssid: string;
}
