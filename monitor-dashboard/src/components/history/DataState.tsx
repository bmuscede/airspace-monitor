import { RefreshCw } from 'lucide-react';
import { HISTORY_IS_SAMPLE } from '../../api/history';
import { describeError } from '../../lib/api';
import { Button, Notice, StatusIndicator, Tag } from '../ui';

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

/** Marks a page whose figures come from the dummy handler rather than the receiver. */
export function SampleDataTag() {
    if (!HISTORY_IS_SAMPLE) return null;
    return (
        <Tag tone="caution" shape="caution" title="The service has no endpoint for these figures yet, so this page shows generated sample data.">
            Sample Data
        </Tag>
    );
}
