import { ApiError, getJson, postJson } from './client';
import type { Flight } from '../types';

/**
 * The live picture: monitor-service/controller/routes/live.py.
 *
 * Polling reads return null for a payload they cannot use, so the caller
 * keeps its last good value; actions throw an ApiError the error dialog can show.
 */

/** GET /api/flights */
export function fetchFlights(signal?: AbortSignal): Promise<Flight[] | null> {
    return getJson<unknown>('/api/flights', { signal }).then(data => (Array.isArray(data) ? (data as Flight[]) : null));
}

export interface ServiceState {
    displayMode: string;
    readsbConnected: boolean;
    systemRunning: boolean;
}

/** GET /api/state */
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

/** POST /api/mode. Resolves to the mode the service actually switched to. */
export async function setDisplayMode(mode: string): Promise<string> {
    // The backend currently blind-toggles and ignores the body, but the
    // request should still say which mode was asked for.
    const data = await postJson<{ mode?: unknown }>('/api/mode', { mode });
    if (typeof data?.mode !== 'string') {
        throw new ApiError('The service did not say which display it switched to.', { detail: JSON.stringify(data) });
    }
    return data.mode;
}
