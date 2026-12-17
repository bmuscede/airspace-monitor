/**
 * How numbers, times and places are written. Units follow the design system:
 * NM, ft with thousands separators, kts, a space between number and unit in
 * text. Times are the receiver's local time, 24-hour.
 */

const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 34000 → "34,000". */
export function formatNumber(value: number): string {
    return Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '—';
}

/** A compass direction as three digits: 95 → "095°". */
export function formatDegrees(value: number): string {
    if (!Number.isFinite(value)) return '—';
    return `${String(((Math.round(value) % 360) + 360) % 360).padStart(3, '0')}°`;
}

/** 45.3225 → "45.32° N". */
export function formatLatitude(value: number): string {
    return `${Math.abs(value).toFixed(2)}° ${value >= 0 ? 'N' : 'S'}`;
}

export function formatLongitude(value: number): string {
    return `${Math.abs(value).toFixed(2)}° ${value >= 0 ? 'E' : 'W'}`;
}

/** Minutes after midnight as "07:05". */
export function formatClock(minutes: number): string {
    if (minutes >= 1440) return '24:00';
    return `${pad2(Math.floor(minutes / 60) % 24)}:${pad2(Math.floor(minutes % 60))}`;
}

/** Epoch seconds as local "07:05". */
export function formatTime(epochSeconds: number): string {
    const date = new Date(epochSeconds * 1000);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Whole local days between an instant and now: 0 today, 1 yesterday. */
export function daysAgo(epochSeconds: number, now: number): number {
    const then = new Date(epochSeconds * 1000);
    then.setHours(0, 0, 0, 0);
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    return Math.round((today.getTime() - then.getTime()) / 864e5);
}

/** "Mon 14 Dec". */
export function formatDayShort(epochSeconds: number): string {
    const date = new Date(epochSeconds * 1000);
    return `${WEEKDAYS_SHORT[date.getDay()]} ${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
}

/** "Today", "Yesterday", else "Mon 14 Dec". */
export function formatDayRelative(epochSeconds: number, now: number): string {
    const ago = daysAgo(epochSeconds, now);
    if (ago === 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    return formatDayShort(epochSeconds);
}

/** "Today, 07:05", "Yesterday, 19:55", "Mon 14 Dec, 00:40". */
export function formatWhen(epochSeconds: number, now: number): string {
    return `${formatDayRelative(epochSeconds, now)}, ${formatTime(epochSeconds)}`;
}

/** "Today, Wednesday 16 December" or "Tuesday 15 December". */
export function formatDayLong(epochSeconds: number, now: number): string {
    const date = new Date(epochSeconds * 1000);
    const text = `${WEEKDAYS_LONG[date.getDay()]} ${date.getDate()} ${MONTHS_LONG[date.getMonth()]}`;
    return daysAgo(epochSeconds, now) === 0 ? `Today, ${text}` : text;
}

/** "Wednesday" for a weekday index (0 = Sunday). */
export function weekdayName(index: number, short = false): string {
    return (short ? WEEKDAYS_SHORT : WEEKDAYS_LONG)[index] ?? '';
}

export function monthShort(index: number): string {
    return MONTHS_SHORT[index] ?? '';
}

/** A duration in minutes, split into number and unit: 42 → ["42", "min"], 65 → ["1 h 05", "min"]. */
export function durationParts(minutes: number): [string, string] {
    const whole = Math.max(0, Math.round(minutes));
    if (whole < 60) return [String(whole), 'min'];
    return [`${Math.floor(whole / 60)} h ${pad2(whole % 60)}`, 'min'];
}

/** "3,000" or "3,000–6,500" for a visit's altitude envelope, in ft. */
export function formatAltitudeRange(min: number | null, max: number | null): string {
    if (max === null && min === null) return '—';
    if (min === null || max === null || min === max) return formatNumber((max ?? min) as number);
    return `${formatNumber(min)}–${formatNumber(max)}`;
}

/** A local date as YYYY-MM-DD, the History endpoints' day key. */
export function isoDate(epochMs: number): string {
    const date = new Date(epochMs);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Epoch seconds of local midnight for a YYYY-MM-DD. */
export function midnightOfDate(date: string): number {
    const [y, m, d] = date.split('-').map(Number);
    return Math.floor(new Date(y, m - 1, d).getTime() / 1000);
}

/** 3600 → "1 h", 90 → "1.5 min", 20 → "20 s". */
export function describeSeconds(value: number): string {
    if (!Number.isFinite(value) || value < 0) return '';
    if (value < 60) return `${value} s`;
    const trim = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
    if (value < 3600) return `${trim(value / 60)} min`;
    return `${trim(value / 3600)} h`;
}

/** A percentage of a whole, rounded: 0 when there is no whole. */
export function percent(part: number, whole: number): number {
    return whole ? Math.round((part / whole) * 100) : 0;
}

/** 1536 → "1.5 KB", 48_234_496 → "46 MB". */
export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${unit === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Time since an instant, coarsely: "3 d 4 h", "5 h 12 min", "8 min". `now` is in ms. */
export function formatUptime(sinceSeconds: number, now: number): string {
    const minutes = Math.max(0, Math.floor((now / 1000 - sinceSeconds) / 60));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `${days} d ${hours} h`;
    if (hours > 0) return `${hours} h ${minutes % 60} min`;
    return `${minutes} min`;
}
