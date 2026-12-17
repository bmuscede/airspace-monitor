import type { ReactNode } from 'react';
import { Plane, X } from 'lucide-react';
import type { AirlineInfo } from '../../api/types';
import { cx } from '../../lib/cx';
import { Button, Icon } from '../ui';
import { AirlineMark } from './AirlineMark';

export interface TicketPort {
    code: string;
    city: string;
    name: string;
}

export interface TicketReadout {
    label: string;
    value: ReactNode;
    unit?: string;
    /** Let the value wrap (a position), rather than truncate. */
    wrap?: boolean;
}

/** Everything the card shows, independent of whether it is a live flight or a logged visit. */
export interface TicketContent {
    /** Small line over the callsign: "Selected Flight", "Today, 17:31". */
    kicker: string;
    callsign: string;
    /** The airline, for its mark; null draws the plane icon. */
    airline: AirlineInfo | null;
    /** The airline's name, or why there is none. */
    operatorText: string;
    operatorKnown: boolean;
    route: { from: TicketPort; to: TicketPort } | null;
    /** Shown in place of the route when there is none. */
    noRouteHelp: string;
    readouts: TicketReadout[];
    typeName: string;
    typeLine: string;
    hexLine: string;
    /** Seeds the decorative barcode, so each airframe or flight keeps its own. */
    barcodeSeed: string;
}

interface FlightTicketProps {
    content: TicketContent;
    /** wide: a strip under the radar or the logbook. tall: a column beside the timeline. */
    variant: 'wide' | 'tall';
    /** Names the card for assistive tech: "Selected flight", "Logged visit". */
    label: string;
    /** A finished visit draws its route solid; a live one dashed. */
    routeComplete?: boolean;
    closeTitle: string;
    onClose: () => void;
}

/** 36 bars of one to three pixels, from an FNV-1a hash of the seed. */
function barcode(seed: string): { width: number; gap: number }[] {
    let hash = 2166136261;
    for (const ch of seed) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
    return Array.from({ length: 36 }, () => {
        hash = (Math.imul(hash, 1103515245) + 12345) >>> 0;
        return { width: 1 + ((hash >>> 16) % 3), gap: 1 + ((hash >>> 22) % 2) };
    });
}

/**
 * The flight card, after the e-ink boarding pass: who, where from and to, how
 * it is flying, and a torn-off stub for the airframe.
 */
export function FlightTicket({ content, variant, label, routeComplete = false, closeTitle, onClose }: FlightTicketProps) {
    const line = cx('ax-ticket__line', routeComplete && 'ax-ticket__line--done');

    return (
        <article className={cx('ax-ticket', `ax-ticket--${variant}`)} aria-label={label}>
            <div className="ax-ticket__main">
                <div className="ax-ticket__id">
                    <AirlineMark airline={content.airline} size="ticket" />
                    <div className="ax-ticket__who">
                        <p className="eyebrow ax-ticket__kicker">{content.kicker}</p>
                        <p className="readout-lg ax-ticket__callsign">{content.callsign}</p>
                        <p className={cx('label', 'ax-ticket__airline', !content.operatorKnown && 'ax-ticket__airline--none')}>
                            {content.operatorText}
                        </p>
                    </div>
                </div>

                {content.route ? (
                    <div className="ax-ticket__route">
                        <div className="ax-ticket__port">
                            <span className="readout-lg">{content.route.from.code}</span>
                            <span className="label">{content.route.from.city}</span>
                            <span className="helper">{content.route.from.name}</span>
                        </div>
                        <div className="ax-ticket__path" aria-hidden="true">
                            <span className={line} />
                            <Icon icon={Plane} size={20} />
                            <span className={line} />
                        </div>
                        <div className="ax-ticket__port ax-ticket__port--to">
                            <span className="readout-lg">{content.route.to.code}</span>
                            <span className="label">{content.route.to.city}</span>
                            <span className="helper">{content.route.to.name}</span>
                        </div>
                    </div>
                ) : (
                    <div className="ax-ticket__noroute">
                        <span className="label">Route Unknown</span>
                        <span className="helper">{content.noRouteHelp}</span>
                    </div>
                )}

                <dl className="ax-ticket__telemetry">
                    {content.readouts.map(readout => (
                        <div key={readout.label} className="ax-ticket__readout">
                            <dt className="eyebrow">{readout.label}</dt>
                            <dd className={cx('readout', readout.wrap && 'ax-ticket__wrap')}>
                                {readout.value}
                                {readout.unit && <span className="micro ax-ticket__unit">{readout.unit}</span>}
                            </dd>
                        </div>
                    ))}
                </dl>
            </div>

            <div className="ax-ticket__stub">
                <p className="eyebrow ax-ticket__kicker">Aircraft</p>
                <p className="label">{content.typeName}</p>
                <p className="code ax-ticket__muted">{content.typeLine}</p>
                <div className="ax-ticket__barcode" aria-hidden="true">
                    {barcode(content.barcodeSeed).map((bar, index) => (
                        <span key={index} style={{ width: bar.width, marginRight: bar.gap }} />
                    ))}
                </div>
                <p className="micro ax-ticket__muted">{content.hexLine}</p>
            </div>

            <div className="ax-ticket__close">
                <Button variant="ghost" size="sm" icon={X} iconOnly title={closeTitle} aria-label={closeTitle} onClick={onClose} />
            </div>
        </article>
    );
}
