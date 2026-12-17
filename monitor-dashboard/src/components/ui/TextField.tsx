import { useId } from 'react';
import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { cx } from '../../lib/cx';
import { StatusShape } from './Status';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'width' | 'size'> {
    label?: string;
    /** Keep the label for assistive tech but do not draw it. */
    hideLabel?: boolean;
    help?: ReactNode;
    /** Blocks saving: drawn with ■ in fault. */
    error?: ReactNode;
    /** Marks the field invalid without a message under it, for dense grids that list errors elsewhere. */
    invalid?: boolean;
    /** Worth saying, not worth blocking over: drawn with ▲ in caution. */
    warning?: ReactNode;
    unit?: string;
    /** sm for numbers, md for keys and URLs. */
    width?: 'sm' | 'md' | 'full';
    /** 32px tall, for toolbars and dense rows. */
    compact?: boolean;
    /** Typed values are data, so they are mono unless this is false. */
    mono?: boolean;
    ref?: Ref<HTMLInputElement>;
}

export function TextField({
    label,
    hideLabel,
    help,
    error,
    invalid = false,
    warning,
    unit,
    width = 'md',
    compact = false,
    mono = true,
    id,
    disabled,
    className,
    ref,
    ...inputProps
}: TextFieldProps) {
    const autoId = useId();
    const fieldId = id ?? autoId;
    const msgId = `${fieldId}-msg`;
    const message = error || warning || help;

    return (
        <div
            className={cx(
                'am-field',
                `am-field--${width}`,
                compact && 'am-field--sm-height',
                (!!error || invalid) && 'am-field--invalid',
                disabled && 'am-field--disabled',
                className
            )}
        >
            {label && (
                <label htmlFor={fieldId} className={cx('am-field__label', 'label', hideLabel && 'am-visually-hidden')}>
                    {label}
                </label>
            )}
            <div className="am-field__control">
                <input
                    ref={ref}
                    id={fieldId}
                    className={cx('am-field__input', mono ? 'code' : 'body-compact')}
                    aria-invalid={error || invalid ? true : undefined}
                    aria-describedby={message ? msgId : undefined}
                    disabled={disabled}
                    {...inputProps}
                />
                {unit && <span className="am-field__unit micro">{unit}</span>}
            </div>
            {message && (
                <p
                    id={msgId}
                    className={cx(
                        'am-field__msg',
                        'helper',
                        error ? 'am-field__msg--error' : warning ? 'am-field__msg--warning' : null
                    )}
                >
                    {error ? (
                        <StatusShape state="fault" size={8} />
                    ) : warning ? (
                        <StatusShape state="caution" size={8} />
                    ) : null}
                    <span>{message}</span>
                </p>
            )}
        </div>
    );
}

interface HintProps {
    tone?: 'muted' | 'caution' | 'fault';
    id?: string;
    className?: string;
    children?: ReactNode;
}

/** A line of help, warning or error under a control that is not a TextField. */
export function Hint({ tone = 'muted', id, className, children }: HintProps) {
    if (!children) return null;
    return (
        <p id={id} className={cx('am-hint', 'helper', tone !== 'muted' && `am-hint--${tone}`, className)}>
            {tone === 'caution' && <StatusShape state="caution" size={8} />}
            {tone === 'fault' && <StatusShape state="fault" size={8} />}
            {tone === 'muted' ? children : <span>{children}</span>}
        </p>
    );
}
