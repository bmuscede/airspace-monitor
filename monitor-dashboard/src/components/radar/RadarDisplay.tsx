import { useState } from 'react';
import { cx } from '../../lib/cx';
import { formatNumber } from '../../lib/format';
import {
    SCOPE_EXTENT,
    SCOPE_RADIUS,
    callsignOf,
    formatRange,
    leaderLength,
    projectTarget,
    resolveMaxRange,
} from '../../lib/radar';
import { usePrefersReducedMotion } from '../../lib/useReducedMotion';
import type { Flight } from '../../types';

interface RadarDisplayProps {
    flights: readonly Flight[];
    maxRadarRange: number;
    selectedHex: string | null;
    onSelect: (hex: string | null) => void;
    /** The turning sweep. Off holds it still; reduced motion always does. */
    animate?: boolean;
}

const RING_FRACTIONS = [0.25, 0.5, 0.75, 1];

/** Aircraft glyph, pointing along its own forward direction (up / north). */
const GLYPH = 'M 0 -2.6 L 2 2.4 L 0 1.1 L -2 2.4 Z';

const LABEL_FONT_SIZE = 5;
/** Monospace advance width at LABEL_FONT_SIZE, used to size label backdrops. */
const LABEL_CHAR_WIDTH = LABEL_FONT_SIZE * 0.62;

/** Bezel ticks every 5°, longer every 30°. */
const TICKS = Array.from({ length: 72 }, (_, i) => {
    const deg = i * 5;
    const major = deg % 30 === 0;
    const rad = (deg * Math.PI) / 180;
    const inner = SCOPE_RADIUS - (major ? 5 : 2.5);
    return {
        deg,
        major,
        x1: inner * Math.sin(rad),
        y1: -inner * Math.cos(rad),
        x2: SCOPE_RADIUS * Math.sin(rad),
        y2: -SCOPE_RADIUS * Math.cos(rad),
    };
});

const CARDINALS = [
    { label: 'N', dx: 0, dy: -1 },
    { label: 'E', dx: 1, dy: 0 },
    { label: 'S', dx: 0, dy: 1 },
    { label: 'W', dx: -1, dy: 0 },
];

/**
 * The scope: range rings in the configured range, a bezel, the sweep, and
 * every target as a heading-rotated glyph with a trail of its last minute.
 * Selection is shared with the target list; clicking the face clears it.
 */
export default function RadarDisplay({ flights, maxRadarRange, selectedHex, onSelect, animate = true }: RadarDisplayProps) {
    const [hoveredHex, setHoveredHex] = useState<string | null>(null);
    const reducedMotion = usePrefersReducedMotion();

    const maxRange = resolveMaxRange(maxRadarRange);
    const targets = flights.filter(f => Number.isFinite(f.distance) && f.distance <= maxRange);
    const count = targets.length;
    const sweep = animate && !reducedMotion;
    const ariaLabel = `Airspace radar, ${count === 0 ? 'no aircraft' : count === 1 ? '1 aircraft' : `${count} aircraft`} within ${formatRange(maxRange)} nautical miles`;

    return (
        <div className="am-radar">
            <svg
                role="img"
                aria-label={ariaLabel}
                viewBox={`${-SCOPE_EXTENT} ${-SCOPE_EXTENT} ${SCOPE_EXTENT * 2} ${SCOPE_EXTENT * 2}`}
                onClick={() => onSelect(null)}
            >
                <defs>
                    {/* Fades the sweep away from its leading edge (due north) back to its tail. */}
                    <linearGradient
                        id="am-sweep"
                        gradientUnits="userSpaceOnUse"
                        x1="0"
                        y1={-SCOPE_RADIUS}
                        x2={-SCOPE_RADIUS * 0.707}
                        y2={-SCOPE_RADIUS * 0.707}
                    >
                        <stop offset="0%" className="am-radar__sweep-stop" stopOpacity="0.28" />
                        <stop offset="100%" className="am-radar__sweep-stop" stopOpacity="0" />
                    </linearGradient>
                </defs>

                <circle r={SCOPE_RADIUS} className="am-radar__face" vectorEffect="non-scaling-stroke" />
                {RING_FRACTIONS.map(fraction => (
                    <circle key={fraction} r={SCOPE_RADIUS * fraction} className="am-radar__ring" vectorEffect="non-scaling-stroke" />
                ))}
                <line x1="0" y1={-SCOPE_RADIUS} x2="0" y2={SCOPE_RADIUS} className="am-radar__ring" vectorEffect="non-scaling-stroke" />
                <line x1={-SCOPE_RADIUS} y1="0" x2={SCOPE_RADIUS} y2="0" className="am-radar__ring" vectorEffect="non-scaling-stroke" />
                {TICKS.map(tick => (
                    <line
                        key={tick.deg}
                        className={cx('am-radar__tick', tick.major && 'am-radar__tick--major')}
                        x1={tick.x1}
                        y1={tick.y1}
                        x2={tick.x2}
                        y2={tick.y2}
                        vectorEffect="non-scaling-stroke"
                    />
                ))}
                {RING_FRACTIONS.map(fraction => (
                    <text key={fraction} x="3" y={-SCOPE_RADIUS * fraction + 7} className="am-radar__ringlabel">
                        {formatRange(maxRange * fraction)}
                    </text>
                ))}
                {CARDINALS.map(({ label, dx, dy }) => (
                    <text
                        key={label}
                        x={dx * (SCOPE_RADIUS + 7)}
                        y={dy * (SCOPE_RADIUS + 7)}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="am-radar__cardinal"
                    >
                        {label}
                    </text>
                ))}

                {/*
                  The rotation centre is given in the SMIL transform rather than
                  CSS: with a viewBox whose origin is not 0 0, transform-origin
                  resolves against the wrong point.
                */}
                <path
                    className="am-radar__sweep"
                    d={`M 0 0 L ${-SCOPE_RADIUS * 0.707} ${-SCOPE_RADIUS * 0.707} A ${SCOPE_RADIUS} ${SCOPE_RADIUS} 0 0 1 0 ${-SCOPE_RADIUS} Z`}
                    fill="url(#am-sweep)"
                >
                    {sweep && (
                        <animateTransform
                            attributeName="transform"
                            type="rotate"
                            from="0 0 0"
                            to="360 0 0"
                            dur="4s"
                            repeatCount="indefinite"
                        />
                    )}
                </path>

                <circle r="5" className="am-radar__home-ring" vectorEffect="non-scaling-stroke" />
                <circle r="1.8" className="am-radar__home" />

                {targets.map(flight => {
                    const { x, y } = projectTarget(flight.distance, flight.bearing, maxRange);
                    const heading = Number.isFinite(flight.heading) ? flight.heading : 0;
                    const leader = leaderLength(flight.speed, maxRange);
                    const isSelected = flight.hex === selectedHex;
                    const isActive = isSelected || flight.hex === hoveredHex;
                    const callsign = callsignOf(flight);
                    const lines = [callsign, `${formatNumber(flight.altitude)}ft · ${flight.speed}kts`];
                    const width = Math.max(...lines.map(line => line.length)) * LABEL_CHAR_WIDTH + 4;
                    // Labels on the right half flip left, so they never run off the scope.
                    const labelX = x > 40 ? -7 - width : 7;

                    return (
                        <g
                            key={flight.hex}
                            transform={`translate(${x} ${y})`}
                            className={cx('am-radar__target', isActive && 'am-radar__target--active')}
                            onClick={event => {
                                event.stopPropagation();
                                onSelect(isSelected ? null : flight.hex);
                            }}
                            onMouseEnter={() => setHoveredHex(flight.hex)}
                            onMouseLeave={() => setHoveredHex(current => (current === flight.hex ? null : current))}
                        >
                            <title>{callsign}</title>
                            {/* Generous, invisible hit area: the glyph itself is tiny. */}
                            <circle r="8" fill="transparent" />
                            {isSelected && (
                                <rect x="-6.5" y="-6.5" width="13" height="13" className="am-radar__select" vectorEffect="non-scaling-stroke" />
                            )}
                            <g transform={`rotate(${heading})`}>
                                {leader > 0 && (
                                    <line x1="0" y1="0" x2="0" y2={-leader} className="am-radar__leader" vectorEffect="non-scaling-stroke" />
                                )}
                                <path d={GLYPH} className="am-radar__glyph" />
                            </g>
                            {isActive && (
                                <g pointerEvents="none">
                                    <rect x={labelX} y="-10" width={width} height="15" rx="1" className="am-radar__labelbox" vectorEffect="non-scaling-stroke" />
                                    <text x={labelX + 2} y="-4.5" className="am-radar__labeltext">
                                        {lines[0]}
                                    </text>
                                    <text x={labelX + 2} y="1.5" className="am-radar__labeldata">
                                        {lines[1]}
                                    </text>
                                </g>
                            )}
                        </g>
                    );
                })}
            </svg>
            {count === 0 && <p className="am-radar__empty helper">No Aircraft in Range</p>}
        </div>
    );
}
