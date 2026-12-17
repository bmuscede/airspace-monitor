import { useCallback, useEffect, useState } from 'react';
import { isAbortError } from '../api/client';

export type Loader<T> = (signal: AbortSignal) => Promise<T>;

export interface ApiState<T> {
    /** The latest answer. Kept while a new request is in flight, so a page never blanks. */
    data: T | undefined;
    error: unknown;
    /** True until the current loader has answered. */
    loading: boolean;
    reload: () => void;
}

interface Settled<T> {
    loader: Loader<T> | null;
    token: number;
    data: T | undefined;
    error: unknown;
}

/**
 * Runs `load` and holds its answer. Pass a memoized loader (useCallback):
 * a new loader is a new request, and the previous one is aborted.
 */
export function useApi<T>(load: Loader<T>): ApiState<T> {
    const [token, setToken] = useState(0);
    const [settled, setSettled] = useState<Settled<T>>({ loader: null, token: 0, data: undefined, error: undefined });

    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal).then(
            data => setSettled({ loader: load, token, data, error: undefined }),
            error => {
                if (isAbortError(error)) return;
                console.error(error);
                setSettled(previous => ({ loader: load, token, data: previous.data, error }));
            }
        );
        return () => controller.abort();
    }, [load, token]);

    const reload = useCallback(() => setToken(previous => previous + 1), []);

    return {
        data: settled.data,
        error: settled.error,
        loading: settled.loader !== load || settled.token !== token,
        reload,
    };
}
