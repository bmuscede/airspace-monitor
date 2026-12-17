import type { ReactNode } from 'react';
import { Radar } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Icon } from './Icon';

interface EmptyStateProps {
    icon?: LucideIcon;
    /** Title case: "No Aircraft in Range". */
    title: string;
    /** What normally fills the space, and when. */
    children?: ReactNode;
    action?: ReactNode;
}

/** Empty is information: say what normally fills the space and when. */
export function EmptyState({ icon = Radar, title, children, action }: EmptyStateProps) {
    return (
        <div className="am-empty">
            <span className="am-empty__icon">
                <Icon icon={icon} size={24} />
            </span>
            <p className="am-empty__title label">{title}</p>
            {children && <p className="am-empty__desc helper">{children}</p>}
            {action && <div className="am-empty__action">{action}</div>}
        </div>
    );
}
