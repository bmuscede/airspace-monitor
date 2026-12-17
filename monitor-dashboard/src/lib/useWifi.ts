import { useCallback, useEffect, useState } from 'react';
import { addWifiNetwork, fetchWifiNetworks, removeWifiNetwork } from '../api/network';
import { isAbortError } from '../api/client';
import { errorReport, useErrorDialog } from './errorDialog';
import { useToast } from './toast';
import type { WifiNetwork } from '../types';

export interface WifiController {
    networks: WifiNetwork[];
    loading: boolean;
    /** The last read failed, so the list may be stale. */
    failed: boolean;
    busy: boolean;
    reload: () => void;
    add: (ssid: string, password: string) => Promise<boolean>;
    remove: (ssid: string) => Promise<boolean>;
}

/** The saved Wi-Fi networks, and adding and forgetting them. */
export function useWifi(): WifiController {
    const { showToast } = useToast();
    const { showError } = useErrorDialog();
    const [networks, setNetworks] = useState<WifiNetwork[]>([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);

    /** Re-reads the list for a refresh, or after an add or remove; a failure here was asked for, so it is a dialog. */
    const reload = useCallback(async () => {
        setLoading(true);
        try {
            setNetworks(await fetchWifiNetworks());
            setFailed(false);
        } catch (err) {
            if (isAbortError(err)) return;
            setFailed(true);
            showError(errorReport('Wi-Fi networks could not be read', err));
        } finally {
            setLoading(false);
        }
    }, [showError]);

    // The first read happens at startup, on whatever page was opened, so a
    // failure is reported inline on the Network page rather than as a dialog
    // about a page nobody has asked for yet.
    useEffect(() => {
        const controller = new AbortController();
        fetchWifiNetworks(controller.signal)
            .then(list => {
                setNetworks(list);
                setFailed(false);
            })
            .catch(err => {
                if (isAbortError(err)) return;
                console.error(err);
                setFailed(true);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, []);

    const add = useCallback(
        async (ssid: string, password: string) => {
            setBusy(true);
            try {
                await addWifiNetwork(ssid, password);
                showToast(`${ssid} added`);
                await reload();
                return true;
            } catch (err) {
                showError(errorReport('Network not added', err));
                return false;
            } finally {
                setBusy(false);
            }
        },
        [reload, showError, showToast]
    );

    const remove = useCallback(
        async (ssid: string) => {
            setBusy(true);
            try {
                await removeWifiNetwork(ssid);
                showToast(`${ssid} forgotten`);
                await reload();
                return true;
            } catch (err) {
                showError(errorReport('Network not removed', err));
                return false;
            } finally {
                setBusy(false);
            }
        },
        [reload, showError, showToast]
    );

    return { networks, loading, failed, busy, reload: () => void reload(), add, remove };
}
