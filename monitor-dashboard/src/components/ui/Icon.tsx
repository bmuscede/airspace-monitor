import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';

interface IconProps {
    icon: LucideIcon;
    /** 16 in buttons and inline, 20 in the nav and dialog heads, 24 in empty states. */
    size?: number;
    /** Set only when the icon carries meaning on its own; otherwise it is hidden from assistive tech. */
    title?: string;
    className?: string;
}

/** A Lucide outline drawn the system's way: stroke 1.75, currentColor. */
export function Icon({ icon: Glyph, size = 16, title, className }: IconProps) {
    return (
        <Glyph
            size={size}
            strokeWidth={1.75}
            className={cx('am-icon', className)}
            aria-hidden={title ? undefined : true}
            aria-label={title}
            role={title ? 'img' : undefined}
        />
    );
}
