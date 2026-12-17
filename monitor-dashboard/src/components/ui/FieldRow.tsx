import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface FieldRowProps {
    label: ReactNode;
    help?: ReactNode;
    /** First row in a panel: no top divider. */
    first?: boolean;
    align?: 'start' | 'center';
    /** The control's id, so the name is a real <label>. */
    htmlFor?: string;
    children: ReactNode;
}

/** The name in a 240px column, the control beside it; stacks below about 540px. */
export function FieldRow({ label, help, first, align = 'start', htmlFor, children }: FieldRowProps) {
    return (
        <div className={cx('am-fieldrow', first && 'am-fieldrow--first', align === 'center' && 'am-fieldrow--center')}>
            <div className="am-fieldrow__head">
                {htmlFor ? (
                    <label htmlFor={htmlFor} className="am-fieldrow__name label">
                        {label}
                    </label>
                ) : (
                    <span className="am-fieldrow__name label">{label}</span>
                )}
                {help && <span className="am-fieldrow__help helper">{help}</span>}
            </div>
            <div className="am-fieldrow__control">{children}</div>
        </div>
    );
}
