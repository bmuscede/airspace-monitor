import { getJson } from './client';
import type { ReferenceData } from './types';

/**
 * Names behind the codes: monitor-service/controller/routes/reference.py.
 * Read once at startup by components/ReferenceProvider.tsx.
 *
 * The airline logo route (GET /api/airlines/{icao}/logo) is never called from
 * here: the service hands out each airline's logo_url in the reference data,
 * and components/flight/AirlineMark.tsx loads it as an image.
 */

/** GET /api/reference */
export function fetchReferenceData(signal?: AbortSignal): Promise<ReferenceData> {
    return getJson<ReferenceData>('/api/reference', { signal });
}
