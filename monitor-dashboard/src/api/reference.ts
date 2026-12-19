import { getJson } from './client';
import type { ReferenceData, ResolvedAirport } from './types';

/**
 * Names behind the codes: monitor-service/controller/routes/reference.py.
 * Read by components/ReferenceProvider.tsx at startup and every few minutes
 * after, since the service learns names as aircraft come by.
 *
 * The airline logo route (GET /api/airlines/{icao}/logo) is never called from
 * here: the service hands out each airline's logo_url in the reference data,
 * and components/flight/AirlineMark.tsx loads it as an image.
 */

/** GET /api/reference */
export function fetchReferenceData(signal?: AbortSignal): Promise<ReferenceData> {
    return getJson<ReferenceData>('/api/reference', { signal });
}

/**
 * GET /api/reference/airports/{icao}: an airport by ICAO code, for the home
 * airport setting. 404 when FlightAware does not know it, 503 when the service
 * has not seen it and could not ask.
 */
export function resolveAirport(icao: string, signal?: AbortSignal): Promise<ResolvedAirport> {
    return getJson<ResolvedAirport>(`/api/reference/airports/${encodeURIComponent(icao)}`, { signal });
}
