import { useCallback, useMemo, useState } from 'react';
import { ErrorDialog } from './ui';
import { ErrorDialogContext } from '../lib/errorDialog';
import type { ErrorReport } from '../lib/errorDialog';

/**
 * Modal errors for anything the person asked for and did not get.
 *
 * Toasts are fine for "it worked" but they expire, and on a wall-mounted
 * appliance nobody is watching the corner of the screen — a failed save has to
 * stop and say so. Reports queue rather than stack: two failures from one
 * action are two dialogs in turn, not two overlapping ones.
 *
 * Polling failures deliberately do not come through here. /api/flights going
 * quiet for one cycle is not news, and a modal every two seconds would bury
 * the page; the sidebar's service status is the signal for that.
 */
export default function ErrorDialogProvider({ children }: { children: React.ReactNode }) {
    const [queue, setQueue] = useState<ErrorReport[]>([]);

    const showError = useCallback((report: ErrorReport) => {
        setQueue(previous => {
            // The same failure raised twice (a retry, or two views reacting to
            // one dead endpoint) is one thing to tell the person about.
            const duplicate = previous.some(
                existing => existing.title === report.title && existing.message === report.message
            );
            return duplicate ? previous : [...previous, report];
        });
    }, []);

    const dismiss = useCallback(() => setQueue(previous => previous.slice(1)), []);
    const value = useMemo(() => ({ showError }), [showError]);
    const current = queue[0];

    return (
        <ErrorDialogContext.Provider value={value}>
            {children}
            {current && (
                <ErrorDialog
                    title={current.title}
                    message={current.message}
                    detail={current.detail}
                    remaining={queue.length - 1}
                    onDismiss={dismiss}
                />
            )}
        </ErrorDialogContext.Provider>
    );
}
