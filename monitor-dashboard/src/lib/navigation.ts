import { Clock, LayoutDashboard, Settings, Terminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * The whole navigation model. Every section is a page of its own with at most
 * one level of pages beneath it; the hash route (#/history/logbook) is the
 * view id with dots turned into slashes.
 */

export const VIEWS = [
    'dashboard',
    'dashboard.aircraft',
    'history',
    'history.logbook',
    'history.timeline',
    'logs',
    'settings',
    'settings.backend',
    'settings.splitflap',
    'settings.network',
    'settings.system',
] as const;

export type View = (typeof VIEWS)[number];

export type SectionId = 'dashboard' | 'history' | 'logs' | 'settings';

export interface NavPage {
    view: View;
    label: string;
}

export interface NavSection {
    id: SectionId;
    label: string;
    icon: LucideIcon;
    /** The section's own overview. */
    view: View;
    pages: readonly NavPage[];
}

/** Monitor sections first, then Settings below a hairline. */
export const NAV_GROUPS: readonly (readonly NavSection[])[] = [
    [
        {
            id: 'dashboard',
            label: 'Dashboard',
            icon: LayoutDashboard,
            view: 'dashboard',
            pages: [{ view: 'dashboard.aircraft', label: 'Aircraft' }],
        },
        {
            id: 'history',
            label: 'History',
            icon: Clock,
            view: 'history',
            pages: [
                { view: 'history.logbook', label: 'Logbook' },
                { view: 'history.timeline', label: 'Timeline' },
            ],
        },
        { id: 'logs', label: 'Live Logs', icon: Terminal, view: 'logs', pages: [] },
    ],
    [
        {
            id: 'settings',
            label: 'Settings',
            icon: Settings,
            view: 'settings',
            pages: [
                { view: 'settings.backend', label: 'Backend' },
                { view: 'settings.splitflap', label: 'Split-Flap' },
                { view: 'settings.network', label: 'Network' },
                { view: 'settings.system', label: 'System' },
            ],
        },
    ],
];

export const DEFAULT_VIEW: View = 'dashboard';

export function isView(value: string): value is View {
    return (VIEWS as readonly string[]).includes(value);
}

export function sectionOf(view: View): SectionId {
    return view.split('.')[0] as SectionId;
}

/** Pages that fill the window rather than scrolling past it. */
const FULL_HEIGHT: ReadonlySet<View> = new Set<View>(['dashboard', 'logs', 'history.logbook', 'history.timeline']);

export function isFullHeight(view: View): boolean {
    return FULL_HEIGHT.has(view);
}

export function viewToHash(view: View): string {
    return `#/${view.replace('.', '/')}`;
}

export function hashToView(hash: string): View {
    const candidate = hash.replace(/^#\/?/, '').replace('/', '.');
    return isView(candidate) ? candidate : DEFAULT_VIEW;
}
