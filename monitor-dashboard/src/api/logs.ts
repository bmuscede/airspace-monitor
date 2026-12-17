import { downloadFile, getJson } from './client';
import { isLogLevel } from '../types';
import type { LogEntry, LogLevel } from '../types';

/**
 * The live log: monitor-service/controller/routes/logs.py.
 * Feeds Live Logs and the download on Settings > System.
 */

/** Python's logging says WARNING and CRITICAL; the dashboard speaks WARN and ERROR. */
function normalizeLevel(level: unknown): LogLevel {
    const upper = typeof level === 'string' ? level.trim().toUpperCase() : '';
    if (upper === 'WARNING') return 'WARN';
    if (upper === 'CRITICAL' || upper === 'FATAL') return 'ERROR';
    return isLogLevel(upper) ? upper : 'INFO';
}

/** GET /api/logs: the last 200 lines, parsed. Null for a payload it cannot use. */
export function fetchLogs(signal?: AbortSignal): Promise<LogEntry[] | null> {
    return getJson<unknown>('/api/logs', { signal }).then(data => {
        if (!Array.isArray(data)) return null;
        return data
            .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
            .map((entry, index) => ({
                id: typeof entry.id === 'number' ? entry.id : index,
                timestamp: String(entry.timestamp ?? ''),
                level: normalizeLevel(entry.level),
                source: String(entry.source ?? ''),
                message: String(entry.message ?? ''),
            }));
    });
}

/** GET /api/logs/file: the whole live log, saved by the browser. */
export function downloadLogFile(): Promise<void> {
    return downloadFile('/api/logs/file', 'airspace-monitor.log');
}
