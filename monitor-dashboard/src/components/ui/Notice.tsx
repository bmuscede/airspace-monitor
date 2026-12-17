import type { ReactNode } from 'react';
import { Info, OctagonAlert, TriangleAlert, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Icon } from './Icon';

type NoticeTone = 'info' | 'caution' | 'fault';

const NOTICE_ICON: Record<NoticeTone | 'stub', LucideIcon> = {
    info: Info,
    caution: TriangleAlert,
    fault: OctagonAlert,
    stub: Wrench,
};

interface NoticeProps {
    tone?: NoticeTone;
    /**
     * Marks something the service does not do yet. A control beside a stub is
     * either disabled or answers with the service's "not yet" error, so the
     * page never offers an action that silently does nothing.
     */
    stub?: boolean;
    title?: string;
    icon?: LucideIcon;
    children: ReactNode;
}

export function Notice({ tone = 'info', stub = false, title, icon, children }: NoticeProps) {
    const resolved: NoticeTone = stub ? 'caution' : tone;
    return (
        <div className={cx('am-notice', `am-notice--${resolved}`)} role={resolved === 'fault' ? 'alert' : undefined}>
            <span className={cx('am-notice__icon', `am-tone-${resolved}`)}>
                <Icon icon={icon ?? NOTICE_ICON[stub ? 'stub' : resolved]} />
            </span>
            <div className="am-notice__text">
                {(title || stub) && <span className="am-notice__title label">{title ?? 'Not in the Service Yet'}</span>}
                <div className="am-notice__body body-compact">{children}</div>
            </div>
        </div>
    );
}
