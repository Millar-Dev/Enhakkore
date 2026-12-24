import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';

/**
 * People who deleted their account and are still owed money or hold a paid
 * ticket. Their debts stay; the contact details left on a ticket are shown to
 * nobody in passing (POST /cc/refunds-due/:id/contact shows them, with a reason
 * and an audit entry, while money is owed).
 */
export const DELETED_HOLDER = 'Account deleted';

/** Deletion replaces the sign-in email with an address at this domain, which can never receive mail. */
export const ERASED_EMAIL_DOMAIN = '@deleted.invalid';

/**
 * A deleted account, also when an older bug set its status back (Repair 4 Part B, B1): deletion is final.
 * It can never sign in, recover a password or be reactivated; the person registers again as a new member.
 */
export function isDeletedAccount(user: { status?: string | null; email?: string | null }) {
  return user.status === 'DELETED' || !!user.email?.toLowerCase().endsWith(ERASED_EMAIL_DOMAIN);
}

/** The refusal for any attempt to bring a deleted account back. */
export const DELETION_IS_FINAL = 'This account was deleted by its owner. Deleted accounts cannot be reactivated or recovered; the person can register again as a new member.';

/** Which of these accounts have been deleted. */
export async function deletedAmong(userIds: (string | null)[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  const deleted = new Set<string>();
  // In parts: one question to the database may name only so many.
  for (let i = 0; i < ids.length; i += 500) {
    for (const user of await prisma.user.findMany({ where: { id: { in: ids.slice(i, i + 500) }, status: 'DELETED' }, select: { id: true } })) deleted.add(user.id);
  }
  return deleted;
}

/** `notes` is what the person wrote when they booked: it may hold a second number. */
type Contacts = { userId: string | null; name: string; phone: string; email: string | null; notes?: string | null };

/** The row without the contact details of a deleted account. */
export function withoutContacts<T extends Contacts>(row: T, deleted: Set<string>) {
  const accountDeleted = !!row.userId && deleted.has(row.userId);
  return { ...row, accountDeleted, ...(accountDeleted ? { name: DELETED_HOLDER, phone: '', email: null, ...('notes' in row ? { notes: null } : {}) } : {}) };
}

type Traveller = { fullName: string; phone: string | null; email: string | null; notes: string | null };
type TripBooking = { userId: string; contactPhone: string | null; notes: string | null; travellerList: Traveller[] };

/** The same for trip bookings. The people on one are numbered, so that staff can still tell them apart. */
export async function bookingsWithoutContacts<T extends TripBooking>(rows: T[]): Promise<(T & { accountDeleted: boolean })[]> {
  const deleted = await deletedAmong(rows.map((row) => row.userId));
  return rows.map((row) =>
    deleted.has(row.userId)
      ? { ...row, accountDeleted: true, contactPhone: null, notes: null, travellerList: row.travellerList.map((person, i) => ({ ...person, fullName: `Traveller ${i + 1}`, phone: null, email: null, notes: null })) }
      : { ...row, accountDeleted: false },
  );
}

type LedgerLine = { bookingId: string | null; registrationId: string | null; counterparty: string | null };

/** Which of these bookings and tickets belong to a deleted account. */
async function ownedByDeleted(lines: LedgerLine[]): Promise<Set<string>> {
  const ids = (key: 'bookingId' | 'registrationId') => [...new Set(lines.flatMap((line) => line[key] ?? []))];
  const owners: { id: string; userId: string | null }[] = [];
  const [bookings, tickets] = [ids('bookingId'), ids('registrationId')];
  for (let i = 0; i < Math.max(bookings.length, tickets.length); i += 500) {
    const select = { id: true, userId: true } as const;
    owners.push(
      ...(await prisma.booking.findMany({ where: { id: { in: bookings.slice(i, i + 500) } }, select })),
      ...(await prisma.eventRegistration.findMany({ where: { id: { in: tickets.slice(i, i + 500) } }, select })),
    );
  }
  const deleted = await deletedAmong(owners.map((owner) => owner.userId));
  return new Set(owners.filter((owner) => owner.userId && deleted.has(owner.userId)).map((owner) => owner.id));
}

/** Lines of the books without the name of a payer who deleted their account. What is stored stays as it was written. */
export async function linesWithoutNames<T extends LedgerLine>(lines: T[]): Promise<T[]> {
  const gone = await ownedByDeleted(lines);
  return gone.size === 0 ? lines : lines.map((line) => (gone.has(line.bookingId ?? line.registrationId ?? '') ? { ...line, counterparty: DELETED_HOLDER } : line));
}
export const lineWithoutName = async <T extends LedgerLine>(line: T): Promise<T> => (await linesWithoutNames([line]))[0]!;

/** Lines whose payer's name matches a search, but deleted their account: the search must not find them by it. */
export async function linesHiddenFromSearch(q: string): Promise<string[]> {
  const matched = await prisma.financeTransaction.findMany({ where: { counterparty: textContains(q), OR: [{ bookingId: { not: null } }, { registrationId: { not: null } }] }, select: { id: true, bookingId: true, registrationId: true, counterparty: true } });
  const gone = await ownedByDeleted(matched);
  return matched.filter((line) => gone.has(line.bookingId ?? line.registrationId ?? '')).map((line) => line.id);
}
