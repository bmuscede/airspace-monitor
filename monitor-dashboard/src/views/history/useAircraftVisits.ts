import { useCallback } from 'react';
import { fetchAircraftVisits } from '../../api/history';
import type { AircraftVisits } from '../../api/types';
import { useApi } from '../../lib/useApi';

const NONE: AircraftVisits = { hex: '', total: 0, visits: [] };

/**
 * Every retained visit by one airframe: the total for the card's stub, and the
 * most recent few for the timeline's "Other Visits" list. Null hex reads nothing.
 */
export function useAircraftVisits(hex: string | null, limit: number) {
    const load = useCallback(
        (signal: AbortSignal) => (hex ? fetchAircraftVisits(hex, limit, signal) : Promise.resolve(NONE)),
        [hex, limit]
    );
    const { data, loading } = useApi(load);
    // Only an answer for this airframe counts; a stale one would show the last aircraft's visits.
    return data && data.hex === hex && !loading ? data : null;
}
