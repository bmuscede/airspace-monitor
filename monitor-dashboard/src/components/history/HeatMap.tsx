import { Fragment } from 'react';
import { formatClock, weekdayName } from '../../lib/format';

interface HeatMapProps {
    /** [weekday 0 = Sunday][hour] averages. */
    averages: readonly (readonly number[])[];
    days: number;
}

/** Monday first, as the week is read. */
const ROW_ORDER = [1, 2, 3, 4, 5, 6, 0];
const RAMP = [8, 28, 50, 75, 100];

/** Weekday by hour, signal mixed into the surface by share of the busiest cell. */
export function HeatMap({ averages, days }: HeatMapProps) {
    const max = Math.max(...averages.flat(), 0.0001);
    let peak = { value: 0, weekday: 0, hour: 0 };
    averages.forEach((row, weekday) =>
        row.forEach((value, hour) => {
            if (value > peak.value) peak = { value, weekday, hour };
        })
    );

    return (
        <>
            <div
                className="ax-h-heat"
                role="img"
                aria-label={`Average contacts for each hour of each weekday over the last ${days} days`}
            >
                {ROW_ORDER.map(weekday => (
                    <Fragment key={weekday}>
                        <span className="micro ax-h-heat__day">{weekdayName(weekday, true)}</span>
                        {(averages[weekday] ?? []).map((value, hour) => (
                            <span
                                key={hour}
                                className="ax-h-heat__cell"
                                style={{ '--p': `${value ? Math.max(6, Math.round((value / max) * 100)) : 0}%` } as React.CSSProperties}
                                title={`${weekdayName(weekday, true)} ${formatClock(hour * 60)} · ${value.toFixed(1)} on average`}
                            />
                        ))}
                    </Fragment>
                ))}
                <span />
                {Array.from({ length: 24 }, (_, hour) => (
                    <span key={hour} className="micro ax-h-heat__hour">
                        {hour % 3 === 0 ? String(hour).padStart(2, '0') : ''}
                    </span>
                ))}
            </div>
            <div className="ax-h-legend micro">
                <span>
                    {peak.value > 0
                        ? `Busiest: ${weekdayName(peak.weekday)}s at ${formatClock(peak.hour * 60)}, ${peak.value.toFixed(1)} an hour`
                        : 'Nothing logged in these weeks yet'}
                </span>
                <span className="flex-1" />
                <span>Fewer</span>
                <span className="ax-h-legend__ramp" aria-hidden="true">
                    {RAMP.map(p => (
                        <span key={p} style={{ '--p': `${p}%` } as React.CSSProperties} />
                    ))}
                </span>
                <span>More</span>
            </div>
        </>
    );
}
