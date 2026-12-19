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

/**
 * A visit's lasting identity: the airframe and when it was first heard. Its id
 * is not one: a visit still in range has a stand-in id until its row is
 * written, so a pick held by id would drop as soon as that happens.
 */
export function visitKey(contact: Pick<HistoryContact, 'hex' | 'first_seen'>): string {
    return `${contact.hex}@${contact.first_seen}`;
}

/** Where a picked visit stands: picked on this day, closed on purpose, or not picked yet. */
export interface VisitPick {
    date: string;
    /** visitKey() of the visit, or null when the card was closed. */
    key: string | null;
}

/** The visit to show for `date`, honouring a pick made on that day. */
export function resolvePick(
    pick: VisitPick | null,
    date: string,
    contacts: readonly HistoryContact[],
    fallback: () => HistoryContact | null
): HistoryContact | null {
    if (pick && pick.date === date) return pick.key === null ? null : contacts.find(c => visitKey(c) === pick.key) ?? null;
    return fallback();
}
