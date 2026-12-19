import { useCallback } from 'react';
import { ApiError } from '../../api/client';
import { resolveAirport } from '../../api/reference';
import type { ResolvedAirport } from '../../api/types';
import { Hint, TextField } from '../../components/ui';
import { ICAO_AIRPORT } from '../../lib/config';
import { useApi } from '../../lib/useApi';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

type Resolution = { airport: ResolvedAirport } | { problem: string } | null;

/** The airport behind a code, or why it could not be named. Null for no code, or one that is not ICAO-shaped. */
async function resolve(icao: string, signal: AbortSignal): Promise<Resolution> {
    if (!ICAO_AIRPORT.test(icao)) return null;
    try {
        return { airport: await resolveAirport(icao, signal) };
    } catch (err) {
        // 404: FlightAware has no such airport. 503: not seen in a route, and
        // FlightAware could not be asked. Both carry a sentence worth showing.
        if (err instanceof ApiError && (err.status === 404 || err.status === 503)) {
            return { problem: err.detail ?? err.message };
        }
        throw err;
    }
}

interface HomeAirportFieldProps {
    value: string;
    error: string | undefined;
    onChange: (value: string) => void;
}

/**
 * The home airport, typed as an ICAO code and named as soon as typing stops,
 * so a slip (CYWO for CYOW) shows before it is saved.
 */
export function HomeAirportField({ value, error, onChange }: HomeAirportFieldProps) {
    const icao = useDebouncedValue(value, 400);
    const load = useCallback((signal: AbortSignal) => resolve(icao, signal), [icao]);
    const { data, loading } = useApi(load);

    // The hint sits under the row rather than inside the field, which is sized
    // for four characters and would wrap an airport name onto three lines.
    let help: string;
    let warning: string | undefined;
    if (!value) {
        help = 'None set, so History counts every visit with a route as an overflight.';
    } else if (loading || icao !== value) {
        help = `Looking up ${value}…`;
    } else if (data && 'airport' in data) {
        const { airport } = data;
        const place = [airport.name, airport.city].filter(Boolean).join(', ') || value;
        help = airport.code !== value ? `${place}. Routes call it ${airport.code}.` : `${place}.`;
    } else if (data && 'problem' in data) {
        help = '';
        warning = data.problem;
    } else {
        help = 'Could not be looked up just now.';
    }

    return (
        <>
            <TextField
                label="Home airport"
                hideLabel
                width="sm"
                placeholder="None"
                maxLength={4}
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={event => onChange(event.target.value.replace(/\s/g, '').toUpperCase())}
                error={error}
            />
            {!error && <Hint tone={warning ? 'caution' : 'muted'}>{warning ?? help}</Hint>}
        </>
    );
}
