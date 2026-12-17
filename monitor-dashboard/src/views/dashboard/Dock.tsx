import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Button, Icon } from '../../components/ui';

interface DockProps {
    kind: 'targets' | 'settings';
    open: boolean;
    onOpen: () => void;
    onClose: () => void;
    /** The round button the panel folds into. */
    dotIcon: LucideIcon;
    dotTitle: string;
    closeTitle: string;
    className?: string;
    /** The panel itself. */
    children: ReactNode;
}

/**
 * A panel floating on the map that folds into a round button at its top-right
 * corner, and opens back out of it.
 */
export function Dock({ kind, open, onOpen, onClose, dotIcon, dotTitle, closeTitle, className, children }: DockProps) {
    return (
        <div className={cx('ax-dock', `ax-dock--${kind}`, className)} data-state={open ? 'open' : 'closed'}>
            <div className="ax-dock__card" aria-hidden={!open || undefined} inert={!open || undefined}>
                {children}
                <div className="ax-dock__close">
                    <Button variant="ghost" size="sm" icon={X} iconOnly title={closeTitle} aria-label={closeTitle} onClick={onClose} />
                </div>
            </div>
            <button
                type="button"
                className="ax-dot"
                title={dotTitle}
                aria-label={dotTitle}
                aria-expanded={open}
                tabIndex={open ? -1 : undefined}
                onClick={onOpen}
            >
                <Icon icon={dotIcon} size={18} />
            </button>
        </div>
    );
}
