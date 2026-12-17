import { useEffect, useRef } from 'react';
import { Plane } from 'lucide-react';
import { cx } from '../../lib/cx';
import { formatNumber } from '../../lib/format';
import { callsignOf, formatRange, hasCallsign } from '../../lib/radar';
import { EmptyState, Tag } from '../../components/ui';
import { known } from '../../types';
import type { Flight } from '../../types';

interface TargetListProps {
    /** Closest first. */
    flights: readonly Flight[];
    selectedHex: string | null;
    onSelect: (hex: string | null) => void;
    rangeNm: number;
}

/** One strip per aircraft: callsign, type, range, altitude, speed. Selection is shared with the scope. */
export function TargetList({ flights, selectedHex, onSelect, rangeNm }: TargetListProps) {
    const listRef = useRef<HTMLDivElement>(null);

    // A target picked on the scope may be below the fold of the list: bring its strip into view.
    // Only the list's own scroller moves (scrollIntoView would also nudge the map's clipped layout).
    useEffect(() => {
        const list = listRef.current;
        const strip = list?.querySelector<HTMLElement>('.am-strip[aria-pressed="true"]');
        const scroller = list?.closest<HTMLElement>('.am-panel__body');
        if (!list || !strip || !scroller) return;
        const head = list.querySelector<HTMLElement>('.am-strip--head')?.offsetHeight ?? 0;
        const view = scroller.getBoundingClientRect();
        const box = strip.getBoundingClientRect();
        if (box.top < view.top + head) scroller.scrollTop -= view.top + head - box.top;
        else if (box.bottom > view.bottom) scroller.scrollTop += box.bottom - view.bottom;
    }, [selectedHex]);

    if (flights.length === 0) {
        return (
            <EmptyState icon={Plane} title="No Aircraft in Range">
                Contacts appear here as soon as the receiver hears them. The scope is set to {formatRange(rangeNm)} NM.
            </EmptyState>
        );
    }

    return (
        <div ref={listRef} className="am-strips" role="list">
            <div className="am-strip am-strip--head eyebrow" aria-hidden="true">
                <span>Callsign</span>
                <span>Type</span>
                <span className="am-strip__num">Range</span>
                <span className="am-strip__num">Alt</span>
                <span className="am-strip__num">Speed</span>
            </div>
            {flights.map(flight => {
                const isSelected = flight.hex === selectedHex;
                return (
                    <button
                        key={flight.hex}
                        type="button"
                        role="listitem"
                        aria-pressed={isSelected}
                        className="am-strip"
                        onClick={() => onSelect(isSelected ? null : flight.hex)}
                    >
                        <span className={cx('am-strip__callsign readout', !hasCallsign(flight) && 'am-strip__callsign--hex')}>
                            {callsignOf(flight)}
                        </span>
                        <span>
                            <Tag>{known(flight.type) ?? '—'}</Tag>
                        </span>
                        <span className="am-strip__num code">
                            {flight.distance.toFixed(1)}
                            <span className="am-strip__unit micro">NM</span>
                        </span>
                        <span className="am-strip__num code">
                            {formatNumber(flight.altitude)}
                            <span className="am-strip__unit micro">ft</span>
                        </span>
                        <span className="am-strip__num code">
                            {flight.speed}
                            <span className="am-strip__unit micro">kts</span>
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
