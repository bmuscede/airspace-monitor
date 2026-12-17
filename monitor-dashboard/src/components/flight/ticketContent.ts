import { createElement, Fragment } from 'react';
import type { HistoryContact } from '../../api/types';
import {
    durationParts,
    formatAltitudeRange,
    formatDegrees,
    formatLatitude,
    formatLongitude,
    formatNumber,
    formatTime,
    formatWhen,
} from '../../lib/format';
import { callsignOf, hasCallsign } from '../../lib/radar';
import { operatorOf } from '../../lib/reference';
import type { Reference } from '../../lib/reference';
import { known } from '../../types';
import type { Flight } from '../../types';
import type { TicketContent, TicketPort } from './FlightTicket';

/** Builds the flight card for a live flight or a logged visit. */

function port(code: string, reference: Reference, city?: string | null, name?: string | null): TicketPort {
    const onFile = reference.airport(code);
    return {
        code,
        city: known(city) ?? onFile?.city ?? 'Unknown',
        name: known(name) ?? onFile?.name ?? '',
    };
}

function typeLine(type: string | null, registration: string | null): string {
    return [type, registration].filter(Boolean).join(' · ');
}

/** The card for an aircraft on the scope now. */
export function liveTicket(flight: Flight, reference: Reference): TicketContent {
    const named = hasCallsign(flight);
    const operatorCode = named ? operatorOf(flight.flight) : null;
    const airline = reference.airline(operatorCode);
    const origin = known(flight.origin);
    const destination = known(flight.destination);
    const type = known(flight.type);
    const registration = known(flight.reg);
    const hasPosition = Number.isFinite(flight.lat) && Number.isFinite(flight.lon) && (flight.lat !== 0 || flight.lon !== 0);

    return {
        kicker: 'Selected Flight',
        callsign: callsignOf(flight),
        airline,
        operatorText: airline?.name ?? (named ? 'Operator not on file' : 'No callsign broadcast'),
        operatorKnown: !!airline,
        route:
            origin && destination
                ? {
                      from: port(origin, reference, flight.origin_city, flight.origin_name),
                      to: port(destination, reference, flight.destination_city, flight.destination_name),
                  }
                : null,
        noRouteHelp: named
            ? 'FlightAware has no route for this flight yet.'
            : 'FlightAware has no route for this contact, which is usual without a callsign.',
        readouts: [
            { label: 'Altitude', value: formatNumber(flight.altitude), unit: 'ft' },
            { label: 'Speed', value: String(flight.speed), unit: 'kts' },
            { label: 'Heading', value: formatDegrees(flight.heading) },
            { label: 'Range', value: flight.distance.toFixed(1), unit: 'NM' },
            { label: 'Bearing', value: formatDegrees(flight.bearing) },
            {
                label: 'Position',
                wrap: true,
                value: hasPosition
                    ? createElement(
                          Fragment,
                          null,
                          createElement('span', { className: 'ax-ticket__ll' }, formatLatitude(flight.lat)),
                          ' ',
                          createElement('span', { className: 'ax-ticket__ll' }, formatLongitude(flight.lon))
                      )
                    : '—',
            },
        ],
        typeName: reference.typeName(type) ?? type ?? 'Type not on file',
        typeLine: typeLine(type, registration) || 'Not in the aircraft database',
        hexLine: `ICAO ${flight.hex.toUpperCase()}`,
        barcodeSeed: callsignOf(flight),
    };
}

/** The card for a logged visit. `visitCount` is every visit by this airframe, when known. */
export function visitTicket(contact: HistoryContact, reference: Reference, now: number, visitCount: number | null): TicketContent {
    const airline = reference.airline(contact.operator);
    const minutes = Math.max(1, Math.round((contact.last_seen - contact.first_seen) / 60));
    const [duration, unit] = durationParts(minutes);
    const callsign = contact.flight ?? contact.hex.toUpperCase();

    return {
        kicker: formatWhen(contact.first_seen, now),
        callsign,
        airline,
        operatorText: airline?.name ?? (contact.operator ? 'Operator not on file' : 'Private or training flight'),
        operatorKnown: !!airline,
        route:
            contact.origin && contact.destination
                ? { from: port(contact.origin, reference), to: port(contact.destination, reference) }
                : null,
        noRouteHelp: contact.flight
            ? 'FlightAware had no route for this visit.'
            : 'No callsign to look up, so FlightAware had no route for this visit.',
        readouts: [
            {
                label: 'In Range',
                value: `${formatTime(contact.first_seen)}–${contact.closed ? formatTime(contact.last_seen) : 'Now'}`,
            },
            { label: contact.closed ? 'Time in Range' : 'So Far', value: duration, unit },
            { label: 'Closest', value: contact.closest_nm.toFixed(1), unit: 'NM' },
            { label: 'Bearing', value: contact.closest_bearing === null ? '—' : formatDegrees(contact.closest_bearing) },
            { label: 'Top Speed', value: contact.max_speed === null ? '—' : String(contact.max_speed), unit: 'kts' },
            { label: 'Altitude', value: formatAltitudeRange(contact.min_altitude, contact.max_altitude), unit: 'ft' },
        ],
        typeName: reference.typeName(contact.aircraft_type) ?? contact.aircraft_type ?? 'Type not on file',
        typeLine: typeLine(contact.aircraft_type, contact.registration) || 'Not in the aircraft database',
        hexLine:
            visitCount === null
                ? `ICAO ${contact.hex.toUpperCase()}`
                : `ICAO ${contact.hex.toUpperCase()} · ${visitCount} ${visitCount === 1 ? 'visit' : 'visits'}`,
        barcodeSeed: contact.hex,
    };
}
