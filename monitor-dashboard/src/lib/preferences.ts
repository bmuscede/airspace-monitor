import { useCallback, useEffect, useState } from 'react';

/**
 * Per-browser preferences: the theme, the collapsed rail, and the dashboard's
 * Map and Display settings. They are about this screen, not the appliance,
 * so they live in localStorage rather than config.json.
 *
 * Storage can be missing or throw (private windows, a full quota, a kiosk
 * profile), so every read and write is guarded and falls back to the default.
 */

const PREFIX = 'airspace.';

function read<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
    try {
        const raw = window.localStorage.getItem(PREFIX + key);
        if (raw === null) return fallback;
        const parsed: unknown = JSON.parse(raw);
        return isValid(parsed) ? parsed : fallback;
    } catch {
        return fallback;
    }
}

function write(key: string, value: unknown): void {
    try {
        window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
        /* Not persisted; the choice still holds for this visit. */
    }
}

/** useState that survives a reload. `isValid` rejects stale or hand-edited values. */
export function usePersistentState<T>(
    key: string,
    fallback: T,
    isValid: (value: unknown) => value is T
): [T, (next: T) => void] {
    const [value, setValue] = useState<T>(() => read(key, fallback, isValid));

    const update = useCallback(
        (next: T) => {
            setValue(next);
            write(key, next);
        },
        [key]
    );

    return [value, update];
}

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export function oneOf<T extends string>(options: readonly T[]) {
    return (value: unknown): value is T => typeof value === 'string' && (options as readonly string[]).includes(value);
}

export const THEMES = ['dark', 'light'] as const;
export type Theme = (typeof THEMES)[number];

/** Dark is the default: the dashboard is often glanced at in a dim room. */
export function useTheme(): [Theme, (theme: Theme) => void] {
    // The key matches the inline script in index.html, which applies it before first paint.
    const [theme, setTheme] = usePersistentState<Theme>('theme', 'dark', oneOf(THEMES));

    useEffect(() => {
        document.documentElement.dataset.theme = theme;
    }, [theme]);

    return [theme, setTheme];
}
