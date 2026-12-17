import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, Info, Search, Terminal, X } from 'lucide-react';
import { Button, EmptyState, Icon, Notice, PageHeader, Panel, SegmentedControl, Select, StatusShape, TextField } from '../components/ui';
import type { StatusState } from '../components/ui';
import { cx } from '../lib/cx';
import { useNow } from '../lib/useNow';
import { useToast } from '../lib/toast';
import { LOG_LEVELS } from '../types';
import type { LogEntry, LogLevel } from '../types';

const LEVEL_STATE: Record<LogLevel, StatusState> = { DEBUG: 'unknown', INFO: 'info', WARN: 'caution', ERROR: 'fault' };
const SEVERITY: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };

const WINDOWS = ['All', '10 min', '5 min', '1 min'] as const;
type TimeWindow = (typeof WINDOWS)[number];
const WINDOW_SECONDS: Record<TimeWindow, number> = { All: Infinity, '10 min': 600, '5 min': 300, '1 min': 60 };

type SortKey = 'time' | 'level' | 'source';
type SortDir = 'asc' | 'desc';
const SORT_COLUMNS: { key: SortKey; label: string; firstDir: SortDir }[] = [
    { key: 'time', label: 'Time', firstDir: 'asc' },
    { key: 'level', label: 'Level', firstDir: 'desc' },
    { key: 'source', label: 'Source', firstDir: 'asc' },
];

const ALL_LEVELS: Record<LogLevel, boolean> = { DEBUG: true, INFO: true, WARN: true, ERROR: true };

/** "2025-07-04 12:00:01" as local epoch ms, or null when it is not in that shape. */
function parseTimestamp(timestamp: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(timestamp);
    if (!match) return null;
    const [, y, mo, d, h, mi, s] = match.map(Number);
    return new Date(y, mo - 1, d, h, mi, s).getTime();
}

/** The time of day only; the date is in the tooltip. */
function clockOf(timestamp: string): string {
    const match = /(\d{2}:\d{2}:\d{2})/.exec(timestamp);
    return match ? match[1] : timestamp;
}

interface LogsViewProps {
    logs: readonly LogEntry[];
    /** The saved level: what reaches the file in the first place. */
    logLevel: LogLevel;
    onOpenBackend: () => void;
}

/**
 * The service's live log: the last 200 lines of the tmpfs file, refreshed every
 * few seconds. Filters only hide what is already there; the level in Backend
 * decides what is written at all.
 */
export default function LogsView({ logs, logLevel, onOpenBackend }: LogsViewProps) {
    const { showToast } = useToast();
    const now = useNow(10_000);

    const [active, setActive] = useState<Record<LogLevel, boolean>>(ALL_LEVELS);
    const [query, setQuery] = useState('');
    const [source, setSource] = useState('all');
    const [timeWindow, setTimeWindow] = useState<TimeWindow>('All');
    const [sortKey, setSortKey] = useState<SortKey>('time');
    const [sortDir, setSortDir] = useState<SortDir>('asc');

    const linesRef = useRef<HTMLDivElement>(null);
    const pinnedToEnd = useRef(true);

    const sources = useMemo(() => [...new Set(logs.map(log => log.source).filter(Boolean))].sort(), [logs]);

    const { lines, counts } = useMemo(() => {
        const q = query.trim().toLowerCase();
        const cutoff = now - WINDOW_SECONDS[timeWindow] * 1000;
        const matching = logs
            .map((log, order) => ({ log, order, at: parseTimestamp(log.timestamp) }))
            .filter(
                ({ log, at }) =>
                    (source === 'all' || log.source === source) &&
                    (timeWindow === 'All' || at === null || at >= cutoff) &&
                    (!q || log.message.toLowerCase().includes(q) || log.source.toLowerCase().includes(q))
            );

        const levelCounts: Record<LogLevel, number> = { DEBUG: 0, INFO: 0, WARN: 0, ERROR: 0 };
        for (const { log } of matching) levelCounts[log.level] += 1;

        const compare = {
            time: (a: (typeof matching)[number], b: (typeof matching)[number]) => (a.at ?? 0) - (b.at ?? 0) || a.order - b.order,
            level: (a: (typeof matching)[number], b: (typeof matching)[number]) => SEVERITY[a.log.level] - SEVERITY[b.log.level] || a.order - b.order,
            source: (a: (typeof matching)[number], b: (typeof matching)[number]) => a.log.source.localeCompare(b.log.source) || a.order - b.order,
        }[sortKey];
        const direction = sortDir === 'asc' ? 1 : -1;

        return {
            lines: matching
                .filter(({ log }) => active[log.level])
                .sort((a, b) => direction * compare(a, b))
                .map(({ log }) => log),
            counts: levelCounts,
        };
    }, [logs, query, source, timeWindow, now, active, sortKey, sortDir]);

    // Follow new lines while the reader is at the end; leave them alone once they scroll up.
    useEffect(() => {
        const element = linesRef.current;
        if (element && pinnedToEnd.current) element.scrollTop = element.scrollHeight;
    }, [lines]);

    const allLevels = LOG_LEVELS.every(level => active[level]);
    const filtered = !allLevels || !!query.trim() || source !== 'all' || timeWindow !== 'All';

    const clearFilters = () => {
        setActive(ALL_LEVELS);
        setQuery('');
        setSource('all');
        setTimeWindow('All');
    };

    const download = () => {
        const text = `${logs.map(log => [log.timestamp, log.level.padEnd(5), log.source, log.message].join('  ')).join('\n')}\n`;
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'monitor-service.log';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        showToast('Log downloaded');
    };

    return (
        <>
            <PageHeader breadcrumb={['Monitor']} title="Live Logs">
                <Button icon={Download} title="Save the last 200 lines as a text file" onClick={download} disabled={logs.length === 0}>
                    Download Log
                </Button>
            </PageHeader>

            <div className="ax-grow">
                <Panel title="Service Log" icon={Terminal} meta="Last 200 lines" flush>
                    <div className="ax-logpane">
                        <div className="ax-logbar">
                            <div className="ax-search">
                                <span className="ax-search__icon">
                                    <Icon icon={Search} />
                                </span>
                                <TextField
                                    label="Search the log"
                                    hideLabel
                                    width="full"
                                    type="search"
                                    placeholder="Search messages and sources"
                                    value={query}
                                    onChange={event => setQuery(event.target.value)}
                                />
                            </div>
                            <div className="am-levels" role="group" aria-label="Show log levels">
                                {LOG_LEVELS.map(level => (
                                    <button
                                        key={level}
                                        type="button"
                                        aria-pressed={active[level]}
                                        className={cx('am-level', 'micro', `am-level--${level}`)}
                                        onClick={() => setActive(previous => ({ ...previous, [level]: !previous[level] }))}
                                    >
                                        <StatusShape state={LEVEL_STATE[level]} size={8} hollow={!active[level]} />
                                        <span>{level}</span>
                                        <span className="am-level__count">{counts[level]}</span>
                                    </button>
                                ))}
                            </div>
                            <Select size="sm" mono={false} aria-label="Source" value={source} onChange={event => setSource(event.target.value)}>
                                <option value="all">All Sources</option>
                                {sources.map(name => (
                                    <option key={name} value={name}>
                                        {name}
                                    </option>
                                ))}
                            </Select>
                            <SegmentedControl label="Time window" size="sm" options={WINDOWS} value={timeWindow} onChange={setTimeWindow} />
                        </div>

                        <div className="ax-logcols eyebrow">
                            {SORT_COLUMNS.map(column => {
                                const on = sortKey === column.key;
                                const next: SortDir = on ? (sortDir === 'asc' ? 'desc' : 'asc') : column.firstDir;
                                return (
                                    <button
                                        key={column.key}
                                        type="button"
                                        className="ax-sort"
                                        aria-pressed={on}
                                        data-dir={on ? sortDir : undefined}
                                        title={`Sort by ${column.label.toLowerCase()}, ${next === 'asc' ? 'ascending' : 'descending'}`}
                                        onClick={() => {
                                            setSortKey(column.key);
                                            setSortDir(next);
                                        }}
                                    >
                                        {column.label}
                                        {on && <Icon icon={ChevronDown} size={14} />}
                                    </button>
                                );
                            })}
                            <span>Message</span>
                        </div>

                        <div
                            ref={linesRef}
                            className="ax-loglines"
                            onScroll={event => {
                                const element = event.currentTarget;
                                pinnedToEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
                            }}
                        >
                            {lines.map(log => (
                                <div key={log.id} className={cx('am-log', 'code', `am-log--${log.level}`)}>
                                    <span className="am-log__time" title={log.timestamp}>
                                        {clockOf(log.timestamp)}
                                    </span>
                                    <span className={cx('am-log__level', `am-level-tone--${log.level}`)}>
                                        <StatusShape state={LEVEL_STATE[log.level]} size={8} />
                                        {log.level}
                                    </span>
                                    <span className="am-log__source" title={log.source}>
                                        {log.source}
                                    </span>
                                    <span className="am-log__msg">{log.message}</span>
                                </div>
                            ))}
                            {lines.length === 0 &&
                                (logs.length === 0 ? (
                                    <EmptyState icon={Terminal} title="No Lines Yet">
                                        Lines appear here as the service writes them. The log is kept in memory and starts
                                        empty on every boot.
                                    </EmptyState>
                                ) : (
                                    <EmptyState icon={Terminal} title="No Lines Match">
                                        Nothing in the last 200 lines fits these filters.
                                    </EmptyState>
                                ))}
                        </div>

                        <div className="ax-logfoot">
                            <span className="helper">
                                {filtered ? `Showing ${lines.length} of ${logs.length} lines` : `${logs.length} lines`}
                            </span>
                            {filtered && (
                                <Button variant="ghost" size="sm" icon={X} onClick={clearFilters}>
                                    Clear Filters
                                </Button>
                            )}
                        </div>
                    </div>
                </Panel>
            </div>

            <div className="ax-lognote">
                <Notice tone="info" icon={Info}>
                    Log level is set to <span className="code">{logLevel}</span>. You can change it in{' '}
                    <a
                        href="#/settings/backend"
                        onClick={event => {
                            event.preventDefault();
                            onOpenBackend();
                        }}
                    >
                        Backend configuration
                    </a>
                    .
                </Notice>
            </div>
        </>
    );
}
