import { createContext, useContext } from 'react';
import type { ToastTone } from '../components/ui';

export interface ToastItem {
    id: number;
    message: string;
    tone: ToastTone;
}

export interface ToastContextValue {
    /**
     * Past tense, no full stop: "Changes saved". `info` is for a request that
     * changed nothing because it was already under way. Failures never toast.
     */
    showToast: (message: string, tone?: ToastTone) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
    const context = useContext(ToastContext);
    if (!context) throw new Error('useToast must be used within a ToastProvider.');
    return context;
}
