import type { SelectHTMLAttributes } from 'react';
import { cx } from '../../lib/cx';

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
    size?: 'md' | 'sm';
    /** Values are data, so mono unless this is false. */
    mono?: boolean;
    invalid?: boolean;
    /** A signal edge, for a choice that differs from the default. */
    accent?: boolean;
}

/** A native select, dressed as a field. */
export function Select({ size = 'md', mono = true, invalid, accent, className, children, ...rest }: SelectProps) {
    return (
        <select
            className={cx(
                'am-select',
                size === 'sm' && 'am-select--sm',
                mono ? 'code' : 'body-compact',
                invalid && 'am-select--invalid',
                accent && 'am-select--accent',
                className
            )}
            aria-invalid={invalid || undefined}
            {...rest}
        >
            {children}
        </select>
    );
}
