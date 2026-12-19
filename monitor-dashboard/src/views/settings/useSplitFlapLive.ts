import { useCallback, useEffect, useRef } from 'react';
import { isAbortError } from '../../api/client';
import { fetchModuleHealth, fetchSerialPorts, fetchSplitFlapState, runCalibration } from '../../api/splitflap';
import type { ModuleHealth, SerialPort, SplitFlapState } from '../../api/types';
import { useErrorDialog } from '../../lib/errorDialog';
import { useToast } from '../../lib/toast';
import { useApi } from '../../lib/useApi';

const POLL_MS = 5000;

export interface SplitFlapLive {
    /** What the display is doing now; undefined until the first answer. */
    state: SplitFlapState | undefined;
    health: ModuleHealth[];
    ports: SerialPort[];
    /** Asks for the state and module health again now, after an action. */
    refresh: () => void;
    /** Starts calibration and follows it to the end, which can take a minute or more. */
    calibrate: () => Promise<void>;
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener(
            'abort',
            () => {
                clearTimeout(timer);
                resolve();
            },
            { once: true }
        );
    });
}

/**
 * The split-flap's live side for Settings > Split-Flap: GET /api/splitflap/state
 * and /modules every few seconds while the page is open, and the serial ports
 * once.
 *
 * Calibration answers as soon as it starts, so `calibrate` follows the state
 * until `last_calibration` changes and says how it ended: a toast and a config
 * reload (for the new date) when the offsets were saved, the service's reason
 * in the error dialog when they were not. Runs are told apart by the service's
 * own timestamps, so a Pi clock that disagrees with the browser's does not
 * matter.
 */
export function useSplitFlapLive(onCalibrated: () => void): SplitFlapLive {
    const { showToast } = useToast();
    const { showError } = useErrorDialog();

    const loadState = useCallback((signal: AbortSignal) => fetchSplitFlapState(signal), []);
    const loadHealth = useCallback((signal: AbortSignal) => fetchModuleHealth(signal), []);
    const loadPorts = useCallback((signal: AbortSignal) => fetchSerialPorts(signal), []);
    const stateApi = useApi(loadState);
    const healthApi = useApi(loadHealth);
    const ports = useApi(loadPorts).data ?? [];

    const { reload: reloadState } = stateApi;
    const { reload: reloadHealth } = healthApi;
    const refresh = useCallback(() => {
        reloadState();
        reloadHealth();
    }, [reloadState, reloadHealth]);

    useEffect(() => {
        const timer = setInterval(refresh, POLL_MS);
        return () => clearInterval(timer);
    }, [refresh]);

    // The calibration being followed, so leaving the page stops following it.
    const following = useRef<AbortController | null>(null);
    useEffect(() => () => following.current?.abort(), []);

    const state = stateApi.data;
    const previous = state?.last_calibration?.finished_at ?? 0;

    const calibrate = useCallback(async () => {
        await runCalibration();
        refresh();

        following.current?.abort();
        const controller = new AbortController();
        following.current = controller;

        void (async () => {
            while (!controller.signal.aborted) {
                await pause(POLL_MS, controller.signal);
                if (controller.signal.aborted) return;
                try {
                    const now = await fetchSplitFlapState(controller.signal);
                    const result = now.last_calibration;
                    if (now.calibrating || !result || result.finished_at <= previous) continue;
                    refresh();
                    if (result.saved) {
                        showToast('Calibration saved');
                        onCalibrated();
                    } else {
                        showError({ title: 'Calibration not saved', message: result.reason ?? 'The service did not say why.' });
                    }
                    return;
                } catch (err) {
                    if (isAbortError(err)) return;
                    // A missed poll says nothing about the calibration; keep asking.
                }
            }
        })();
    }, [previous, refresh, showToast, showError, onCalibrated]);

    return { state, health: healthApi.data ?? [], ports, refresh, calibrate };
}
