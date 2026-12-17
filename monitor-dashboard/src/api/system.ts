import { ApiError, assertStatus, getJson, postJson } from './client';
import type { AircraftDbUpdate, SystemInfo } from './types';

/**
 * The appliance: monitor-service/controller/routes/system.py.
 * Feeds Settings > System, the Settings overview and the actions in App.tsx.
 */

/** GET /api/system/info: code version, start time, the aircraft CSV in use, log and database sizes. */
export function fetchSystemInfo(signal?: AbortSignal): Promise<SystemInfo> {
    return getJson<SystemInfo>('/api/system/info', { signal });
}

/** POST /api/git-pull */
export async function pullLatestCode(): Promise<void> {
    const data = await postJson<{ status?: string; output?: string }>('/api/git-pull');
    if (data?.status !== 'success') {
        // git itself failed, and its stderr is the only useful thing to show.
        throw new ApiError('The service could not pull the latest code.', { detail: data?.output });
    }
}

/** POST /api/update-db. Resolves true when an update was already running. */
export async function startAircraftDbUpdate(): Promise<boolean> {
    const data = await postJson<{ status?: string }>('/api/update-db');
    assertStatus(data, ['started', 'already_updating'], 'The service did not start the database update.');
    return data?.status === 'already_updating';
}

/** GET /api/update-db: progress of the download POST /api/update-db started. */
export function fetchAircraftDbUpdate(signal?: AbortSignal): Promise<AircraftDbUpdate> {
    return getJson<AircraftDbUpdate>('/api/update-db', { signal });
}

/** POST /api/restart-service */
export async function restartService(): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/restart-service');
    assertStatus(data, ['success'], 'The service refused to restart.');
}

/** POST /api/shutdown */
export async function shutdownService(): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/shutdown');
    assertStatus(data, ['shutting_down'], 'The service did not confirm the shutdown.');
}
