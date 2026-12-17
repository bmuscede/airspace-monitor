import { getJson, postJson } from './client';

/**
 * config.json: monitor-service/controller/routes/config.py.
 *
 * Both return the raw payload. lib/config.ts and lib/splitflap.ts turn the
 * nested config into the forms' shapes and back, and lib/useSettings.ts reads
 * the save reply's status and ignored keys.
 */

/** GET /api/config */
export function fetchConfig(signal?: AbortSignal): Promise<unknown> {
    return getJson<unknown>('/api/config', { signal });
}

/** POST /api/config, with dotted keys: only the keys sent are touched. */
export function updateConfig(changes: Record<string, unknown>): Promise<unknown> {
    return postJson<unknown>('/api/config', changes);
}
