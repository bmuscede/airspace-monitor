import { useCallback, useMemo, useState } from 'react';
import { ChevronDown, Clock, Download, Search } from 'lucide-react';
import { fetchDayContacts, fetchHistoryDays } from '../../api/history';
import type { HistoryContact, VisitKind } from '../../api/types';
import { AirlineMark } from '../../components/flight/AirlineMark';
import { FlightTicket } from '../../components/flight/FlightTicket';
import { visitTicket } from '../../components/flight/ticketContent';
import { DataState } from '../../components/history/DataState';
import { DayStrip } from '../../components/history/DayStrip';
import { Button, EmptyState, Icon, PageHeader, Panel, SegmentedControl, Tag, TextField } from '../../components/ui';
import { cx } from '../../lib/cx';
import { durationParts, formatAltitudeRange, formatDayLong, formatTime, isoDate, midnightOfDate } from '../../lib/format';
import { useReference } from '../../lib/reference';
import type { Reference } from '../../lib/reference';
import { useApi } from '../../lib/useApi';
import { useNow } from '../../lib/useNow';
import { useToast } from '../../lib/toast';
import { VISIT_KIND_ICON, VISIT_KIND_LABEL } from '../../lib/visitKind';
import { defaultVisit, resolvePick, visitKey } from './pickVisit';
import type { VisitPick } from './pickVisit';
import { useAircraftVisits } from './useAircraftVisits';

const STRIP_DAYS = 14;
const KIND_FILTERS = ['All', 'Arriving', 'Leaving', 'Passing Over', 'Local'] as const;
type KindFilter = (typeof KIND_FILTERS)[number];
const FILTER_KIND: Record<Exclude<KindFilter, 'All'>, VisitKind> = {
    Arriving: 'arrival',
    Leaving: 'departure',
    'Passing Over': 'overflight',
    Local: 'local',
};
type SortKey = 'seen' | 'closest' | 'duration';

const minutesOf = (contact: HistoryContact) => Math.max(1, Math.round((contact.last_seen - contact.first_seen) / 60));
const callsignOf = (contact: HistoryContact) => contact.flight ?? contact.hex.toUpperCase();

function operatorLabel(contact: HistoryContact, reference: Reference): string {
    if (contact.operator === null) return contact.flight ? 'Private' : 'No callsign';
    return reference.airline(contact.operator)?.name ?? contact.operator;
}

/** The day's visits as CSV, one row per visit, for a spreadsheet. */
function toCsv(contacts: readonly HistoryContact[]): string {
    const header = ['first_seen', 'last_seen', 'callsign', 'hex', 'registration', 'type', 'operator', 'origin', 'destination', 'kind', 'closest_nm', 'min_altitude_ft', 'max_altitude_ft', 'max_speed_kts'];
    const cell = (value: string | number | null) => {
        const text = value === null ? '' : String(value);
        return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const rows = contacts.map(c =>
        [
            new Date(c.first_seen * 1000).toISOString(),
            c.closed ? new Date(c.last_seen * 1000).toISOString() : '',
            c.flight,
            c.hex,
            c.registration,
            c.aircraft_type,
            c.operator,
            c.origin,
            c.destination,
            c.kind,
            c.closest_nm,
            c.min_altitude,
            c.max_altitude,
            c.max_speed,
        ].map(cell).join(',')
    );
    return `${[header.join(','), ...rows].join('\n')}\n`;
}

/** History / Logbook: one day's visits as a table, with the picked visit's card under it. */
export default function LogbookView() {
    const reference = useReference();
    const { showToast } = useToast();
    const now = useNow();
    const today = isoDate(now);

    const [date, setDate] = useState(today);
    const [pick, setPick] = useState<VisitPick | null>(null);
    const [query, setQuery] = useState('');
    const [kind, setKind] = useState<KindFilter>('All');
    const [sort, setSort] = useState<SortKey>('seen');

    const loadDays = useCallback((signal: AbortSignal) => fetchHistoryDays(STRIP_DAYS, signal), []);
    const loadContacts = useCallback((signal: AbortSignal) => fetchDayContacts(date, signal), [date]);
    const days = useApi(loadDays);
    const day = useApi(loadContacts);
    const contacts = useMemo(() => (day.loading ? [] : day.data ?? []), [day.loading, day.data]);

    const rows = useMemo(() => {
        const q = query.trim().toUpperCase();
        const shown = contacts.filter(contact => {
            if (kind !== 'All' && contact.kind !== FILTER_KIND[kind]) return false;
            if (!q) return true;
            return [
                callsignOf(contact),
                contact.registration ?? '',
                contact.aircraft_type ?? '',
                contact.origin ?? '',
                contact.destination ?? '',
                operatorLabel(contact, reference),
            ].some(field => field.toUpperCase().includes(q));
        });
        const compare = {
            seen: (a: HistoryContact, b: HistoryContact) => b.first_seen - a.first_seen,
            closest: (a: HistoryContact, b: HistoryContact) => a.closest_nm - b.closest_nm,
            duration: (a: HistoryContact, b: HistoryContact) => minutesOf(b) - minutesOf(a),
        }[sort];
        return [...shown].sort(compare);
    }, [contacts, query, kind, sort, reference]);

    const selected = resolvePick(pick, date, contacts, () => defaultVisit(contacts, reference));
    const visits = useAircraftVisits(selected?.hex ?? null, 1);
    const aircraftCount = new Set(contacts.map(contact => contact.hex)).size;
    const midnight = midnightOfDate(date);

    const exportDay = () => {
        const url = URL.createObjectURL(new Blob([toCsv(contacts)], { type: 'text/csv' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `airspace-visits-${date}.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        showToast('Day exported');
    };

    const sortButton = (key: SortKey, label: string, title: string) => (
        <button type="button" className="ax-h-sort" aria-pressed={sort === key} title={title} onClick={() => setSort(key)}>
            {label} <Icon icon={ChevronDown} size={12} />
        </button>
    );

    return (
        <>
            <PageHeader breadcrumb={['History', 'Logbook']} title="Logbook">
                <Button icon={Download} title="Save this day’s visits as a CSV file" onClick={exportDay} disabled={contacts.length === 0}>
                    Export Day
                </Button>
            </PageHeader>

            <div className="ax-h-fill">
                <DayStrip
                    days={days.data}
                    selected={date}
                    now={now}
                    onPick={next => {
                        setDate(next);
                        setPick(null);
                    }}
                />

                <div className="ax-grow">
                    <div className="ax-h-logwrap">
                        <div className="ax-grow">
                            <Panel
                                title={formatDayLong(midnight, now)}
                                icon={Clock}
                                meta={
                                    day.loading
                                        ? 'Reading…'
                                        : `${contacts.length} contacts · ${aircraftCount} aircraft${date === today ? ' · so far' : ''}`
                                }
                                flush
                            >
                                <div className="ax-h-pane">
                                    <div className="ax-logbar">
                                        <div className="ax-search">
                                            <span className="ax-search__icon">
                                                <Icon icon={Search} />
                                            </span>
                                            <TextField
                                                label="Search the logbook"
                                                hideLabel
                                                width="full"
                                                type="search"
                                                placeholder="Callsign, registration, type or airport"
                                                value={query}
                                                onChange={event => setQuery(event.target.value)}
                                            />
                                        </div>
                                        <SegmentedControl label="Kind of visit" size="sm" options={KIND_FILTERS} value={kind} onChange={setKind} />
                                    </div>

                                    {day.data === undefined || day.error ? (
                                        <div className="ax-h-empty p-6">
                                            <DataState error={day.error} onRetry={day.reload} what="this day's visits" />
                                        </div>
                                    ) : (
                                        <div className="ax-h-tablebox">
                                            <table className="ax-h-table">
                                                <thead>
                                                    <tr>
                                                        <th scope="col" className="eyebrow" style={{ width: '8%' }}>
                                                            {sortButton('seen', 'Seen', 'Sort by time, newest first')}
                                                        </th>
                                                        <th scope="col" className="eyebrow" style={{ width: '18%' }}>Flight</th>
                                                        <th scope="col" className="eyebrow" style={{ width: '8%' }}>Type</th>
                                                        <th scope="col" className="eyebrow" style={{ width: '12%' }}>Registration</th>
                                                        <th scope="col" className="eyebrow" style={{ width: '11%' }}>Route</th>
                                                        <th scope="col" className="eyebrow" style={{ width: '13%' }}>Visit</th>
                                                        <th scope="col" className="eyebrow ax-h-num" style={{ width: '9%' }}>
                                                            {sortButton('closest', 'Closest', 'Sort by closest approach')}
                                                        </th>
                                                        <th scope="col" className="eyebrow ax-h-num" style={{ width: '11%' }}>Altitude</th>
                                                        <th scope="col" className="eyebrow ax-h-num" style={{ width: '10%' }}>
                                                            {sortButton('duration', 'In Range', 'Sort by time in range, longest first')}
                                                        </th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {rows.map(contact => (
                                                        <LogbookRow
                                                            key={visitKey(contact)}
                                                            contact={contact}
                                                            selected={!!selected && visitKey(contact) === visitKey(selected)}
                                                            onPick={() => setPick({ date, key: visitKey(contact) })}
                                                        />
                                                    ))}
                                                </tbody>
                                            </table>
                                            {rows.length === 0 && (
                                                <EmptyState icon={Clock} title={contacts.length === 0 ? 'No Visits Logged' : 'No Visits Match'}>
                                                    {contacts.length === 0
                                                        ? 'Visits are written here as aircraft leave range.'
                                                        : 'Nothing on this day fits the search and the kind of visit.'}
                                                </EmptyState>
                                            )}
                                        </div>
                                    )}

                                    <div className="ax-h-foot micro">
                                        <span>
                                            {rows.length === contacts.length
                                                ? `Showing all ${contacts.length} visits`
                                                : `Showing ${rows.length} of ${contacts.length} visits`}
                                        </span>
                                        <span>Times are local. Closest is the nearest each aircraft came to the receiver.</span>
                                    </div>
                                </div>
                            </Panel>
                        </div>

                        {selected && (
                            <div className="ax-h-visit">
                                <FlightTicket
                                    key={visitKey(selected)}
                                    variant="wide"
                                    label="Logged visit"
                                    routeComplete
                                    content={visitTicket(selected, reference, now, visits?.total ?? null)}
                                    closeTitle="Close the visit card"
                                    onClose={() => setPick({ date, key: null })}
                                />
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}

function LogbookRow({ contact, selected, onPick }: { contact: HistoryContact; selected: boolean; onPick: () => void }) {
    const reference = useReference();
    const minutes = minutesOf(contact);
    const route = contact.origin && contact.destination ? `${contact.origin} → ${contact.destination}` : null;

    return (
        <tr data-on={selected ? 'true' : 'false'} onClick={onPick}>
            <td>
                <span className="code">{formatTime(contact.first_seen)}</span>
            </td>
            <td>
                <button
                    type="button"
                    className="ax-h-cs"
                    aria-pressed={selected}
                    onClick={event => {
                        event.stopPropagation();
                        onPick();
                    }}
                >
                    <AirlineMark airline={reference.airline(contact.operator)} size="mini" />
                    <span className="ax-h-cs__text">
                        <span className={cx('readout ax-h-cs__call', !contact.flight && 'ax-h-cs__call--hex')}>{callsignOf(contact)}</span>
                        <span className="micro ax-h-cs__op">{operatorLabel(contact, reference)}</span>
                    </span>
                </button>
            </td>
            <td>
                <Tag title={reference.typeName(contact.aircraft_type) ?? contact.aircraft_type ?? undefined}>{contact.aircraft_type ?? '—'}</Tag>
            </td>
            <td>
                <span className="code">{contact.registration ?? '—'}</span>
            </td>
            <td>
                <span className={cx('code', !route && 'ax-h-muted')}>{route ?? 'Unknown'}</span>
            </td>
            <td>
                <span className="ax-h-kind body-compact">
                    <Icon icon={VISIT_KIND_ICON[contact.kind]} />
                    {VISIT_KIND_LABEL[contact.kind]}
                </span>
            </td>
            <td className="ax-h-num">
                <span className="code">{contact.closest_nm.toFixed(1)}</span>
                <span className="micro ax-h-unit">NM</span>
            </td>
            <td className="ax-h-num">
                <span className="code">{formatAltitudeRange(contact.min_altitude, contact.max_altitude)}</span>
                <span className="micro ax-h-unit">ft</span>
            </td>
            <td className="ax-h-num">
                {contact.closed ? (
                    <span className="ax-h-dur">
                        <span className="code">{durationParts(minutes).join(' ')}</span>
                        <span className="ax-h-dur__track" aria-hidden="true">
                            <span className="ax-h-dur__fill" style={{ width: `${Math.min(100, Math.round((minutes / 60) * 100))}%` }} />
                        </span>
                    </span>
                ) : (
                    <Tag tone="signal" shape="nominal" title="Still in range">
                        Now
                    </Tag>
                )}
            </td>
        </tr>
    );
}
