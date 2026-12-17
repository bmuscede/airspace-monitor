import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

export interface ReadOnlyItem {
    label: string;
    /** null renders as an em dash: the service does not report this value yet. */
    value: ReactNode | null;
    /** Values are data, so mono unless this is false. */
    mono?: boolean;
}

export function ReadOnlyGrid({ items }: { items: readonly ReadOnlyItem[] }) {
    return (
        <dl className="am-rog">
            {items.map(item => (
                <div key={item.label} className="am-rog__item">
                    <dt className="am-rog__label helper">{item.label}</dt>
                    <dd
                        className={cx(
                            'am-rog__value',
                            item.mono === false ? 'body-compact' : 'code',
                            item.value == null && 'am-rog__value--empty'
                        )}
                        title={item.value == null ? 'The service does not report this yet.' : undefined}
                    >
                        {item.value ?? '—'}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
