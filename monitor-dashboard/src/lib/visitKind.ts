import { ArrowRight, PlaneLanding, PlaneTakeoff, RotateCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { VisitKind } from '../api/types';

/** How each kind of visit is named, keyed, and drawn. */
export const VISIT_KINDS: readonly VisitKind[] = ['arrival', 'departure', 'overflight', 'local'];

export const VISIT_KIND_LABEL: Record<VisitKind, string> = {
    arrival: 'Arriving',
    departure: 'Leaving',
    overflight: 'Passing Over',
    local: 'Local',
};

/** The one-character key on timeline bars. */
export const VISIT_KIND_GLYPH: Record<VisitKind, string> = {
    arrival: '↓',
    departure: '↑',
    overflight: '→',
    local: '○',
};

export const VISIT_KIND_ICON: Record<VisitKind, LucideIcon> = {
    arrival: PlaneLanding,
    departure: PlaneTakeoff,
    overflight: ArrowRight,
    local: RotateCw,
};
