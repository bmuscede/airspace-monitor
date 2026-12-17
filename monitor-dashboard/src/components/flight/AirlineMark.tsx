import { useState } from 'react';
import { Plane } from 'lucide-react';
import type { AirlineInfo } from '../../api/types';
import { cx } from '../../lib/cx';
import { Icon } from '../ui';

type MarkSize = 'ticket' | 'op' | 'rank' | 'mini';

const CLASSES: Record<MarkSize, { base: string; none: string; icon: number }> = {
    ticket: { base: 'ax-ticket__logo', none: 'ax-ticket__logo--none', icon: 28 },
    op: { base: 'ax-logo ax-h-op__logo', none: 'ax-logo--none', icon: 22 },
    rank: { base: 'ax-logo ax-h-rank__logo', none: 'ax-logo--none', icon: 16 },
    mini: { base: 'ax-logo ax-h-mini', none: 'ax-logo--none', icon: 14 },
};

interface AirlineMarkProps {
    airline: AirlineInfo | null;
    size: MarkSize;
}

/**
 * An airline's mark on a white tile (marks are drawn for paper), or the plane
 * icon when there is no airline, no mark on file, or the mark will not load.
 */
export function AirlineMark({ airline, size }: AirlineMarkProps) {
    const [failedUrl, setFailedUrl] = useState<string | null>(null);
    const classes = CLASSES[size];
    const url = airline?.logo_url ?? null;

    if (!airline || !url || failedUrl === url) {
        return (
            <span className={cx(classes.base, classes.none)}>
                <Icon icon={Plane} size={classes.icon} />
            </span>
        );
    }

    return (
        <span className={classes.base} role="img" aria-label={airline.name}>
            <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} />
        </span>
    );
}
