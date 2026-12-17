import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Info, OctagonAlert, TriangleAlert } from 'lucide-react';
import { cx } from '../../lib/cx';
import { Button } from './Button';
import { Icon } from './Icon';
import { TextField } from './TextField';

/**
 * Escape closes the dialog, and focus moves into it when it opens — once. The
 * page behind keeps polling and re-rendering, so the handler is read through a
 * ref rather than re-subscribed, or focus would jump back every few seconds.
 */
function useDialogKeys(open: boolean, onEscape: () => void, focusRef: RefObject<HTMLElement | null>) {
    const escape = useRef(onEscape);
    useEffect(() => {
        escape.current = onEscape;
    });

    useEffect(() => {
        if (!open) return undefined;
        focusRef.current?.focus();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') escape.current();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, focusRef]);
}

interface ConfirmDialogProps {
    open: boolean;
    /** A sentence or question, in sentence case: "Shut down the monitor service?" */
    title: string;
    /** The consequences, concretely. */
    description: ReactNode;
    /** Repeats the action: "Shut Down", "Forget Network" — never "OK". */
    confirmLabel: string;
    cancelLabel?: string;
    destructive?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

/** Destructive dialogs open with focus on Cancel, so Enter never does the damage. */
export function ConfirmDialog({
    open,
    title,
    description,
    confirmLabel,
    cancelLabel = 'Cancel',
    destructive = false,
    onConfirm,
    onCancel,
}: ConfirmDialogProps) {
    const confirmRef = useRef<HTMLButtonElement>(null);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const ids = useId();
    useDialogKeys(open, onCancel, destructive ? cancelRef : confirmRef);

    if (!open) return null;

    return (
        <div className="am-scrim" onClick={onCancel}>
            <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={`${ids}-t`}
                aria-describedby={`${ids}-d`}
                className={cx('am-dialog', destructive && 'am-dialog--destructive')}
                onClick={event => event.stopPropagation()}
            >
                <div className="am-dialog__head">
                    <span className={destructive ? 'am-tone-fault' : 'am-tone-signal'}>
                        <Icon icon={destructive ? TriangleAlert : Info} size={20} />
                    </span>
                    <h2 id={`${ids}-t`} className="am-dialog__title heading-3">
                        {title}
                    </h2>
                </div>
                <p id={`${ids}-d`} className="am-dialog__body body">
                    {description}
                </p>
                <div className="am-dialog__foot">
                    <Button variant="ghost" onClick={onCancel} ref={cancelRef}>
                        {cancelLabel}
                    </Button>
                    <Button variant={destructive ? 'danger' : 'primary'} onClick={onConfirm} ref={confirmRef}>
                        {confirmLabel}
                    </Button>
                </div>
            </div>
        </div>
    );
}

interface ErrorDialogProps {
    /** What the person was trying to do, in sentence case: "Network not added". */
    title: string;
    /** One sentence on what went wrong. */
    message: string;
    /** The service's own response, in mono. */
    detail?: string;
    /** How many more failures are queued behind this one. */
    remaining?: number;
    onDismiss: () => void;
}

/** Failures stop and say so: a toast that expires is the wrong way to report a save that did not happen. */
export function ErrorDialog({ title, message, detail, remaining = 0, onDismiss }: ErrorDialogProps) {
    const dismissRef = useRef<HTMLButtonElement>(null);
    const ids = useId();
    useDialogKeys(true, onDismiss, dismissRef);

    return (
        <div className="am-scrim am-scrim--alert" onClick={onDismiss}>
            <div
                role="alertdialog"
                aria-modal="true"
                aria-labelledby={`${ids}-t`}
                aria-describedby={`${ids}-d`}
                className="am-dialog am-dialog--alert"
                onClick={event => event.stopPropagation()}
            >
                <div className="am-dialog__head">
                    <span className="am-tone-fault">
                        <Icon icon={OctagonAlert} size={20} />
                    </span>
                    <h2 id={`${ids}-t`} className="am-dialog__title heading-3">
                        {title}
                    </h2>
                </div>
                <div id={`${ids}-d`} className="am-dialog__body body">
                    <p className="am-dialog__msg">{message}</p>
                    {detail && <pre className="am-dialog__detail code">{detail}</pre>}
                </div>
                <div className="am-dialog__foot">
                    <span className="am-dialog__count helper">
                        {remaining > 0 ? `${remaining} more ${remaining === 1 ? 'problem' : 'problems'} to show` : ''}
                    </span>
                    <Button variant="secondary" onClick={onDismiss} ref={dismissRef}>
                        {remaining > 0 ? 'Next' : 'Dismiss'}
                    </Button>
                </div>
            </div>
        </div>
    );
}

interface PromptDialogProps {
    open: boolean;
    /** A sentence or question, in sentence case: "Show text on the flaps?" */
    title: string;
    description: ReactNode;
    /** The field's label: "Text". */
    label: string;
    placeholder?: string;
    /** Repeats the action: "Show Text", "Add Set". */
    confirmLabel: string;
    /** A reason the value cannot be used, or null when it can. */
    validate?: (value: string) => string | null;
    onConfirm: (value: string) => void;
    onCancel: () => void;
}

/** Asks for one value. Mounted fresh on each open, so it never shows the last answer. */
export function PromptDialog(props: PromptDialogProps) {
    if (!props.open) return null;
    return <PromptDialogBody {...props} />;
}

function PromptDialogBody({ title, description, label, placeholder, confirmLabel, validate, onConfirm, onCancel }: PromptDialogProps) {
    const [value, setValue] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const ids = useId();
    useDialogKeys(true, onCancel, inputRef);

    const problem = value.trim() ? (validate?.(value) ?? null) : null;
    const usable = !!value.trim() && problem === null;

    return (
        <div className="am-scrim" onClick={onCancel}>
            <form
                role="dialog"
                aria-modal="true"
                aria-labelledby={`${ids}-t`}
                aria-describedby={`${ids}-d`}
                className="am-dialog"
                onClick={event => event.stopPropagation()}
                onSubmit={event => {
                    event.preventDefault();
                    if (usable) onConfirm(value);
                }}
            >
                <div className="am-dialog__head">
                    <span className="am-tone-signal">
                        <Icon icon={Info} size={20} />
                    </span>
                    <h2 id={`${ids}-t`} className="am-dialog__title heading-3">
                        {title}
                    </h2>
                </div>
                <div id={`${ids}-d`} className="am-dialog__body body">
                    <p className="mb-4">{description}</p>
                    <TextField
                        ref={inputRef}
                        label={label}
                        width="full"
                        placeholder={placeholder}
                        value={value}
                        error={problem}
                        onChange={event => setValue(event.target.value)}
                    />
                </div>
                <div className="am-dialog__foot">
                    <Button variant="ghost" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button type="submit" variant="primary" disabled={!usable}>
                        {confirmLabel}
                    </Button>
                </div>
            </form>
        </div>
    );
}
