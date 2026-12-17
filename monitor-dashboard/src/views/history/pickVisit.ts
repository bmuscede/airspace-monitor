import type { HistoryContact } from '../../api/types';
import type { Reference } from '../../lib/reference';

/**
 * The visit a day opens on, so the card is never empty on arrival: the latest
 * finished arrival by an airline with a mark on file that stayed a while,
 * else simply the latest visit.
 */
export function defaultVisit(contacts: readonly HistoryContact[], reference: Reference): HistoryContact | null {
    for (let i = contacts.length - 1; i >= 0; i -= 1) {
        const contact = contacts[i];
        const minutes = (contact.last_seen - contact.first_seen) / 60;
        if (contact.closed && contact.kind === 'arrival' && reference.airline(contact.operator)?.logo_url && minutes >= 15) {
            return contact;
        }
    }
    return contacts[contacts.length - 1] ?? null;
}

/** Where a picked visit stands: picked on this day, closed on purpose, or not picked yet. */
export interface VisitPick {
    date: string;
    /** null: the card was closed. */
    id: number | null;
}

/** The visit to show for `date`, honouring a pick made on that day. */
export function resolvePick(
    pick: VisitPick | null,
    date: string,
    contacts: readonly HistoryContact[],
    fallback: () => HistoryContact | null
): HistoryContact | null {
    if (pick && pick.date === date) return pick.id === null ? null : contacts.find(c => c.id === pick.id) ?? null;
    return fallback();
}
