import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { STATE_TONE } from './types';
import type { StatusState, Tone } from './types';

interface StatusShapeProps {
    state?: StatusState;
    size?: number;
    /** Outline only, for an option that is switched off. */
    hollow?: boolean;
}

/** The shape half of the shape-word-colour code. Colour alone never carries meaning. */
export function StatusShape({ state = 'unknown', size = 10, hollow = false }: StatusShapeProps) {
    const common = {
        fill: hollow || state === 'unknown' ? 'none' : 'currentColor',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        vectorEffect: 'non-scaling-stroke' as const,
    };

    let shape: ReactNode;
    if (state === 'nominal' || state === 'unknown') shape = <circle cx="5" cy="5" r="4" {...common} />;
    else if (state === 'caution') shape = <path d="M5 0.9 L9.3 8.9 H0.7 Z" strokeLinejoin="round" {...common} />;
    else if (state === 'fault') shape = <rect x="1" y="1" width="8" height="8" {...common} />;
    else shape = <path d="M5 0.6 L9.4 5 L5 9.4 L0.6 5 Z" strokeLinejoin="round" {...common} />;

    return (
        <svg className={cx('am-shape', STATE_TONE[state])} width={size} height={size} viewBox="0 0 10 10" aria-hidden="true">
            {shape}
        </svg>
    );
}

interface StatusIndicatorProps {
    state?: StatusState;
    label?: string;
    /** Drawn in its own box, for a page header. */
    boxed?: boolean;
    children: ReactNode;
}

/** A state as shape and word, with an optional label before it. */
export function StatusIndicator({ state = 'unknown', label, boxed = false, children }: StatusIndicatorProps) {
    return (
        <span className={cx('am-status', boxed && 'am-status--boxed')}>
            {label && <span className="am-status__label helper">{label}</span>}
            <span className={cx('am-status__value', STATE_TONE[state])}>
                <StatusShape state={state} />
                <span className="eyebrow">{children}</span>
            </span>
        </span>
    );
}

interface TagProps {
    tone?: Tone;
    shape?: StatusState;
    title?: string;
    children: ReactNode;
}

export function Tag({ tone = 'neutral', shape, title, children }: TagProps) {
    return (
        <span className={cx('am-tag', 'micro', `am-tag--${tone}`)} title={title}>
            {shape && <StatusShape state={shape} size={8} />}
            {children}
        </span>
    );
}
