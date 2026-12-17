import type { StatusState } from '../components/ui';
import type { AircraftDbStatus, GitStatus, ReceiverStatus, ServiceStatus } from '../types';

/**
 * Each status as the shape-word-colour the design system draws it with.
 * Words are title case: they are status words, not sentences.
 */
export interface StatusView {
    state: StatusState;
    text: string;
}

export const SERVICE_STATUS: Record<ServiceStatus, StatusView> = {
    checking: { state: 'unknown', text: 'Checking' },
    online: { state: 'nominal', text: 'Online' },
    offline: { state: 'fault', text: 'Offline' },
    restarting: { state: 'caution', text: 'Restarting' },
};

export const RECEIVER_STATUS: Record<ReceiverStatus, StatusView> = {
    checking: { state: 'unknown', text: 'Checking' },
    connected: { state: 'nominal', text: 'Connected' },
    disconnected: { state: 'fault', text: 'Disconnected' },
    unknown: { state: 'unknown', text: 'Unknown' },
};

export const GIT_STATUS: Record<GitStatus, StatusView> = {
    idle: { state: 'unknown', text: 'Idle' },
    pulling: { state: 'caution', text: 'Pulling' },
    updated: { state: 'nominal', text: 'Updated (main)' },
    failed: { state: 'fault', text: 'Failed' },
};

export const AIRCRAFT_DB_STATUS: Record<AircraftDbStatus, StatusView> = {
    current: { state: 'nominal', text: 'Up to Date' },
    updating: { state: 'caution', text: 'Updating' },
    failed: { state: 'fault', text: 'Failed' },
};
