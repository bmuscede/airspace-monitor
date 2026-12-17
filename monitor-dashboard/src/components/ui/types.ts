/**
 * Every state is drawn three ways: shape, word and colour.
 * ● nominal, ▲ caution, ■ fault, ◆ info, ○ unknown.
 */
export type StatusState = 'nominal' | 'caution' | 'fault' | 'info' | 'unknown';

export type Tone = 'neutral' | 'signal' | 'caution' | 'fault' | 'info';

/** The text colour class for a state, for icons and words drawn in it. */
export const STATE_TONE: Record<StatusState, string> = {
    nominal: 'am-tone-signal',
    caution: 'am-tone-caution',
    fault: 'am-tone-fault',
    info: 'am-tone-info',
    unknown: 'am-tone-muted',
};
