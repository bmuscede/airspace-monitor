import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface RankItem {
    key: string;
    name: string;
    /** A code beside the name, muted: "B789", "YOW–YYZ". */
    code?: string;
    /** Bar length against the longest, 0–1. */
    share: number;
    value: string;
    tip: string;
    /** A mark before the name, for airlines. */
    mark?: ReactNode;
}

/** Ranked bars: name and code, a bar, and the figure on the right. */
export function RankList({ items, empty }: { items: readonly RankItem[]; empty: string }) {
    if (items.length === 0) return <p className="helper ax-h-muted">{empty}</p>;
    const withMarks = items.some(item => item.mark);

    return (
        <ul className={cx('ax-h-rank', !withMarks && 'ax-h-rank--plain')}>
            {items.map(item => (
                <li key={item.key} className="ax-h-rank__row" title={item.tip}>
                    {withMarks && item.mark}
                    <p className="ax-h-rank__name">
                        <span className="label">{item.name}</span>
                        {item.code && <span className="micro">{item.code}</span>}
                    </p>
                    <span className="ax-h-rank__track">
                        <span className="ax-h-rank__fill" style={{ width: `${(item.share * 100).toFixed(1)}%` }} />
                    </span>
                    <span className="readout ax-h-rank__value">{item.value}</span>
                </li>
            ))}
        </ul>
    );
}
