import { respond } from '../mocks/latency';
import { SAMPLE_REFERENCE } from '../mocks/referenceData';
import type { ReferenceData } from './types';

/** True while the lookups below come from the dummy handler rather than the service. */
export const REFERENCE_IS_SAMPLE = true;

/**
 * Names for the codes in flights and contacts: airline designators, airports
 * and aircraft types, plus each airline's mark.
 */
export function fetchReferenceData(signal?: AbortSignal): Promise<ReferenceData> {
    // TODO: API call to fetch the reference lookups (airline names and logo URLs, airport cities and names, aircraft type names) required.
    // Proposed: GET /api/reference -> ReferenceData, built from data/aircraft_colours.csv, the
    // aircraft database and an airport table; plus GET /api/airlines/{icao}/logo serving data/logos/{icao}.png.
    return respond(() => SAMPLE_REFERENCE, signal);
}
