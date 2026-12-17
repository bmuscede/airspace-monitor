import { RefreshCw } from 'lucide-react';
import { describeError } from '../../api/client';
import { Button, Notice, StatusIndicator } from '../ui';

interface DataStateProps {
    /** Set when the last request failed and there is nothing older to show. */
    error: unknown;
    onRetry: () => void;
    /** What is being read, for the sentence: "the history". */
    what: string;
}

/**
 * Stands in for a panel's content until its first answer arrives, or when the
 * request failed and there is nothing to show. Later reloads happen underneath
 * the data already on screen, so this only appears once.
 */
export function DataState({ error, onRetry, what }: DataStateProps) {
    if (error) {
        return (
            <div className="flex flex-col items-start gap-4">
                <Notice tone="fault" title="Could Not Be Read">
                    The dashboard could not read {what} from the monitor service. {describeError(error).message}
                </Notice>
                <Button variant="primary" icon={RefreshCw} onClick={onRetry}>
                    Try Again
                </Button>
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-3">
            <StatusIndicator state="caution">Waiting for the Service</StatusIndicator>
            <p className="body text-ink-muted">Reading {what} from the monitor service.</p>
        </div>
    );
}

