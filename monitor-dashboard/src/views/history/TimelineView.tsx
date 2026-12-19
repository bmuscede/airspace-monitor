import { Fragment, useCallback, useMemo, useState } from 'react';
import { Activity, Clock, Plane } from 'lucide-react';
import { fetchDayContacts, fetchHistoryDays } from '../../api/history';
import type { HistoryContact } from '../../api/types';
import { FlightTicket } from '../../components/flight/FlightTicket';
import { visitTicket } from '../../components/flight/ticketContent';
import { DataState } from '../../components/history/DataState';
import { DayStrip } from '../../components/history/DayStrip';
import { EmptyState, PageHeader, Panel, SegmentedControl } from '../../components/ui';
import { formatClock, formatDayLong, formatWhen, isoDate, midnightOfDate } from '../../lib/format';
import { useReference } from '../../lib/reference';
import { useApi } from '../../lib/useApi';
import { useElementSize } from '../../lib/useElementSize';
import { useNow } from '../../lib/useNow';
import { VISIT_KIND_GLYPH, VISIT_KIND_LABEL, VISIT_KINDS } from '../../lib/visitKind';
import { defaultVisit, resolvePick, visitKey } from './pickVisit';
import type { VisitPick } from './pickVisit';
import { useAircraftVisits } from './useAircraftVisits';

const STRIP_DAYS = 14;
const WINDOWS = ['1 h', '2 h', '4 h'] as const;
type WindowLabel = (typeof WINDOWS)[number];
/** The flow chart's resolution: aircraft in range in each ten minutes. */
const STEP_MINUTES = 10;
/** Where a past day's window opens: the evening rush. */
const PAST_DAY_START = 16 * 60;
const OTHER_VISITS = 4;

interface Span {
    contact: HistoryContact;
    /** Minutes after that day's midnight. */
    start: number;
    end: number;
}

/** History / Timeline: the day's traffic, a window onto it, and lanes of visits under that window. */
export default function TimelineView() {
    const reference = useReference();
    const now = useNow();
    const today = isoDate(now);

    const [date, setDate] = useState(today);
    const [windowLabel, setWindowLabel] = useState<WindowLabel>('2 h');
    const [windowPick, setWindowPick] = useState<{ date: string; start: number } | null>(null);
    const [pick, setPick] = useState<VisitPick | null>(null);
    const [lanesRef, lanesSize] = useElementSize<HTMLDivElement>();

    const loadDays = useCallback((signal: AbortSignal) => fetchHistoryDays(STRIP_DAYS, signal), []);
    const loadContacts = useCallback((signal: AbortSignal) => fetchDayContacts(date, signal), [date]);
    const days = useApi(loadDays);
    const day = useApi(loadContacts);
    const contacts = useMemo(() => (day.loading ? [] : day.data ?? []), [day.loading, day.data]);

    const midnight = midnightOfDate(date);
    const isToday = date === today;
    const nowMinute = Math.floor((now / 1000 - midnight) / 60);

    // The window: its width, and where it opens, kept inside the part of the day that has happened.
    const width = parseInt(windowLabel, 10) * 60;
    const lastEnd = isToday ? Math.min(1440, Math.floor(nowMinute / 60) * 60 + 60) : 1440;
    const maxStart = (w: number) => Math.max(0, lastEnd - w);
    const requested = windowPick && windowPick.date === date ? windowPick.start : isToday ? maxStart(width) : PAST_DAY_START;
    const windowStart = Math.min(maxStart(width), Math.max(0, requested));
    const windowEnd = windowStart + width;

    const spans: Span[] = useMemo(
        () =>
            contacts.map(contact => ({
                contact,
                start: (contact.first_seen - midnight) / 60,
                end: (contact.last_seen - midnight) / 60,
            })),
        [contacts, midnight]
    );

    const flow = useMemo(() => {
        const counts = Array.from({ length: 1440 / STEP_MINUTES }, (_, k) =>
            spans.filter(span => span.start < (k + 1) * STEP_MINUTES && span.end > k * STEP_MINUTES).length
        );
        return { counts, max: Math.max(1, ...counts) };
    }, [spans]);

    const inWindow = spans.filter(span => span.end > windowStart && span.start < windowEnd);
    const selected = resolvePick(pick, date, contacts, () => defaultVisit(inWindow.map(span => span.contact), reference));
    const visits = useAircraftVisits(selected?.hex ?? null, OTHER_VISITS + 1);

    // Lanes: the window's visits packed earliest first, each into the first lane that is free.
    const lanes: Span[][] = [];
    const laneEnds: number[] = [];
    for (const span of inWindow) {
        const lane = laneEnds.findIndex(end => end + 1 <= span.start);
        if (lane === -1) {
            lanes.push([span]);
            laneEnds.push(span.end);
        } else {
            lanes[lane].push(span);
            laneEnds[lane] = span.end;
        }
    }

    const pxPerMinute = lanesSize.width / width;
    const tickStep = width <= 60 ? 10 : width <= 120 ? 15 : 30;
    const nearNow = (m: number) => isToday && Math.abs(m - nowMinute) < width * 0.06;
    const ticks: { minute: number; text: string; edge: 'start' | 'mid' | 'end' }[] = [];
    for (let m = windowStart; m <= windowEnd; m += tickStep) {
        ticks.push({
            minute: m,
            text: (m % 60 === 0 || width <= 120) && !nearNow(m) ? formatClock(m) : '',
            edge: m === windowStart ? 'start' : m === windowEnd ? 'end' : 'mid',
        });
    }
    const pct = (minutes: number, of: number) => `${((minutes / of) * 100).toFixed(2)}%`;
    const moveWindow = (start: number) => {
        setWindowPick({ date, start });
        setPick(null);
    };

    return (
        <>
            <PageHeader breadcrumb={['History', 'Timeline']} title="Timeline">
                <SegmentedControl
                    label="Window"
                    size="sm"
                    options={WINDOWS}
                    value={windowLabel}
                    onChange={next => {
                        setWindowLabel(next);
                        setWindowPick({ date, start: windowStart });
                    }}
                />
            </PageHeader>

            <div className="ax-h-fill">
                <DayStrip
                    days={days.data}
                    selected={date}
                    now={now}
                    onPick={next => {
                        setDate(next);
                        setPick(null);
                        setWindowPick(null);
                    }}
                />

                <div className="ax-h-tl">
                    <Panel title="Through the Day" icon={Activity} meta={`${formatDayLong(midnight, now)} · aircraft in range, 10-minute steps`}>
                        <div className="ax-h-flow">
                            <div className="ax-h-flow__plot" role="img" aria-label={`Aircraft in range through the day, at most ${flow.max} at once`}>
                                {flow.counts.map((count, k) => (
                                    <span
                                        key={k}
                                        className="ax-h-flow__col"
                                        data-in={k * STEP_MINUTES >= windowStart && k * STEP_MINUTES < windowEnd ? 'true' : 'false'}
                                        style={{ height: pct(count, flow.max) }}
                                    />
                                ))}
                                <span className="ax-h-flow__win" style={{ left: pct(windowStart, 1440), width: pct(width, 1440) }} />
                                {isToday && <span className="ax-h-flow__now" style={{ left: pct(nowMinute, 1440) }} />}
                                <div className="ax-h-flow__hits">
                                    {Array.from({ length: 24 }, (_, hour) => {
                                        const to = Math.min(maxStart(width), Math.max(0, Math.round((hour * 60 + 30 - width / 2) / 30) * 30));
                                        const tip = `Show ${formatClock(to)} to ${formatClock(to + width)}`;
                                        return (
                                            <button key={hour} type="button" className="ax-h-flow__hit" title={tip} aria-label={tip} onClick={() => moveWindow(to)} />
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="ax-h-flow__x">
                                {[0, 3, 6, 9, 12, 15, 18, 21, 24].map(hour => (
                                    <span
                                        key={hour}
                                        className="micro ax-h-flow__xl"
                                        data-edge={hour === 0 ? 'start' : hour === 24 ? 'end' : 'mid'}
                                        style={{ left: pct(hour, 24) }}
                                    >
                                        {formatClock(hour * 60)}
                                    </span>
                                ))}
                            </div>
                        </div>
                    </Panel>

                    <div className="ax-grow">
                        <Panel
                            title={`${formatClock(windowStart)} – ${formatClock(windowEnd)}`}
                            icon={Clock}
                            meta={`${inWindow.length} visits · ${lanes.length} ${lanes.length === 1 ? 'lane' : 'lanes'}`}
                            flush
                        >
                            <div className="ax-h-tlbody">
                                {/* Measured for the bars: a label only goes on a bar wide enough to hold it. */}
                                <div ref={lanesRef} className="ax-h-tlscroll">
                                    {day.data === undefined || day.error ? (
                                        <div className="py-6">
                                            <DataState error={day.error} onRetry={day.reload} what="this day's visits" />
                                        </div>
                                    ) : (
                                        <div className="ax-h-lanes">
                                            {ticks.map(tick => (
                                                <Fragment key={tick.minute}>
                                                    <span className="ax-h-lanes__tick" data-hour={tick.minute % 60 === 0 ? 'true' : 'false'} style={{ left: pct(tick.minute - windowStart, width) }} />
                                                    <span className="micro ax-h-lanes__tl" data-edge={tick.edge} style={{ left: pct(tick.minute - windowStart, width) }}>
                                                        {tick.text}
                                                    </span>
                                                </Fragment>
                                            ))}
                                            {isToday && nowMinute > windowStart && nowMinute < windowEnd && (
                                                <>
                                                    <span className="ax-h-lanes__now" style={{ left: pct(nowMinute - windowStart, width) }} />
                                                    <span className="micro ax-h-lanes__nowl" style={{ left: pct(nowMinute - windowStart, width) }}>
                                                        Now
                                                    </span>
                                                </>
                                            )}
                                            {lanes.map((lane, index) => (
                                                <div key={index} className="ax-h-lane">
                                                    {lane.map(span => {
                                                        const from = Math.max(span.start, windowStart);
                                                        const to = Math.min(span.end, windowEnd);
                                                        const minutes = Math.max(to - from, 0.5);
                                                        const px = minutes * pxPerMinute;
                                                        const contact = span.contact;
                                                        const call = contact.flight ?? contact.hex.toUpperCase();
                                                        const tip =
                                                            `${call} · ${VISIT_KIND_LABEL[contact.kind]} · ${formatClock(span.start)}–${contact.closed ? formatClock(span.end) : 'now'}` +
                                                            (contact.origin && contact.destination ? ` · ${contact.origin} → ${contact.destination}` : '');
                                                        const cut = span.start < windowStart ? 'start' : span.end > windowEnd || !contact.closed ? 'end' : 'none';
                                                        return (
                                                            <button
                                                                key={visitKey(contact)}
                                                                type="button"
                                                                className="ax-h-bar"
                                                                aria-pressed={!!selected && visitKey(contact) === visitKey(selected)}
                                                                data-cut={cut}
                                                                style={{ left: pct(from - windowStart, width), width: pct(minutes, width) }}
                                                                title={tip}
                                                                aria-label={tip}
                                                                onClick={() => setPick({ date, key: visitKey(contact) })}
                                                            >
                                                                {px >= 18 && (
                                                                    <span className="ax-h-bar__glyph" aria-hidden="true">
                                                                        {VISIT_KIND_GLYPH[contact.kind]}
                                                                    </span>
                                                                )}
                                                                {px >= call.length * 7.4 + 30 && call}
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                            ))}
                                            {inWindow.length === 0 && (
                                                <EmptyState icon={Clock} title="Nothing in This Window">
                                                    No aircraft were in range between {formatClock(windowStart)} and {formatClock(windowEnd)}. Pick another
                                                    hour above.
                                                </EmptyState>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <div className="ax-h-foot micro">
                                    <span className="ax-h-keys">
                                        {VISIT_KINDS.map(kind => (
                                            <span key={kind}>
                                                <b>{VISIT_KIND_GLYPH[kind]}</b>
                                                {VISIT_KIND_LABEL[kind]}
                                            </span>
                                        ))}
                                    </span>
                                    <span>Click the day above to move the window</span>
                                </div>
                            </div>
                        </Panel>
                    </div>

                    <div className="ax-h-tl__card">
                        {selected ? (
                            <>
                                <FlightTicket
                                    key={visitKey(selected)}
                                    variant="tall"
                                    label="Logged visit"
                                    routeComplete
                                    content={visitTicket(selected, reference, now, visits?.total ?? null)}
                                    closeTitle="Close the visit card"
                                    onClose={() => setPick({ date, key: null })}
                                />
                                <div>
                                    <p className="eyebrow ax-h-muted mt-6">Other Visits by This Aircraft</p>
                                    <OtherVisits current={selected} visits={visits?.visits ?? null} now={now} />
                                </div>
                            </>
                        ) : (
                            <EmptyState icon={Plane} title="Pick a Visit">
                                Each bar is one aircraft, from first heard to last. Pick one to see where it went.
                            </EmptyState>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}

function OtherVisits({ current, visits, now }: { current: HistoryContact; visits: readonly HistoryContact[] | null; now: number }) {
    if (visits === null) return <p className="helper ax-h-muted mt-4">Reading this aircraft's visits…</p>;
    const others = visits.filter(visit => visitKey(visit) !== visitKey(current)).slice(0, OTHER_VISITS);
    if (others.length === 0) return <p className="helper ax-h-muted mt-4">This is the only visit on file for this aircraft.</p>;
    return (
        <ul className="ax-h-visits micro">
            {others.map(visit => (
                <li key={visitKey(visit)}>
                    <span>{formatWhen(visit.first_seen, now)}</span>
                    <span>{visit.origin && visit.destination ? `${visit.origin} → ${visit.destination}` : VISIT_KIND_LABEL[visit.kind]}</span>
                </li>
            ))}
        </ul>
    );
}
