/** Number inputs hold NaN while empty; render that as a blank field. */
export function numberValue(value: number): number | string {
    return Number.isFinite(value) ? value : '';
}

/** An empty number field is NaN, so validation flags it rather than silently saving a zero. */
export function parseNumberInput(raw: string): number {
    return raw === '' ? Number.NaN : Number(raw);
}
