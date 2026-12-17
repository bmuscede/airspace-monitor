import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Icon } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
    variant?: ButtonVariant;
    size?: 'md' | 'sm';
    icon?: LucideIcon;
    /** Only the icon is drawn; give the button an aria-label or a title. */
    iconOnly?: boolean;
    /** Spins the icon, for an action that is under way. */
    busy?: boolean;
    ref?: Ref<HTMLButtonElement>;
    children?: ReactNode;
}

/** Buttons are verbs, two or three words, in title case. */
export function Button({
    variant = 'secondary',
    size = 'md',
    icon,
    iconOnly = false,
    busy = false,
    type = 'button',
    className,
    children,
    ...rest
}: ButtonProps) {
    return (
        <button
            type={type}
            className={cx(
                'am-btn',
                'label',
                `am-btn--${variant}`,
                size === 'sm' && 'am-btn--sm',
                iconOnly && 'am-btn--icon',
                className
            )}
            {...rest}
        >
            {icon && <Icon icon={icon} className={busy ? 'animate-spin' : undefined} />}
            {!iconOnly && children != null && <span>{children}</span>}
        </button>
    );
}
