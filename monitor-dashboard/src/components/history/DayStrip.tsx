import type { HistoryDay } from '../../api/types';
import { cx } from '../../lib/cx';
import { formatDayLong, formatTime, midnightOfDate, weekdayName } from '../../lib/format';

interface DayStripProps {
    /** Oldest first; undefined while loading. */
    days: readonly HistoryDay[] | undefined;
    /** The picked date, YYYY-MM-DD. */
    selected: string;
    onPick: (date: string) => void;
    now: number;
}

/** Two weeks, one button a day, its bar the day's count. A day the receiver went quiet is hatched. */
export function DayStrip({ days, selected, onPick, now }: DayStripProps) {
    const list = days ?? [];
    const max = Math.max(1, ...list.map(day => day.contact_count));

    return (
        <div className={cx('ax-h-days', !days && 'ax-h-days--loading')} role="group" aria-label="Day">
            {list.map((day, index) => {
                const midnight = midnightOfDate(day.date);
                const isToday = index === list.length - 1;
                const date = new Date(midnight * 1000);
                const gap = day.outage_from !== null;
                const tip = [
                    formatDayLong(midnight, now),
                    `${day.contact_count} contacts${isToday ? ' so far' : ''}`,
                ].join(' · ') + (gap && day.outage_from !== null ? `, receiver offline from ${formatTime(day.outage_from)}` : '');

                return (
                    <button
                        key={day.date}
                        type="button"
                        className="ax-h-day"
                        aria-pressed={day.date === selected}
                        data-gap={gap ? 'true' : 'false'}
                        title={tip}
                        aria-label={tip}
                        onClick={() => onPick(day.date)}
                    >
                        <span className="micro ax-h-day__wd">{isToday ? 'Today' : weekdayName(date.getDay(), true)}</span>
                        <span className="readout">{date.getDate()}</span>
                        <span className="ax-h-day__track">
                            <span className="ax-h-day__fill" style={{ height: `${Math.max(4, Math.round((day.contact_count / max) * 100))}%` }} />
                        </span>
                        <span className="micro ax-h-day__count">{day.contact_count}</span>
                    </button>
                );
            })}
        </div>
    );
}
