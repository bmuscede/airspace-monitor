import type { ReactNode } from 'react';
import { CircleCheck, CircleX, Info, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from './Button';
import { Icon } from './Icon';

export type ToastTone = 'success' | 'info' | 'error';

const TOAST_ICON: Record<ToastTone, [LucideIcon, string]> = {
    success: [CircleCheck, 'am-tone-signal'],
    info: [Info, 'am-tone-info'],
    error: [CircleX, 'am-tone-fault'],
};

interface ToastProps {
    tone?: ToastTone;
    onDismiss?: () => void;
    children: ReactNode;
}

/** Past tense, no full stop: "Changes saved". Failures never toast; they open the error dialog. */
export function Toast({ tone = 'success', onDismiss, children }: ToastProps) {
    const [glyph, toneClass] = TOAST_ICON[tone];
    return (
        <div className="am-toast body-compact">
            <span className={toneClass}>
                <Icon icon={glyph} size={18} />
            </span>
            <span className="am-toast__msg">{children}</span>
            {onDismiss && (
                <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Dismiss notification" onClick={onDismiss} />
            )}
        </div>
    );
}

export function ToastStack({ children }: { children: ReactNode }) {
    return (
        <div className="am-toast-stack" role="status" aria-live="polite">
            {children}
        </div>
    );
}
