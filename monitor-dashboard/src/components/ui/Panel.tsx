import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Icon } from './Icon';
import { StatusShape } from './Status';

interface PanelProps {
    title: ReactNode;
    icon?: LucideIcon;
    /** Small right-aligned note: the config keys behind the panel, a count, a state. */
    meta?: ReactNode;
    description?: ReactNode;
    /** danger: a fault-tinted header and ■ before the title. */
    tone?: 'default' | 'danger' | 'accent';
    action?: ReactNode;
    /** No body padding, for lists and tables that run edge to edge. */
    flush?: boolean;
    className?: string;
    children?: ReactNode;
}

/** Panels sit flat on bg with a hairline. No glass, blur, glows or gradients. */
export function Panel({ title, icon, meta, description, tone = 'default', action, flush = false, className, children }: PanelProps) {
    return (
        <section className={cx('am-panel', `am-panel--${tone}`, flush && 'am-panel--flush', className)}>
            <div className="am-panel__head">
                <div className="am-panel__heading">
                    <h2 className="am-panel__title heading-3">
                        {tone === 'danger' ? (
                            <StatusShape state="fault" />
                        ) : icon ? (
                            <span className="am-panel__icon">
                                <Icon icon={icon} size={18} />
                            </span>
                        ) : null}
                        {title}
                    </h2>
                    {description && <p className="am-panel__desc helper">{description}</p>}
                </div>
                {(meta || action) && (
                    <div className="am-panel__side">
                        {meta && <span className="am-panel__meta micro">{meta}</span>}
                        {action}
                    </div>
                )}
            </div>
            <div className="am-panel__body">{children}</div>
        </section>
    );
}
