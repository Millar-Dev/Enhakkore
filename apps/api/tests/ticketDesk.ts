import assert from 'node:assert/strict';
import { TICKET_CLOSED, ticketFigures } from '@enhakkore/shared';
import { prisma } from './helpers';
import { DESK, WHY, openDesk, uniq, type Staff } from './moneyOwed';

/** Shared set-up for the tests of ticket money (repair 2, part B), on top of the desk of part A. */
export { DESK, WHY, uniq, type Staff } from './moneyOwed';
export const TERMS = 'Tickets cancelled in the last week: part of the price is kept';
export type TicketDesk = Awaited<ReturnType<typeof openTicketDesk>>;

const EVENTS = ['events.view', 'events.edit', 'events.publish'];
const FINANCE = ['events.view', 'finance.view', 'finance.create', 'finance.edit', 'finance.publish', 'members.view'];
const DAY = 86_400_000;

export const reg = (idOrReference: string) =>
  prisma.eventRegistration.findFirstOrThrow({ where: { OR: [{ id: idOrReference }, { reference: idOrReference }] }, include: { refundDue: { include: { entries: { orderBy: { createdAt: 'asc' } } } }, adjustments: { orderBy: { sequence: 'asc' } }, ticket: true, event: true } });

/** O V R S K D B in one line: price at purchase, value now, received, returned, kept, owed, to pay; then being checked and valid tickets. */
export async function seven(id: string) {
  const row = await reg(id);
  const f = ticketFigures(row, row.refundDue);
  return { price: f.originalPrice, value: f.currentValue, received: f.received, returned: f.returned, kept: f.retained, owed: f.owed, toPay: f.toPay, checking: f.checking, valid: f.validQuantity };
}

export async function openTicketDesk() {
  const desk = await openDesk();
  const { api, owner, staffWith } = desk;
  /** Events staff, and two people of Finance. */
  const [eve, fay, gil] = await Promise.all([staffWith('tk-eve', [...EVENTS, 'bookings.confirm_unpaid']), staffWith('tk-fay', FINANCE), staffWith('tk-gil', FINANCE)]);

  /** A partner account: its role reaches only its own listings. */
  async function partner(prefix = 'tk-partner', permissions = ['events.view', 'events.edit', 'events.publish', 'finance.view', 'finance.create', 'finance.publish', 'members.view', 'bookings.edit']): Promise<Staff> {
    const staff = await staffWith(prefix, permissions);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: staff.id } });
    await prisma.adminRole.update({ where: { id: user.adminRoleId! }, data: { scope: 'OWN' } });
    return staff;
  }

  async function event(options: { price?: number; places?: number | null; capacity?: number | null; startsIn?: number; currency?: string; managerId?: string; isDemo?: boolean } = {}) {
    const { price = 10_000, places = null, capacity = null, startsIn = 30, currency = 'TZS', managerId, isDemo = false } = options;
    const start = new Date(Date.now() + startsIn * DAY);
    return prisma.event.create({
      data: {
        slug: `tk-${uniq()}`, title: `Sample ticket event ${uniq()}`, summary: 'A sample event', description: 'A sample event for the tests', startsAt: start, endsAt: new Date(start.getTime() + 3 * 3_600_000), status: 'PUBLISHED', capacity, isDemo, managerId: managerId ?? null,
        tickets: { create: { name: 'Standard', price, currency, capacity: places } },
      },
      include: { tickets: true },
    });
  }
  type Event = Awaited<ReturnType<typeof event>>;

  async function buy(on: Event, quantity: number, over: { member?: Awaited<ReturnType<typeof api.register>>; phone?: string } = {}) {
    const member = over.member ?? (await api.register('tk'));
    const phone = over.phone ?? `+2557${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const r = await api.request('POST', `/community/events/${on.slug}/register`, { token: member.token, body: { ticketId: on.tickets[0]!.id, quantity, name: 'Sample Holder', phone } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return { member, phone, id: (await reg(r.body.reference)).id, reference: r.body.reference as string };
  }

  const post = async (staff: { token: string }, id: string, action: string, body: Record<string, unknown>) =>
    api.request('POST', `/cc/registrations/${id}/${action}`, { token: staff.token, body: { version: (await reg(id)).updatedAt.toISOString(), ...body } });
  const pay = (id: string, amount: number, over: Record<string, unknown> = {}, staff = eve) => post(staff, id, 'payments', { amount, currency: 'TZS', method: 'MOBILE_MONEY', reference: `TIN${uniq()}`, ...over });
  const refund = (id: string, amount: number, over: Record<string, unknown> = {}, staff = fay) => post(staff, id, 'refund', { amount, currency: 'TZS', method: 'MOBILE_MONEY', reference: `TOUT${uniq()}`, reason: WHY, ...over });
  const close = (id: string, over: Record<string, unknown> = {}, staff = eve) => post(staff, id, 'status', { status: 'CANCELLED', reason: WHY, ...over });
  const cancelSome = async (id: string, quantity: number, over: Record<string, unknown> = {}, staff = eve) => {
    const now = await seven(id);
    return post(staff, id, 'cancel-tickets', { quantity, value: Math.floor((now.value * (now.valid - quantity)) / now.valid), reason: WHY, ...over });
  };
  const reduce = (id: string, amount: number, over: Record<string, unknown> = {}, staff = fay) => post(staff, id, 'price-reduction', { amount, currency: 'TZS', reason: WHY, ...over });
  const AGREED = { agreedHow: 'WHATSAPP', agreedOn: '2026-01-05', agreementNote: 'Wrote that the money may be used', reason: WHY };
  const reopen = (id: string, uses: number, over: Record<string, unknown> = {}, staff = eve) => post(staff, id, 'reopen', { ...AGREED, uses, ...over });
  const line = async (id: string, type = 'REFUND') => (await prisma.financeTransaction.findMany({ where: { registrationId: id, type }, orderBy: { createdAt: 'desc' }, take: 1 }))[0]!;
  const ok = async (answer: Promise<{ status: number; body: any }>) => {
    const r = await answer;
    assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  /** Recorded by Fay, checked by Gil. */
  async function returned(id: string, amount: number) {
    await ok(refund(id, amount));
    await ok(desk.verify(gil, (await line(id)).id));
  }
  async function keep(id: string, amount: number) {
    const due = (await reg(id)).refundDue!;
    const body = await ok(api.request('POST', `/cc/refunds-due/${due.id}/reductions`, { token: fay.token, body: { amount, currency: due.currency, reason: WHY, terms: TERMS } }));
    await ok(api.request('POST', `/cc/refunds-due/reductions/${body.proposal.id}/decision`, { token: gil.token, body: { action: 'approve' } }));
  }
  const cancelEvent = (id: string, tickets: number, staff: { token: string } = eve, reason: string | undefined = 'The hall is closed that day') => api.request('POST', `/cc/events/${id}/cancel`, { token: staff.token, body: { reason, tickets } });
  const get = (path: string, token: string) => api.request('GET', path, { token });

  return { ...desk, owner, eve, fay, gil, partner, event, buy, post, pay, refund, close, cancelSome, reduce, reopen, line, ok, returned, keep, cancelEvent, get, AGREED, DESK };
}

/** Every ticket purchase of these events adds up: history, debt, books, places sold and passes say the same. */
export async function assertTicketsAgree(eventIds: string[]) {
  const rows = await prisma.eventRegistration.findMany({ where: { eventId: { in: eventIds } }, include: { refundDue: { include: { entries: true } }, adjustments: { orderBy: { sequence: 'asc' } } } });
  for (const row of rows) {
    const f = ticketFigures(row, row.refundDue);
    const at = row.reference;
    assert.equal(f.received, f.returned + f.checking + f.retained + f.owed + f.paying, `${at}: every amount is in exactly one place`);
    for (const [name, value] of Object.entries(f)) assert.ok(value >= 0, `${at}: ${name} is ${value}`);
    assert.ok(f.paying <= f.currentValue, `${at}: no more pays for the tickets than they cost`);
    assert.ok(!(f.owed > 0 && f.toPay > 0), `${at}: never owed and still to pay at once`);
    const books = await prisma.financeTransaction.findMany({ where: { registrationId: row.id, status: { not: 'CANCELLED' } } });
    const booked = (type: string, statuses = ['PENDING', 'VERIFIED']) => books.filter((line) => line.type === type && statuses.includes(line.status)).reduce((sum, line) => sum + line.amount, 0);
    assert.equal(f.received, booked('INCOME'), `${at}: received equals the income lines`);
    assert.equal(f.returned, booked('REFUND', ['VERIFIED']), `${at}: returned equals the verified refunds`);
    assert.equal(f.checking, booked('REFUND', ['PENDING']), `${at}: being checked equals the pending refunds`);
    if (row.refundDue) {
      const sum = (kind: string) => row.refundDue!.entries.filter((entry) => entry.kind === kind && entry.status !== 'PROPOSED').reduce((total, entry) => total + entry.amount, 0);
      assert.equal(row.refundDue.amountDue + row.refundDue.amountRetained, sum('ADDED') - sum('CORRECTION') - sum('USED') - sum('KEPT_USED'), `${at}: due and kept equal the debt's history`);
      assert.equal(row.refundDue.resolvedAt !== null, row.refundDue.amountVerified >= row.refundDue.amountDue, `${at}: finished only when all is verified`);
    }
    // The numbered history leads, step by step, to what is valid now.
    let [valid, value, open] = [row.quantity, row.amountDue, true];
    // An unpaid hold that ran out closes without a step: it never held money.
    row.adjustments.forEach((step, i) => {
      assert.equal(step.sequence, i + 1, `${at}: numbered without gaps`);
      if (step.kind === 'REOPEN') open = false;
      assert.equal(step.quantityBefore, open ? valid : 0, `${at}: step ${i + 1} starts where the last one ended`);
      if (step.kind === 'CANCEL_ALL') open = false;
      else [valid, value, open] = [step.quantityAfter, step.valueAfter, true];
    });
    if (row.adjustments.length > 0) {
      const ranOut = open && row.status === 'CANCELLED' && row.amountPaid === 0;
      assert.equal(TICKET_CLOSED.includes(row.status), !open || ranOut, `${at}: open or closed as its history says`);
      assert.equal(row.validQuantity ?? row.quantity, valid, `${at}: valid tickets`);
      assert.equal(row.currentValue ?? row.amountDue, value, `${at}: value`);
    }
  }
  for (const eventId of eventIds) {
    const live = rows.filter((row) => row.eventId === eventId && !TICKET_CLOSED.includes(row.status)).reduce((sum, row) => sum + (row.validQuantity ?? row.quantity), 0);
    const sold = await prisma.eventTicket.aggregate({ where: { eventId }, _sum: { sold: true } });
    assert.equal(sold._sum.sold ?? 0, live, 'places sold equal the valid tickets');
  }
}
