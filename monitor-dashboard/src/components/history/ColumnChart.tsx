export interface ChartColumn {
    value: number;
    /** today: the bucket under way. gap: the receiver went quiet. ahead: not happened yet. */
    kind: 'normal' | 'today' | 'gap' | 'ahead';
    tip: string;
    /** A word over the column, for a gap. */
    flag?: string;
    /** An axis label under the column, if this one gets one. */
    xLabel?: string;
    isToday?: boolean;
}

interface ColumnChartProps {
    columns: readonly ChartColumn[];
    /** The dashed reference line, and its label. */
    reference: number;
    referenceLabel: string;
    /** Describes the whole chart for assistive tech. */
    label: string;
}

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

/** One hue, 2px gaps, rounded tops on a single baseline, and a dashed average. */
export function ColumnChart({ columns, reference, referenceLabel, label }: ColumnChartProps) {
    const max = Math.max(...columns.map(column => column.value), reference, 1);
    const step = STEPS.find(s => max / s <= 4) ?? STEPS[STEPS.length - 1];
    const top = Math.ceil((max * 1.12) / step) * step;
    const ticks: number[] = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    const pct = (value: number) => `${((value / top) * 100).toFixed(2)}%`;

    return (
        <div className="ax-h-chart" role="img" aria-label={label}>
            <div className="ax-h-chart__y">
                {ticks.map(tick => (
                    <span key={tick} className="micro ax-h-chart__ylabel" style={{ bottom: pct(tick) }}>
                        {tick}
                    </span>
                ))}
            </div>
            <div className="ax-h-chart__plot">
                {ticks.map(tick => (
                    <span key={tick} className="ax-h-chart__grid" style={{ bottom: pct(tick) }} />
                ))}
                <div className="ax-h-chart__bars">
                    {columns.map((column, index) => (
                        <div key={index} className="ax-h-chart__slot" data-kind={column.kind}>
                            {column.flag && <span className="micro ax-h-chart__flag">{column.flag}</span>}
                            <span className="ax-h-chart__bar" style={{ height: pct(column.value) }}>
                                <span className="micro ax-h-tip">{column.tip}</span>
                            </span>
                        </div>
                    ))}
                </div>
                <div className="ax-h-chart__ref" style={{ bottom: pct(reference) }}>
                    <span className="micro ax-h-chart__reflabel">{referenceLabel}</span>
                </div>
            </div>
            <div className="ax-h-chart__x">
                {columns.map((column, index) =>
                    column.xLabel ? (
                        <span
                            key={index}
                            className="micro ax-h-chart__xl"
                            data-today={column.isToday ? 'true' : 'false'}
                            style={{ left: `${(((index + 0.5) / columns.length) * 100).toFixed(2)}%` }}
                        >
                            {column.xLabel}
                        </span>
                    ) : null
                )}
            </div>
        </div>
    );
}
