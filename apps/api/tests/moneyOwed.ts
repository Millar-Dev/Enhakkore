import assert from 'node:assert/strict';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/** Shared set-up for the tests of money owed back on trip bookings (repair 2, part A). */

export const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const WHY = 'Sample reason written by the team';
export const TERMS = 'Cancelled within 14 days of departure: 30% is kept';
export const DESK = 'Paid in cash at the sample office desk';

const EVERYTHING = ['bookings.view', 'bookings.edit', 'trips.view', 'trips.edit', 'finance.view', 'finance.create', 'finance.edit', 'finance.publish', 'finance.delete', 'members.view'];

export interface Staff { id: string; token: string }
export type Desk = Awaited<ReturnType<typeof openDesk>>;

export async function openDesk() {
  const api: Api = await startApi();
  const owner = await api.login(ACCOUNTS.admin);
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);

  async function staffWith(prefix: string, permissions: string[] = EVERYTHING): Promise<Staff> {
    const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
    const email = `${prefix}-${uniq()}@test.local`;
    const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': step.body.reauthToken }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const password = await api.acceptInvite(invitationLinkFor(email));
    return { id: created.body.id as string, token: await api.login(email, password) };
  }
  const ann = await staffWith('owed-ann');
  const ben = await staffWith('owed-ben');

  /** A trip with one departure of its own. */
  async function departure(options: { price?: number; deposit?: number | null; startsIn?: number; currency?: string } = {}) {
    const { price = 100_000, deposit = null, startsIn = 90, currency = 'TZS' } = options;
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = await prisma.trip.findUniqueOrThrow({ where: { slug: 'arusha-escape' } });
    void _id; void _c; void _u;
    const trip = await prisma.trip.create({ data: { ...copy, slug: `owed-${uniq()}`, title: `Sample owed trip ${uniq()}`, currency, basePrice: price, depositAmount: deposit, priceTiers: '[]' } });
    const start = new Date(Date.now() + startsIn * 86_400_000);
    return prisma.tripDate.create({ data: { tripId: trip.id, startDate: start, endDate: new Date(start.getTime() + 3 * 86_400_000), capacity: 30, seatsBooked: 0, status: 'OPEN' } });
  }

  async function apply(tripDateId: string, travellers = 1) {
    const member = await api.register('owed');
    const r = await api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: tripDateId, travellers: Array.from({ length: travellers }, (_, i) => ({ fullName: `Sample Traveller ${i + 1}` })), contactPhone: '+255 700 333 888' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { member, booking: await fresh(r.body.reference as string) };
  }

  const pay = (staff: Staff, id: string, amount: number, over: Record<string, unknown> = {}) =>
    api.request('POST', `/cc/applications/${id}/payments`, { token: staff.token, body: { amount, currency: 'TZS', method: 'MOBILE_MONEY', reference: `IN${uniq()}`, ...over } });

  /** An application with money on it, recorded by Ann. The default is fully paid, so confirmed. */
  async function paidBooking(options: { paid?: number; travellers?: number; price?: number; deposit?: number | null; startsIn?: number } = {}) {
    const date = await departure(options);
    const { member, booking } = await apply(date.id, options.travellers ?? 1);
    const paid = options.paid ?? booking.totalAmount;
    const r = await pay(ann, booking.id, paid);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { member, departure: date, booking: await fresh(booking.id) };
  }

  const refund = async (staff: Staff, id: string, amount: number, over: Record<string, unknown> = {}) => {
    const now = await fresh(id);
    return api.request('POST', `/cc/applications/${id}/refund`, { token: staff.token, body: { amount, currency: 'TZS', method: 'MOBILE_MONEY', reference: `OUT${uniq()}`, reason: WHY, cancel: false, version: now.updatedAt.toISOString(), ...over } });
  };
  const decide = (staff: Staff, id: string, action: string, reason: string = WHY) => api.request('POST', `/cc/applications/${id}/decision`, { token: staff.token, body: { action, reason } });
  const verify = (staff: Staff, lineId: string) => api.request('PATCH', `/cc/finance/transactions/${lineId}`, { token: staff.token, body: { status: 'VERIFIED' } });
  const reject = (staff: Staff, lineId: string, reason: string = WHY) => api.request('POST', `/cc/finance/transactions/${lineId}/reject`, { token: staff.token, body: { reason } });
  const notReceived = (staff: Staff, lineId: string, reason: string = WHY) => api.request('POST', `/cc/finance/transactions/${lineId}/not-received`, { token: staff.token, body: { reason } });
  const list = (staff: Staff, query = '') => api.request('GET', `/cc/refunds-due${query}`, { token: staff.token });

  /** Everything a traveller can see about one booking, as the website and every app version read it. */
  async function seenBy(token: string, reference: string) {
    const get = async (path: string) => (await api.request('GET', path, { token })).body;
    const own = (rows: { reference: string }[]) => rows.find((row) => row.reference === reference) as Record<string, any> | undefined;
    const payment = await get(`/community/applications/${reference}/payment`);
    const page = await get(`/community/applications/${reference}`);
    const applications = own(await get('/community/applications'));
    const trips = own((await get('/account/trips')).items);
    const mine = own((await get('/bookings?pageSize=50')).items);
    const one = await get(`/bookings/${reference}`);
    return { payment, page, applications, trips, all: [payment, page, applications, trips, mine, one] as Record<string, any>[] };
  }

  return { api, owner, ann, ben, staffWith, departure, apply, pay, paidBooking, refund, decide, verify, reject, notReceived, list, seenBy };
}

export const fresh = (idOrReference: string) => prisma.booking.findFirstOrThrow({ where: { OR: [{ id: idOrReference }, { reference: idOrReference }] }, include: { departure: true, refundDue: { include: { entries: { orderBy: { createdAt: 'asc' } } } } } });
export const lines = (bookingId: string, type = 'REFUND') => prisma.financeTransaction.findMany({ where: { bookingId, type }, orderBy: { createdAt: 'asc' } });
export const figures = async (bookingId: string) => {
  const { refundDue: due, amountPaid } = await fresh(bookingId);
  return due ? { held: amountPaid, due: due.amountDue, recorded: due.amountRecorded, verified: due.amountVerified, kept: due.amountRetained, done: due.resolvedAt !== null } : { held: amountPaid, due: 0, recorded: 0, verified: 0, kept: 0, done: false };
};
export const audits = (entityId: string) => prisma.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } });
export const notices = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
export const codes = (answers: { status: number }[]) => answers.map((answer) => answer.status).sort();

const started = new Date();
/** Every trip debt made since this file started adds up. Older ones are other files' samples, some set by hand; ticketDesk.ts checks the ticket ones. Checked: the row equals its history and the books, and no more than is held is promised. */
export async function assertBooksAgree() {
  const rows = await prisma.refundDue.findMany({ where: { bookingId: { not: null }, createdAt: { gte: started } }, include: { entries: true, booking: true } });
  assert.ok(rows.length > 0, 'there are debts to check');
  for (const row of rows) {
    const sum = (pick: (entry: (typeof row.entries)[number]) => boolean) => row.entries.filter(pick).reduce((total, entry) => total + entry.amount, 0);
    const added = sum((entry) => entry.kind === 'ADDED');
    const corrected = sum((entry) => entry.kind === 'CORRECTION');
    assert.equal(row.amountDue + row.amountRetained, added - corrected, `${row.reference}: due and kept equal its history`);
    const agreed = sum((entry) => entry.kind === 'REDUCTION' && entry.status === 'APPROVED');
    assert.ok(row.amountRetained <= agreed - sum((entry) => entry.kind === 'RELEASED'), `${row.reference}: only what two people agreed to is kept`);
    const books = await prisma.financeTransaction.findMany({ where: { refundDueId: row.id } });
    const booked = (statuses: string[]) => books.filter((line) => statuses.includes(line.status)).reduce((total, line) => total + line.amount, 0);
    assert.equal(row.amountRecorded, booked(['PENDING', 'VERIFIED']), `${row.reference}: recorded equals the refund lines`);
    assert.equal(row.amountVerified, booked(['VERIFIED']), `${row.reference}: returned equals the verified refund lines`);
    assert.ok(row.amountVerified <= row.amountRecorded && row.amountRecorded <= row.amountDue && row.amountRetained >= 0, `${row.reference}: figures in order`);
    assert.ok(row.booking!.amountPaid >= row.amountDue - row.amountRecorded + row.amountRetained, `${row.reference}: never more promised than is held`);
    assert.equal(row.resolvedAt !== null, row.amountVerified >= row.amountDue, `${row.reference}: finished only when all is verified`);
  }
}
