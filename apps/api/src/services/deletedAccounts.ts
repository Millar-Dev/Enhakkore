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

/* ---------------------- Repair 4 Part B, Step 4 (B8–B12) ---------------------- */

/** How a person who deleted their account is named wherever their own name was shown. */
export const DELETED_PERSON = 'Deleted member';

/** An enquiry of a deleted account, as anyone in the team reads it: what is needed to manage and close it stays. */
export const DELETED_ENQUIRER = 'Deleted account';
type EnquiryContacts = { userId: string | null; name: string; phone: string | null; email: string | null; message: string; details: unknown };
export function enquiryWithoutContacts<T extends EnquiryContacts>(row: T, deleted: Set<string>): T & { accountDeleted: boolean } {
  const accountDeleted = !!row.userId && deleted.has(row.userId);
  return { ...row, accountDeleted, ...(accountDeleted ? { name: DELETED_ENQUIRER, phone: null, email: null, message: '', details: {} } : {}) };
}

/** Ids of the rows (from these) whose person deleted their account, by the given owner of each row. */
export async function rowsOfDeleted<T>(rows: T[], ownerOf: (row: T) => string | null | undefined): Promise<Set<T>> {
  const deleted = await deletedAmong(rows.map((row) => ownerOf(row) ?? null));
  return new Set(rows.filter((row) => { const owner = ownerOf(row); return !!owner && deleted.has(owner); }));
}

/** Search terms must not find a deleted person by details no longer shown: ids of the rows a text search matched only by them. */
const OWNER_OPTIONAL = new Set(['enquiry', 'customTripRequest']);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function contactSearchWhere(model: 'enquiry' | 'organiserApplication' | 'customTripRequest' | 'esportsOrganiser', fields: string[], q: string): Promise<any> {
  const byContact = { OR: fields.map((field) => ({ [field]: textContains(q) })) };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const matched: { userId: string | null }[] = await (prisma as any)[model].findMany({ where: OWNER_OPTIONAL.has(model) ? { AND: [byContact, { userId: { not: null } }] } : byContact, distinct: ['userId'], select: { userId: true } });
  const gone = [...(await deletedAmong(matched.map((row) => row.userId)))];
  if (!gone.length) return byContact;
  return { AND: [byContact, OWNER_OPTIONAL.has(model) ? { OR: [{ userId: null }, { userId: { notIn: gone } }] } : { userId: { notIn: gone } }] };
}

/* Host applications (B9) */
type Application = { userId?: string; legalName: string; phone: string; email: string; description?: string | null; links?: string | null; city?: string | null };
export function applicationWithoutContacts<T extends Application>(row: T, deleted: boolean): T & { accountDeleted: boolean } {
  if (!deleted) return { ...row, accountDeleted: false };
  return { ...row, accountDeleted: true, legalName: DELETED_PERSON, phone: '', email: '', ...('description' in row ? { description: '' } : {}), ...('links' in row ? { links: null } : {}) };
}

/* Donations (B10): anonymous donors always, deleted donors too. Amounts, references and checks stay. */
type DonationRow = { userId: string | null; anonymous: boolean; donorName: string | null; donorPhone: string | null; donorEmail: string | null; message?: string | null };
export const ANONYMOUS_DONOR = 'Anonymous';
export async function donationsWithoutDonors<T extends DonationRow>(rows: T[]): Promise<(T & { donorHidden: 'ANONYMOUS' | 'DELETED' | null })[]> {
  const deleted = await deletedAmong(rows.map((row) => row.userId));
  return rows.map((row) => {
    const hidden = row.userId && deleted.has(row.userId) ? 'DELETED' : row.anonymous ? 'ANONYMOUS' : null;
    if (!hidden) return { ...row, donorHidden: null };
    return { ...row, donorHidden: hidden, donorName: hidden === 'DELETED' ? DELETED_PERSON : ANONYMOUS_DONOR, donorPhone: null, donorEmail: null, ...(hidden === 'DELETED' && 'message' in row ? { message: null } : {}) };
  });
}
export const donationWithoutDonor = async <T extends DonationRow>(row: T) => (await donationsWithoutDonors([row]))[0]!;

/** A donation search by donor name or phone finds only donors who are still named. */
export async function donorSearchWhere(q: string) {
  const byDonor = { OR: [{ donorName: textContains(q) }, { donorPhone: textContains(q) }, { donorEmail: textContains(q) }] };
  const matched = await prisma.donation.findMany({ where: { AND: [byDonor, { userId: { not: null } }] }, distinct: ['userId'], select: { userId: true } });
  const gone = [...(await deletedAmong(matched.map((row) => row.userId)))];
  return { OR: [{ reference: textContains(q) }, { AND: [byDonor, { anonymous: false }, { OR: [{ userId: null }, { userId: { notIn: gone } }] }] }] };
}

/* Organiser contacts (B11): the team-only contact fields of listings made by a member who has since deleted their account. */
type Listing = Record<string, any>;
const LISTING_CONTACTS: Record<string, { fields: string[]; owner: (row: Listing) => string | null | undefined }> = {
  activities: { fields: ['organiserName', 'organiserPhone'], owner: (row) => (row.source === 'ADMIN' ? null : row.organiserUserId ?? row.createdById) },
  communities: { fields: ['contactName', 'contactPhone'], owner: (row) => row.createdById },
  tournaments: { fields: ['contactName', 'contactPhone', 'contactEmail'], owner: (row) => row.createdById },
};
export const listingContactFields = (resource: string) => LISTING_CONTACTS[resource]?.fields ?? [];

/** Which of these listings were made by a member who deleted their account (their contact fields are not shown). */
export async function listingsOfDeleted(resource: string, rows: Listing[]): Promise<Set<string>> {
  const rule = LISTING_CONTACTS[resource];
  if (!rule) return new Set();
  return new Set([...(await rowsOfDeleted(rows, rule.owner))].map((row) => row.id as string));
}

/** A listing's values without its contact fields. Stored values stay as they are. */
export function listingWithoutContacts<T extends Listing>(resource: string, row: T): T {
  const out: Listing = { ...row };
  for (const field of listingContactFields(resource)) if (field in out) out[field] = field === 'contactName' || field === 'organiserName' ? DELETED_PERSON : null;
  return out as T;
}

/* ---------------- Public activity pages: organisers who deleted their account ---------------- */

/** What public pages say in place of the organiser's name when the organiser deleted their account. */
export const DELETED_ORGANISER = 'Enhakkore organiser';

/** Ids of the activities (among these rows) whose organiser deleted their account. Same owner rule as the team's views. */
export async function activitiesOfDeletedOrganisers(rows: Listing[]): Promise<Set<string>> {
  return listingsOfDeleted('activities', rows);
}

/**
 * Activity rows as public pages may show them: the organiser's name of a deleted account reads
 * "Enhakkore organiser" (and the private phone is dropped). Stored values are not changed.
 */
export async function activitiesForPublic<T extends Listing>(rows: T[]): Promise<T[]> {
  const gone = await activitiesOfDeletedOrganisers(rows);
  if (!gone.size) return rows;
  return rows.map((row) => (gone.has(row.id) ? { ...row, organiserName: DELETED_ORGANISER, organiserPhone: null } : row));
}

/** A public search by organiser name: never finds an activity by the stored name of an organiser who deleted their account. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function organiserNameSearchWhere(q: string): Promise<any> {
  const byName = { organiserName: textContains(q) };
  const matched = await prisma.activity.findMany({ where: byName, select: { id: true, source: true, organiserUserId: true, createdById: true } });
  const gone = await activitiesOfDeletedOrganisers(matched);
  return gone.size ? { AND: [byName, { id: { notIn: [...gone] } }] } : byName;
}
