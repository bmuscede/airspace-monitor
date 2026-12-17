import { useCallback, useState } from 'react';
import { Eye, Plane, RefreshCw } from 'lucide-react';
import { fetchOperators, fetchRareTypes, fetchRegulars } from '../../api/history';
import type { HistoryRange, OperatorStats, RareType, RegularAircraft } from '../../api/types';
import { AirlineMark } from '../../components/flight/AirlineMark';
import { DataState } from '../../components/history/DataState';
import { EmptyState, PageHeader, Panel, SegmentedControl, Tag } from '../../components/ui';
import { formatDayRelative, formatNumber, formatWhen, percent } from '../../lib/format';
import { useReference } from '../../lib/reference';
import type { Reference } from '../../lib/reference';
import { useApi } from '../../lib/useApi';
import { useNow } from '../../lib/useNow';

const PERIODS = ['7 Days', '30 Days', '90 Days'] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_RANGE: Record<Period, HistoryRange> = { '7 Days': '7d', '30 Days': '30d', '90 Days': '90d' };

/** The regulars and rare visitors look back over the service's default retention. */
const LOOKBACK_DAYS = 90;
const REGULARS_PER_OPERATOR = 3;
const REGULARS_SHOWN = 10;
const RARE_BELOW = 100;
const RARE_SHOWN = 4;
const OPERATOR_CARDS = 12;

const PRIVATE_NAME = 'Private and Training';

function operatorName(code: string | null, reference: Reference): string {
    if (code === null) return PRIVATE_NAME;
    return reference.airline(code)?.name ?? code;
}

/**
 * Dashboard / Aircraft: who flies over, in what. One card per airline or
 * operator, then the airframes seen most and the types seen least.
 */
export default function AircraftView() {
    const [period, setPeriod] = useState<Period>('90 Days');
    const range = PERIOD_RANGE[period];

    const loadOperators = useCallback((signal: AbortSignal) => fetchOperators(range, signal), [range]);
    const loadRegulars = useCallback(
        (signal: AbortSignal) => fetchRegulars(LOOKBACK_DAYS, REGULARS_PER_OPERATOR, REGULARS_SHOWN, signal),
        []
    );
    const loadRare = useCallback((signal: AbortSignal) => fetchRareTypes(LOOKBACK_DAYS, RARE_BELOW, RARE_SHOWN, signal), []);

    const operators = useApi(loadOperators);
    const regulars = useApi(loadRegulars);
    const rare = useApi(loadRare);

    return (
        <div className="am-view">
            <PageHeader breadcrumb={['Dashboard', 'Aircraft']} title="Aircraft">
                <SegmentedControl label="Period" size="sm" options={PERIODS} value={period} onChange={setPeriod} />
            </PageHeader>

            <div className="ax-h-page">
                <section className="ax-h-section" aria-labelledby="ops-head">
                    <div className="ax-h-section__head">
                        <h2 className="heading-3" id="ops-head">
                            Airlines and Operators
                        </h2>
                        {operators.data && (
                            <p className="micro ax-h-muted">
                                {operators.data.operators.length} operators · {formatNumber(operators.data.visit_count)} visits · last{' '}
                                {period.toLowerCase()}
                            </p>
                        )}
                    </div>
                    {operators.data && operators.data.operators.length === 0 ? (
                        <EmptyState icon={Plane} title="No Airlines Yet">
                            Airlines and operators appear here once the receiver has logged visits in this period.
                        </EmptyState>
                    ) : operators.data ? (
                        <OperatorCards operators={operators.data.operators} total={operators.data.visit_count} />
                    ) : (
                        <DataState error={operators.error} onRetry={operators.reload} what="the airlines seen" />
                    )}
                </section>

                <div className="ax-h-row ax-h-row--2-1">
                    <Panel
                        title="Regulars"
                        icon={RefreshCw}
                        meta={`Top ${REGULARS_PER_OPERATOR} per airline · ${LOOKBACK_DAYS} days`}
                        flush={!!regulars.data && regulars.data.length > 0}
                    >
                        {regulars.data && regulars.data.length === 0 ? (
                            <p className="helper ax-h-muted">Aircraft that keep coming back appear here once the receiver has logged visits.</p>
                        ) : regulars.data ? (
                            <RegularsTable regulars={regulars.data} />
                        ) : (
                            <DataState error={regulars.error} onRetry={regulars.reload} what="the regular aircraft" />
                        )}
                    </Panel>
                    <Panel title="Rare Visitors" icon={Eye} meta={`Under ${RARE_BELOW} visits`}>
                        {rare.data ? (
                            <RareList types={rare.data} logged={!!regulars.data && regulars.data.length > 0} />
                        ) : (
                            <DataState error={rare.error} onRetry={rare.reload} what="the rare visitors" />
                        )}
                    </Panel>
                </div>
            </div>
        </div>
    );
}

function OperatorCards({ operators, total }: { operators: readonly OperatorStats[]; total: number }) {
    const reference = useReference();
    const shown = operators.slice(0, OPERATOR_CARDS);
    const rest = operators.slice(OPERATOR_CARDS);
    const max = shown[0]?.visits || 1;

    return (
        <>
            <div className="ax-h-ops">
                {shown.map((op, index) => {
                    const name = operatorName(op.code, reference);
                    return (
                        <article
                            key={op.code ?? 'private'}
                            className="ax-h-op"
                            title={`${name}: ${formatNumber(op.visits)} visits by ${op.aircraft} aircraft`}
                        >
                            <div className="ax-h-op__head">
                                <AirlineMark airline={reference.airline(op.code)} size="op" />
                                <div className="ax-h-op__who">
                                    <p className="heading-3">{name}</p>
                                    <p className="micro ax-h-muted">{op.code ?? 'No airline'}</p>
                                </div>
                                <span className="micro ax-h-op__rank">#{index + 1}</span>
                            </div>
                            <div className="ax-h-op__count">
                                <p>
                                    <span className="readout-lg">{formatNumber(op.visits)}</span>
                                    <span className="micro ax-h-unit">visits</span>
                                </p>
                                <p className="micro ax-h-op__share">{percent(op.visits, total)}% of all</p>
                            </div>
                            <span className="ax-h-rank__track">
                                <span className="ax-h-rank__fill" style={{ width: `${(op.visits / max) * 100}%` }} />
                            </span>
                            <div className="ax-h-op__types">
                                {op.types.slice(0, 3).map(type => (
                                    <Tag key={type.aircraft_type} title={reference.typeName(type.aircraft_type) ?? type.aircraft_type}>
                                        {type.aircraft_type} {percent(type.visits, op.visits)}%
                                    </Tag>
                                ))}
                            </div>
                            <div className="ax-h-op__foot micro">
                                <span>Most Seen</span>
                                <span>{op.top_airframe ? `${op.top_airframe.registration} × ${op.top_airframe.visits}` : '—'}</span>
                            </div>
                        </article>
                    );
                })}
            </div>
            {rest.length > 0 && (
                <p className="helper ax-h-also">
                    Also seen: {rest.map(op => `${operatorName(op.code, reference)} ${formatNumber(op.visits)}`).join(' · ')}.
                </p>
            )}
        </>
    );
}

function RegularsTable({ regulars }: { regulars: readonly RegularAircraft[] }) {
    const reference = useReference();
    const now = useNow();
    const max = regulars[0]?.visits || 1;

    return (
        <table className="ax-h-table ax-h-table--static">
            <thead>
                <tr>
                    <th scope="col" className="eyebrow" style={{ width: '18%' }}>Registration</th>
                    <th scope="col" className="eyebrow" style={{ width: '20%' }}>Aircraft</th>
                    <th scope="col" className="eyebrow" style={{ width: '19%' }}>Operator</th>
                    <th scope="col" className="eyebrow ax-h-num" style={{ width: '15%' }}>Visits</th>
                    <th scope="col" className="eyebrow" style={{ width: '14%' }}>Usually</th>
                    <th scope="col" className="eyebrow" style={{ width: '14%' }}>Last Seen</th>
                </tr>
            </thead>
            <tbody>
                {regulars.map(aircraft => {
                    const airline = reference.airline(aircraft.operator);
                    return (
                        <tr key={aircraft.hex}>
                            <th scope="row">
                                <span className="ax-h-cs__text">
                                    <span className="readout">{aircraft.registration ?? aircraft.hex.toUpperCase()}</span>
                                    <span className="micro ax-h-muted">{aircraft.hex.toUpperCase()}</span>
                                </span>
                            </th>
                            <td>
                                <span className="ax-h-cs__text">
                                    <span className="label">{reference.typeName(aircraft.aircraft_type) ?? aircraft.aircraft_type ?? '—'}</span>
                                    <span className="micro ax-h-muted">{aircraft.aircraft_type ?? ''}</span>
                                </span>
                            </td>
                            <td>
                                <span className="ax-h-cell">
                                    <AirlineMark airline={airline} size="mini" />
                                    <span className="body-compact">
                                        {aircraft.operator === null ? 'Private' : airline?.name ?? aircraft.operator}
                                    </span>
                                </span>
                            </td>
                            <td className="ax-h-num">
                                <span className="ax-h-visitbar">
                                    <span className="readout">{aircraft.visits}</span>
                                    <span aria-hidden="true">
                                        <i style={{ width: `${(aircraft.visits / max) * 100}%` }} />
                                    </span>
                                </span>
                            </td>
                            <td>
                                {aircraft.usual_route ? (
                                    <span className="code">
                                        {aircraft.usual_route.origin} – {aircraft.usual_route.destination}
                                    </span>
                                ) : (
                                    <span className="helper ax-h-muted">Local flying</span>
                                )}
                            </td>
                            <td>
                                <span className="code" title={formatWhen(aircraft.last_seen, now)}>
                                    {formatDayRelative(aircraft.last_seen, now)}
                                </span>
                            </td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
}

/** `logged` is false when nothing at all was logged in the window, which also leaves no rare types. */
function RareList({ types, logged }: { types: readonly RareType[]; logged: boolean }) {
    const reference = useReference();
    const now = useNow();

    if (types.length === 0) {
        return logged ? (
            <p className="helper ax-h-muted">Every type seen in the last {LOOKBACK_DAYS} days has come by at least {RARE_BELOW} times.</p>
        ) : (
            <p className="helper ax-h-muted">Rare types appear here once the receiver has logged visits.</p>
        );
    }

    return (
        <ul className="ax-h-rare">
            {types.map(type => {
                const route = type.last_origin && type.last_destination ? `${type.last_origin} → ${type.last_destination}` : null;
                const last = [
                    formatWhen(type.last_seen, now),
                    route,
                    type.last_altitude === null ? null : `${formatNumber(type.last_altitude)} ft`,
                ]
                    .filter(Boolean)
                    .join(' · ');
                return (
                    <li key={type.aircraft_type}>
                        <span className="readout-lg ax-h-rare__code">{type.aircraft_type}</span>
                        <div className="ax-h-rare__text">
                            <p className="label">{reference.typeName(type.aircraft_type) ?? type.aircraft_type}</p>
                            <p className="helper">
                                {operatorName(type.operator, reference)} · seen {type.visits} {type.visits === 1 ? 'time' : 'times'} in{' '}
                                {LOOKBACK_DAYS} days
                            </p>
                            <p className="micro">Last: {last}</p>
                        </div>
                    </li>
                );
            })}
        </ul>
    );
}
