import { useCallback, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { fetchReferenceData } from '../api/reference';
import { ReferenceContext, makeReference } from '../lib/reference';
import { useApi } from '../lib/useApi';

/** The service learns a name within a minute or so of first hearing a code; this picks it up. */
const REFRESH_MS = 5 * 60 * 1000;

/**
 * Loads the airline, airport and type names for the whole dashboard, and again
 * every few minutes. Until they arrive (or if they never do), lookups return
 * null and every page draws its fallback; nothing waits on them.
 */
export default function ReferenceProvider({ children }: { children: ReactNode }) {
    const load = useCallback((signal: AbortSignal) => fetchReferenceData(signal), []);
    const { data, reload } = useApi(load);
    useEffect(() => {
        const timer = setInterval(reload, REFRESH_MS);
        return () => clearInterval(timer);
    }, [reload]);
    const reference = useMemo(() => makeReference(data), [data]);
    return <ReferenceContext.Provider value={reference}>{children}</ReferenceContext.Provider>;
}
