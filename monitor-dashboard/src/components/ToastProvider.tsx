import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Toast, ToastStack } from './ui';
import type { ToastTone } from './ui';
import { ToastContext } from '../lib/toast';
import type { ToastItem } from '../lib/toast';

const DISMISS_AFTER_MS = 4000;

/** Successes stack in the bottom-right corner, newest last, and go after four seconds. */
export default function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);
    const nextId = useRef(0);
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    const dismiss = useCallback((id: number) => {
        const timer = timers.current.get(id);
        if (timer) clearTimeout(timer);
        timers.current.delete(id);
        setToasts(previous => previous.filter(toast => toast.id !== id));
    }, []);

    const showToast = useCallback(
        (message: string, tone: ToastTone = 'success') => {
            const id = nextId.current++;
            setToasts(previous => [...previous, { id, message, tone }]);
            timers.current.set(id, setTimeout(() => dismiss(id), DISMISS_AFTER_MS));
        },
        [dismiss]
    );

    useEffect(() => {
        const pending = timers.current;
        return () => pending.forEach(clearTimeout);
    }, []);

    const value = useMemo(() => ({ showToast }), [showToast]);

    return (
        <ToastContext.Provider value={value}>
            {children}
            <ToastStack>
                {toasts.map(toast => (
                    <Toast key={toast.id} tone={toast.tone} onDismiss={() => dismiss(toast.id)}>
                        {toast.message}
                    </Toast>
                ))}
            </ToastStack>
        </ToastContext.Provider>
    );
}
