import { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { fetchReferenceData } from '../api/reference';
import { ReferenceContext, makeReference } from '../lib/reference';
import { useApi } from '../lib/useApi';

/**
 * Loads the airline, airport and type names once for the whole dashboard.
 * Until they arrive (or if they never do), lookups return null and every page
 * draws its fallback; nothing waits on them.
 */
export default function ReferenceProvider({ children }: { children: ReactNode }) {
    const load = useCallback((signal: AbortSignal) => fetchReferenceData(signal), []);
    const { data } = useApi(load);
    const reference = useMemo(() => makeReference(data), [data]);
    return <ReferenceContext.Provider value={reference}>{children}</ReferenceContext.Provider>;
}
