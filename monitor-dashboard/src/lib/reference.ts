import { createContext, useContext } from 'react';
import type { AirlineInfo, AirportInfo, ReferenceData } from '../api/types';

/**
 * Names for the codes in flights and contacts. Lookups return null for a
 * code that is not on file, so every caller draws the honest fallback
 * ("Operator not on file", the plane icon) instead of an empty string.
 */
export interface Reference {
    airline: (code: string | null | undefined) => AirlineInfo | null;
    airport: (code: string | null | undefined) => AirportInfo | null;
    typeName: (code: string | null | undefined) => string | null;
}

export function makeReference(data: ReferenceData | undefined): Reference {
    return {
        airline: code => (code && data?.airlines[code]) || null,
        airport: code => (code && data?.airports[code]) || null,
        typeName: code => (code && data?.aircraft_types[code]) || null,
    };
}

export const ReferenceContext = createContext<Reference>(makeReference(undefined));

export function useReference(): Reference {
    return useContext(ReferenceContext);
}

/**
 * The operator in a callsign: "ACA871" → "ACA". Airline callsigns are an ICAO
 * designator followed by a number; anything else (a registration, a hex) has none.
 */
export function operatorOf(callsign: string | null | undefined): string | null {
    if (!callsign) return null;
    const match = /^([A-Z]{3})\d/.exec(callsign.trim().toUpperCase());
    return match ? match[1] : null;
}
