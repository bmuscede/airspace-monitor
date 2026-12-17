import { useCallback, useEffect, useState } from 'react';
import { isAbortError } from '../api/client';
import { fetchAircraftDbUpdate, startAircraftDbUpdate } from '../api/system';
import { errorReport, useErrorDialog } from './errorDialog';
import { useToast } from './toast';
import type { AircraftDbStatus } from '../types';

const POLL_MS = 2000;

export interface AircraftDbUpdateControl {
    status: AircraftDbStatus;
    /** 0 to 1 while downloading, when the service knows the size. */
    progress: number | null;
    start: () => Promise<void>;
}

/**
 * The aircraft database row on Settings > System. POST /api/update-db answers
 * as soon as the download starts, so this follows it to the end through
 * GET /api/update-db.
 */
export function useAircraftDbUpdate(): AircraftDbUpdateControl {
    const { showToast } = useToast();
    const { showError } = useErrorDialog();
    const [status, setStatus] = useState<AircraftDbStatus>('current');
    const [progress, setProgress] = useState<number | null>(null);
    const [following, setFollowing] = useState(false);

    useEffect(() => {
        if (!following) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;

        const poll = async () => {
            try {
                const update = await fetchAircraftDbUpdate(controller.signal);
                if (update.updating) {
                    setProgress(update.progress);
                    timer = setTimeout(poll, POLL_MS);
                    return;
                }
                setFollowing(false);
                setProgress(null);
                if (update.error) {
                    setStatus('failed');
                    showError({ title: 'Aircraft DB not updated', message: 'The download did not finish.', detail: update.error });
                } else {
                    setStatus('current');
                }
            } catch (err) {
                if (isAbortError(err)) return;
                // A missed poll (the service restarting, a dropped link) says
                // nothing about the download, so keep asking.
                timer = setTimeout(poll, POLL_MS);
            }
        };

        timer = setTimeout(poll, POLL_MS);
        return () => {
            controller.abort();
            clearTimeout(timer);
        };
    }, [following, showError]);

    const start = useCallback(async () => {
        setStatus('updating');
        try {
            const alreadyRunning = await startAircraftDbUpdate();
            showToast(alreadyRunning ? 'Aircraft DB update already running' : 'Aircraft DB update started', alreadyRunning ? 'info' : 'success');
            setFollowing(true);
        } catch (err) {
            setStatus('failed');
            showError(errorReport('Aircraft DB not updated', err));
        }
    }, [showError, showToast]);

    return { status, progress, start };
}
