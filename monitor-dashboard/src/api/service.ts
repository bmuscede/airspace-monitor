import { ApiError, assertStatus, deleteJson, getJson, postJson } from '../lib/api';
import { isLogLevel } from '../types';
import type { Flight, LogEntry, LogLevel, WifiNetwork } from '../types';

/**
 * The endpoints the service already serves, typed. Polling reads return null
 * for a payload they cannot use, so the caller keeps its last good value;
 * actions throw an ApiError the error dialog can show.
 */

export function fetchFlights(signal?: AbortSignal): Promise<Flight[] | null> {
    return getJson<unknown>('/api/flights', { signal }).then(data => (Array.isArray(data) ? (data as Flight[]) : null));
}

export interface ServiceState {
    displayMode: string;
    readsbConnected: boolean;
    systemRunning: boolean;
}

export function fetchServiceState(signal?: AbortSignal): Promise<ServiceState | null> {
    return getJson<unknown>('/api/state', { signal }).then(data => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        const raw = data as Record<string, unknown>;
        return {
            displayMode: typeof raw.displayMode === 'string' && raw.displayMode ? raw.displayMode : 'E-Ink',
            readsbConnected: !!raw.readsbConnected,
            systemRunning: !!raw.systemRunning,
        };
    });
}

/** Python's logging says WARNING and CRITICAL; the dashboard speaks WARN and ERROR. */
function normalizeLevel(level: unknown): LogLevel {
    const upper = typeof level === 'string' ? level.trim().toUpperCase() : '';
    if (upper === 'WARNING') return 'WARN';
    if (upper === 'CRITICAL' || upper === 'FATAL') return 'ERROR';
    return isLogLevel(upper) ? upper : 'INFO';
}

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

/** Contacts the history database holds, or null when it cannot be read. */
export function fetchHistoryContactCount(signal?: AbortSignal): Promise<number | null> {
    return getJson<{ contact_count?: unknown }>('/api/history/stats?range=all', { signal }).then(data => {
        const count = Number(data?.contact_count);
        return Number.isFinite(count) ? count : null;
    });
}

// ------------------------------------------------------------------ Wi-Fi

/** Reads the saved networks, or throws something the error dialog can show. */
export async function fetchWifiNetworks(signal?: AbortSignal): Promise<WifiNetwork[]> {
    const data = await getJson<unknown>('/api/wifi', { signal });
    if (!Array.isArray(data)) {
        throw new ApiError('The service returned a Wi-Fi list the dashboard could not read.', {
            detail: JSON.stringify(data),
        });
    }
    return data
        .filter((n): n is { ssid: string } => !!n && typeof n === 'object' && typeof (n as { ssid?: unknown }).ssid === 'string')
        .map(n => ({ id: n.ssid, ssid: n.ssid }));
}

export async function addWifiNetwork(ssid: string, password: string): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/wifi', { ssid, password });
    assertStatus(data, ['added'], `The service could not add ${ssid}. The block was not written, so the saved networks are as they were.`);
}

export async function removeWifiNetwork(ssid: string): Promise<void> {
    const data = await deleteJson<{ status?: string }>(`/api/wifi/${encodeURIComponent(ssid)}`);
    assertStatus(data, ['removed'], `The service could not remove ${ssid}.`);
}

// ---------------------------------------------------------------- Actions

export async function pullLatestCode(): Promise<void> {
    const data = await postJson<{ status?: string; output?: string }>('/api/git-pull');
    if (data?.status !== 'success') {
        // git itself failed, and its stderr is the only useful thing to show.
        throw new ApiError('The service could not pull the latest code.', { detail: data?.output });
    }
}

/** Resolves true when an update was already running. */
export async function startAircraftDbUpdate(): Promise<boolean> {
    const data = await postJson<{ status?: string }>('/api/update-db');
    assertStatus(data, ['started', 'already_updating'], 'The service did not start the database update.');
    return data?.status === 'already_updating';
}

export async function restartService(): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/restart-service');
    assertStatus(data, ['success'], 'The service refused to restart.');
}

export async function shutdownService(): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/shutdown');
    assertStatus(data, ['shutting_down'], 'The service did not confirm the shutdown.');
}

/** Resolves to the mode the service actually switched to. */
export async function setDisplayMode(mode: string): Promise<string> {
    // The backend currently blind-toggles and ignores the body, but the
    // request should still say which mode was asked for.
    const data = await postJson<{ mode?: unknown }>('/api/mode', { mode });
    if (typeof data?.mode !== 'string') {
        throw new ApiError('The service did not say which display it switched to.', { detail: JSON.stringify(data) });
    }
    return data.mode;
}
