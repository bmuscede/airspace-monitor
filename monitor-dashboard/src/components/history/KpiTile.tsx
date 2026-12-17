interface KpiTileProps {
    /** Title case: "Busiest Hour". */
    label: string;
    value: string;
    unit?: string;
    /** One line of context: a comparison, a share. */
    note: string;
    /** Values oldest first, drawn as a sparkline in the corner. */
    series?: readonly number[] | null;
}

function sparkPaths(series: readonly number[]): { line: string; area: string } {
    const max = Math.max(...series) || 1;
    const n = series.length;
    const points = series.map((value, k) => [
        (n === 1 ? 50 : (k / (n - 1)) * 100).toFixed(1),
        (26 - (value / max) * 24).toFixed(1),
    ]);
    const line = `M${points.map(point => point.join(' ')).join('L')}`;
    return { line, area: `${line}L100 28L0 28Z` };
}

/** One big number, what it means, and how it moved. */
export function KpiTile({ label, value, unit, note, series }: KpiTileProps) {
    const spark = series && series.length > 0 ? sparkPaths(series) : null;
    return (
        <div className="ax-h-kpi">
            <p className="eyebrow ax-h-kpi__label">{label}</p>
            <p className="ax-h-kpi__value">
                <span className="readout-lg">{value}</span>
                {unit && <span className="micro ax-h-unit">{unit}</span>}
            </p>
            <p className="helper ax-h-kpi__note" title={note}>
                {note}
            </p>
            {spark && (
                <svg className="ax-h-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
                    <path className="ax-h-spark__area" d={spark.area} />
                    <path className="ax-h-spark__line" d={spark.line} />
                </svg>
            )}
        </div>
    );
}
