import { deleteJson, getJson, postJson } from './client';
import type { DisplayTest, ModuleHealth, SerialPort, SplitFlapState } from './types';

/**
 * The split-flap's live side: monitor-service/controller/routes/splitflap.py.
 * Feeds Settings > Split-Flap. Its settings go through api/config.ts with the
 * rest of config.json; these are what config cannot express.
 */

/** GET /api/splitflap/state: connection, resolved port, firmware, last write and the flaps showing. */
export function fetchSplitFlapState(signal?: AbortSignal): Promise<SplitFlapState> {
    return getJson<SplitFlapState>('/api/splitflap/state', { signal });
}

/** GET /api/splitflap/ports: the serial ports the service can see. */
export function fetchSerialPorts(signal?: AbortSignal): Promise<SerialPort[]> {
    return getJson<SerialPort[]>('/api/splitflap/ports', { signal });
}

/** GET /api/splitflap/modules: per module, homed, re-homed or gave up. */
export function fetchModuleHealth(signal?: AbortSignal): Promise<ModuleHealth[]> {
    return getJson<ModuleHealth[]>('/api/splitflap/modules', { signal });
}

/** POST /api/splitflap/test: re-home every module, cycle every flap, or show a line of text, once. */
export async function runDisplayTest(test: DisplayTest): Promise<void> {
    await postJson<unknown>('/api/splitflap/test', test);
}

/** POST /api/splitflap/charsets: adds a character set to the config. */
export async function createCharset(name: string, flaps: string[]): Promise<void> {
    await postJson<unknown>('/api/splitflap/charsets', { name, flaps });
}

/** DELETE /api/splitflap/charsets/{name}: removes a set no flap uses. */
export async function deleteCharset(name: string): Promise<void> {
    await deleteJson<unknown>(`/api/splitflap/charsets/${encodeURIComponent(name)}`);
}

/** POST /api/splitflap/calibrate: measures the home offsets again. */
export async function runCalibration(): Promise<void> {
    await postJson<unknown>('/api/splitflap/calibrate');
}
