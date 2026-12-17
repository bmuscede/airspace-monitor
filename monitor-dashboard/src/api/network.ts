import { ApiError, assertStatus, deleteJson, getJson, postJson } from './client';
import type { NetworkLink, VisibleNetwork } from './types';
import type { WifiNetwork } from '../types';

/**
 * The Pi's network: monitor-service/controller/routes/network.py.
 * Feeds Settings > Network and the Settings overview.
 */

// --- Saved networks (wpa_supplicant.conf)

/** GET /api/wifi. Throws something the error dialog can show. */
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

/** POST /api/wifi */
export async function addWifiNetwork(ssid: string, password: string): Promise<void> {
    const data = await postJson<{ status?: string }>('/api/wifi', { ssid, password });
    assertStatus(data, ['added'], `The service could not add ${ssid}. The block was not written, so the saved networks are as they were.`);
}

/** DELETE /api/wifi/{ssid} */
export async function removeWifiNetwork(ssid: string): Promise<void> {
    const data = await deleteJson<{ status?: string }>(`/api/wifi/${encodeURIComponent(ssid)}`);
    assertStatus(data, ['removed'], `The service could not remove ${ssid}.`);
}

// --- The live link

/** GET /api/network/link: the network wlan0 is on, its signal, address and hostname. */
export function fetchNetworkLink(signal?: AbortSignal): Promise<NetworkLink> {
    return getJson<NetworkLink>('/api/network/link', { signal });
}

/** GET /api/network/scan: the networks the last scan heard, strongest first. */
export function fetchVisibleNetworks(signal?: AbortSignal): Promise<VisibleNetwork[]> {
    return getJson<VisibleNetwork[]>('/api/network/scan', { signal });
}
