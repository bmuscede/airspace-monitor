import { useCallback, useState } from 'react';
import { Activity, Clock, Plane, Radar, RefreshCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { fetchHistoryBreakdown, fetchHistoryHeatmap, fetchHistorySeries, fetchHistorySummary } from '../../api/history';
import type { HistoryBreakdown, HistoryContact, HistoryRange, HistorySeries, HistorySummary } from '../../api/types';
import { AirlineMark } from '../../components/flight/AirlineMark';
import { ColumnChart } from '../../components/history/ColumnChart';
import type { ChartColumn } from '../../components/history/ColumnChart';
import { DataState, SampleDataTag } from '../../components/history/DataState';
import { HeatMap } from '../../components/history/HeatMap';
import { KpiTile } from '../../components/history/KpiTile';
import { RankList } from '../../components/history/RankList';
import { Icon, PageHeader, Panel, SegmentedControl } from '../../components/ui';
import {
    daysAgo,
    durationParts,
    formatClock,
    formatDayShort,
    formatNumber,
    formatTime,
    formatWhen,
    monthShort,
    percent,
    weekdayName,
} from '../../lib/format';
import { useReference } from '../../lib/reference';
import type { Reference } from '../../lib/reference';
import { useApi } from '../../lib/useApi';
import { useNow } from '../../lib/useNow';

const PERIODS = ['Today', '7 Days', '30 Days', '90 Days'] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_RANGE: Record<Period, HistoryRange> = { Today: 'today', '7 Days': '7d', '30 Days': '30d', '90 Days': '90d' };
const PERIOD_DAYS: Record<Period, number> = { Today: 1, '7 Days': 7, '30 Days': 30, '90 Days': 90 };

/** The heat map looks back over four full weeks. */
const HEATMAP_DAYS = 28;

/**
 * History: what the receiver has heard over a period, at a glance. Headline
 * numbers, contacts through time, the records, when they fly, and who.
 */
export default function HistoryView() {
    const [period, setPeriod] = useState<Period>('30 Days');
    const range = PERIOD_RANGE[period];

    const loadSummary = useCallback((signal: AbortSignal) => fetchHistorySummary(range, signal), [range]);
    const loadSeries = useCallback((signal: AbortSignal) => fetchHistorySeries(range, signal), [range]);
    const loadBreakdown = useCallback((signal: AbortSignal) => fetchHistoryBreakdown(range, signal), [range]);
    const loadHeatmap = useCallback((signal: AbortSignal) => fetchHistoryHeatmap(HEATMAP_DAYS, signal), []);

    const summary = useApi(loadSummary);
    const series = useApi(loadSeries);
    const breakdown = useApi(loadBreakdown);
    const heatmap = useApi(loadHeatmap);
    const periodMeta = period === 'Today' ? 'Today so far' : `Last ${period.toLowerCase()}`;

    return (
        <div className="am-view">
            <PageHeader breadcrumb={['Monitor']} title="History">
                <SampleDataTag />
                <SegmentedControl label="Period" size="sm" options={PERIODS} value={period} onChange={setPeriod} />
            </PageHeader>

            <div className="ax-h-page">
                {summary.data ? (
                    <Kpis summary={summary.data} period={period} />
                ) : (
                    <DataState error={summary.error} onRetry={summary.reload} what="the history" />
                )}

                <div className="ax-h-row ax-h-row--2-1">
                    {series.data ? (
                        <TrafficChart series={series.data} period={period} />
                    ) : (
                        <Panel title="Contacts" icon={Activity}>
                            <DataState error={series.error} onRetry={series.reload} what="the contacts over time" />
                        </Panel>
                    )}
                    <Panel title="Records" icon={Radar} meta={periodMeta}>
                        {summary.data ? (
                            <Records summary={summary.data} />
                        ) : (
                            <DataState error={summary.error} onRetry={summary.reload} what="the records" />
                        )}
                    </Panel>
                </div>

                <div className="ax-h-row ax-h-row--2-1">
                    <Panel title="When They Fly" icon={Clock} meta="Last 4 weeks · average contacts an hour">
                        {heatmap.data ? (
                            <HeatMap averages={heatmap.data.averages} days={heatmap.data.days} />
                        ) : (
                            <DataState error={heatmap.error} onRetry={heatmap.reload} what="the weekly pattern" />
                        )}
                    </Panel>
                    <Panel
                        title="Airlines"
                        icon={Plane}
                        meta={breakdown.data ? `Top ${breakdown.data.operators.length} of ${breakdown.data.operator_count}` : undefined}
                    >
                        {breakdown.data ? (
                            <AirlineRanks breakdown={breakdown.data} />
                        ) : (
                            <DataState error={breakdown.error} onRetry={breakdown.reload} what="the airlines" />
                        )}
                    </Panel>
                </div>

                {breakdown.data ? (
                    <Breakdown breakdown={breakdown.data} />
                ) : (
                    <DataState error={breakdown.error} onRetry={breakdown.reload} what="the breakdown" />
                )}
            </div>
        </div>
    );
}

function Kpis({ summary, period }: { summary: HistorySummary; period: Period }) {
    const span = PERIOD_DAYS[period];
    const comparedWith =
        period === 'Today'
            ? `last ${weekdayName(new Date(summary.until * 1000).getDay())} by now`
            : `the ${span} days before`;

    let delta = 'Everything the service keeps';
    if (summary.previous_contact_count !== null) {
        const change = Math.round(
            ((summary.contact_count - summary.previous_contact_count) / (summary.previous_contact_count || 1)) * 100
        );
        delta = change === 0 ? `Level with ${comparedWith}` : `${change > 0 ? '+' : '−'}${Math.abs(change)}% on ${comparedWith}`;
    }

    return (
        <div className="ax-h-kpis">
            <KpiTile label="Contacts" value={formatNumber(summary.contact_count)} note={delta} series={summary.contact_series} />
            <KpiTile
                label="Aircraft"
                value={formatNumber(summary.aircraft_count)}
                note={`${formatNumber(summary.repeat_aircraft_count)} came back more than once`}
                series={summary.aircraft_series}
            />
            <KpiTile
                label="Busiest Hour"
                value={summary.busiest_hour === null ? '—' : formatClock(summary.busiest_hour * 60)}
                note={
                    period === 'Today'
                        ? `${summary.busiest_hour_count} contacts in that hour`
                        : `${(summary.busiest_hour_count / span).toFixed(1)} a day in that hour`
                }
            />
            <KpiTile
                label="Typical Visit"
                value={summary.median_visit_minutes === null ? '—' : String(summary.median_visit_minutes)}
                unit="min"
                note="Half of all visits are shorter"
            />
            <KpiTile
                label="Passing Over"
                value={String(Math.round(summary.overflight_share * 100))}
                unit="%"
                note="At cruise, not landing here"
            />
        </div>
    );
}

function TrafficChart({ series, period }: { series: HistorySeries; period: Period }) {
    const now = useNow();
    let columns: ChartColumn[];
    let title: string;
    let meta: string;
    let referenceLabel: string;

    if (series.unit === 'hour') {
        const nowHour = new Date(now).getHours();
        columns = series.points.map((point, hour) => ({
            value: point.count,
            kind: hour > nowHour ? 'ahead' : hour === nowHour ? 'today' : 'normal',
            tip: `${formatClock(hour * 60)} · ${point.count} contacts${hour === nowHour ? ' so far' : ''}`,
            xLabel: hour % 3 === 0 ? formatClock(hour * 60) : undefined,
        }));
        title = 'Contacts by Hour';
        meta = `Today, up to ${formatTime(now / 1000)}`;
        referenceLabel = `Avg ${series.average.toFixed(1)} an hour`;
    } else {
        const span = series.points.length;
        const every = span <= 7 ? 1 : span <= 30 ? 5 : 15;
        columns = series.points.map(point => {
            const ago = daysAgo(point.start, now);
            const date = new Date(point.start * 1000);
            const offline = point.outage_from !== null;
            const label =
                ago === 0 ? 'Today' : span <= 7 ? `${weekdayName(date.getDay(), true)} ${date.getDate()}` : `${date.getDate()} ${monthShort(date.getMonth())}`;
            return {
                value: point.count,
                kind: ago === 0 ? 'today' : offline ? 'gap' : 'normal',
                tip:
                    `${formatDayShort(point.start)} · ${point.count} contacts` +
                    (ago === 0 ? ' so far' : offline && point.outage_from !== null ? `, receiver offline from ${formatTime(point.outage_from)}` : ''),
                flag: offline ? 'Receiver Offline' : undefined,
                xLabel: ago % every === 0 ? label : undefined,
                isToday: ago === 0,
            };
        });
        title = 'Contacts by Day';
        meta = `Last ${PERIOD_DAYS[period]} days`;
        referenceLabel = `Avg ${Math.round(series.average)} a day`;
    }

    const highest = Math.max(0, ...columns.map(column => column.value));
    return (
        <Panel title={title} icon={Activity} meta={meta}>
            <ColumnChart
                columns={columns}
                reference={series.average}
                referenceLabel={referenceLabel}
                label={`${title}, ${meta}. Highest ${highest}, average ${Math.round(series.average)}.`}
            />
        </Panel>
    );
}

interface RecordRow {
    icon: LucideIcon;
    label: string;
    who: string;
    when: string;
    value: string;
    unit: string;
}

function contactWho(contact: HistoryContact, reference: Reference): string {
    const callsign = contact.flight ?? contact.hex.toUpperCase();
    const type = reference.typeName(contact.aircraft_type) ?? contact.aircraft_type;
    return type ? `${callsign} · ${type}` : callsign;
}

function Records({ summary }: { summary: HistorySummary }) {
    const reference = useReference();
    const now = useNow();
    const { closest, highest, fastest, longest, most_visits: most } = summary.records;
    const rows: RecordRow[] = [];
    const when = (contact: HistoryContact) => formatWhen(contact.first_seen, now);

    if (closest) rows.push({ icon: Radar, label: 'Closest Approach', who: contactWho(closest, reference), when: when(closest), value: closest.closest_nm.toFixed(1), unit: 'NM' });
    if (highest && highest.max_altitude !== null)
        rows.push({ icon: Plane, label: 'Highest', who: contactWho(highest, reference), when: when(highest), value: formatNumber(highest.max_altitude), unit: 'ft' });
    if (fastest && fastest.max_speed !== null)
        rows.push({ icon: Activity, label: 'Fastest', who: contactWho(fastest, reference), when: when(fastest), value: String(fastest.max_speed), unit: 'kts' });
    if (longest)
        rows.push({
            icon: Clock,
            label: 'Longest Visit',
            who: contactWho(longest, reference),
            when: when(longest),
            value: durationParts((longest.last_seen - longest.first_seen) / 60)[0],
            unit: 'min',
        });
    if (most)
        rows.push({
            icon: RefreshCw,
            label: 'Most Visits',
            who: [most.registration ?? most.hex.toUpperCase(), reference.typeName(most.aircraft_type) ?? most.aircraft_type].filter(Boolean).join(' · '),
            when: most.operator === null ? 'Private or training' : reference.airline(most.operator)?.name ?? most.operator,
            value: String(most.visits),
            unit: most.visits === 1 ? 'visit' : 'visits',
        });

    if (rows.length === 0) return <p className="helper ax-h-muted">Records appear once the receiver has logged a visit in this period.</p>;

    return (
        <ul className="ax-h-records">
            {rows.map(row => (
                <li key={row.label} className="ax-h-record">
                    <span className="ax-h-record__icon">
                        <Icon icon={row.icon} size={18} />
                    </span>
                    <div className="ax-h-record__text">
                        <p className="eyebrow ax-h-record__label">{row.label}</p>
                        <p className="label ax-h-record__who">{row.who}</p>
                        <p className="micro ax-h-muted">{row.when}</p>
                    </div>
                    <p className="ax-h-record__value">
                        <span className="readout">{row.value}</span>
                        <span className="micro ax-h-unit">{row.unit}</span>
                    </p>
                </li>
            ))}
        </ul>
    );
}

function AirlineRanks({ breakdown }: { breakdown: HistoryBreakdown }) {
    const reference = useReference();
    const max = breakdown.operators[0]?.contacts || 1;
    return (
        <RankList
            empty="Airlines appear once the receiver has logged a visit in this period."
            items={breakdown.operators.map(op => {
                const airline = reference.airline(op.code);
                const name = op.code === null ? 'Private and Training' : airline?.name ?? op.code;
                return {
                    key: op.code ?? 'private',
                    name,
                    code: op.code ?? '',
                    share: op.contacts / max,
                    value: formatNumber(op.contacts),
                    tip: `${name}: ${formatNumber(op.contacts)} contacts, ${percent(op.contacts, breakdown.contact_count)}% of all`,
                    mark: <AirlineMark airline={airline} size="rank" />,
                };
            })}
        />
    );
}

/** "Within 1 NM", "1 to 5 NM", with the field's own words for the closest bands. */
function bandName(min: number, max: number, last: boolean): { name: string; note: string } {
    const name = min === 0 ? `Within ${max} NM` : `${min} to ${max} NM`;
    const note = max <= 1 ? 'Over the field' : min === 1 && max === 5 ? 'Final and climb-out' : last ? 'Edge of range' : '';
    return { name, note };
}

function Breakdown({ breakdown }: { breakdown: HistoryBreakdown }) {
    const reference = useReference();
    const typeMax = breakdown.types[0]?.contacts || 1;
    const bandMax = Math.max(1, ...breakdown.closeness.map(band => band.contacts));
    const routeMax = breakdown.routes[0]?.contacts || 1;

    return (
        <div className="ax-h-row ax-h-row--3">
            <Panel title="Aircraft Types" icon={Plane} meta={`Top ${breakdown.types.length} of ${breakdown.type_count}`}>
                <RankList
                    empty="Types appear once the receiver has logged a visit in this period."
                    items={breakdown.types.map(type => {
                        const code = type.code ?? '—';
                        const name = reference.typeName(type.code) ?? code;
                        return {
                            key: code,
                            name,
                            code,
                            share: type.contacts / typeMax,
                            value: formatNumber(type.contacts),
                            tip: `${name}: ${formatNumber(type.contacts)} contacts`,
                        };
                    })}
                />
            </Panel>
            <Panel title="How Close" icon={Radar} meta="Share of contacts">
                <RankList
                    empty="Distances appear once the receiver has logged a visit in this period."
                    items={breakdown.closeness.map((band, index) => {
                        const { name, note } = bandName(band.min_nm, band.max_nm, index === breakdown.closeness.length - 1);
                        return {
                            key: name,
                            name,
                            code: note,
                            share: band.contacts / bandMax,
                            value: `${percent(band.contacts, breakdown.contact_count)}%`,
                            tip: `${name}: ${formatNumber(band.contacts)} contacts`,
                        };
                    })}
                />
            </Panel>
            <Panel title="Busiest Routes" icon={Activity} meta="Both directions">
                <RankList
                    empty="Routes appear once FlightAware has named one for a visit in this period."
                    items={breakdown.routes.map(route => {
                        const [a, b] = route.airports;
                        const city = (code: string) => reference.airport(code)?.city ?? code;
                        return {
                            key: `${a}-${b}`,
                            name: `${city(a)} – ${city(b)}`,
                            code: `${a}–${b}`,
                            share: route.contacts / routeMax,
                            value: formatNumber(route.contacts),
                            tip: `${a} and ${b}, both ways: ${formatNumber(route.contacts)} contacts`,
                        };
                    })}
                />
            </Panel>
        </div>
    );
}
