import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Router } from 'express';
import { RESOURCES } from '@enhakkore/shared';
import { prisma } from './helpers';
import { fresh } from './moneyOwed';
import { WHY, openTicketDesk, reg, uniq, type Staff, type TicketDesk } from './ticketDesk';
import { controlCentreRouter } from '../src/routes/cc';
import { financeRouter } from '../src/routes/cc/finance';
import { peopleRouter } from '../src/routes/cc/people';
import { resourcesRouter } from '../src/routes/cc/resources';
import { tripPaymentsAdmin } from '../src/routes/tripPayments';

/**
 * Repair 2, part B: the name and contact details of someone who deleted their
 * account are shown nowhere in passing. One person buys tickets and trips
 * under names and numbers nobody else has, deletes their account, and then
 * every reading address of the control centre is called, not a chosen few.
 */
let d: TicketDesk;
before(async () => {
  d = await openTicketDesk();
});
after(async () => {
  await d.api.close();
});

const tail = String(Date.now()).slice(-6);
const SECRETS = {
  account: `Zuhuratest${tail}`, accountPhone: `71${tail}`, holder: `Rehematest${tail}`, holderPhone: `72${tail}`, holderEmail: `holder${tail}@sample.test`,
  tripPhone: `73${tail}`, traveller: `Neematest${tail}`, travellerPhone: `74${tail}`, accountEmail: `gone${tail}-`, travellerEmail: `traveller${tail}@sample.test`, payerPhone: `75${tail}`, note: `Callme${tail}`,
};
const CONTACT = (dueId: string, by: { token: string }, reason?: unknown) => d.api.request('POST', `/cc/refunds-due/${dueId}/contact`, { token: by.token, body: { reason } });
const code = (r: { body: any }) => r.body?.error?.code;

/** Which of the protected details stand in an answer, however a phone number is spaced. */
const found = (text: string, except: string[] = []) =>
  Object.entries(SECRETS).filter(([, secret]) => !except.includes(secret) && (text.toLowerCase().includes(secret.toLowerCase()) || (/^\d+$/.test(secret) && text.replace(/[ -]/g, '').includes(secret)))).map(([name]) => name);

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };
const readsOf = (router: Router, prefix: string): string[] => (router.stack as unknown as Layer[]).filter((layer) => layer.route?.methods.get).map((layer) => prefix + layer.route!.path);
/** Every GET address of the control centre, read from the routers themselves, so a new one is covered on the day it is added. */
function everyRead(): string[] {
  const mounted = (controlCentreRouter.stack as unknown as Layer[]).filter((layer) => layer.handle.stack).map((layer) => layer.handle as unknown as Router);
  const own = mounted.filter((router) => ![financeRouter, peopleRouter, resourcesRouter].includes(router)).flatMap((router) => readsOf(router, '/cc'));
  const all = [...own, ...readsOf(financeRouter, '/cc/finance'), ...readsOf(peopleRouter, '/cc/people'), ...readsOf(tripPaymentsAdmin, '/cc'), ...RESOURCES.map((resource) => `/cc/r/${resource.key}`), '/me/notifications'];
  // These two read OpenStreetMap over the internet and know nothing about people.
  return [...new Set(all)].filter((path) => !path.startsWith('/cc/places-import'));
}

/** Reads as someone who may read everything. One person may ask 300 times a minute, so the reading is shared out. */
const readers: Staff[] = [];
let asked = 0;
async function read(path: string, as?: { token: string }) {
  if (!as && asked++ % 250 === 0) readers.push(await d.staffWith('gone-reader', ['*']));
  const response = await fetch(d.api.base + path, { headers: { Authorization: `Bearer ${as?.token ?? readers[readers.length - 1]!.token}` } });
  assert.notEqual(response.status, 429, `${path} was not answered`);
  return { status: response.status, text: await response.text() };
}

describe('contact details of a deleted account', () => {
  const at: Record<string, string> = {};
  let member: Awaited<ReturnType<TicketDesk['api']['register']>>;
  let boss: Staff;
  let references: string[] = [];

  before(async () => {
    member = await d.api.register(`gone${tail}`);
    await prisma.user.update({ where: { id: member.id }, data: { name: SECRETS.account, phone: `+255${SECRETS.accountPhone}` } });
    // Three people of one team: `boss` may read everything there is to read.
    boss = await d.staffWith('gone-boss', ['*']);

    /* Tickets: one closed and owed, one open and paid with a pass, one let in without payment. */
    const buy = async (quantity: number) => {
      const event = await d.event();
      const phone = `+255${SECRETS.holderPhone}`;
      const r = await d.api.request('POST', `/community/events/${event.slug}/register`, { token: member.token, body: { ticketId: event.tickets[0]!.id, quantity, name: SECRETS.holder, phone, email: SECRETS.holderEmail, notes: SECRETS.note } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return { event, row: await reg(r.body.reference) };
    };
    const [closed, open, unpaid] = [await buy(2), await buy(1), await buy(1)];
    await d.ok(d.pay(closed.row.id, 20_000));
    await d.ok(d.verify(d.gil, (await d.line(closed.row.id, 'INCOME')).id));
    await d.ok(d.pay(open.row.id, 10_000));
    await d.ok(d.api.request('POST', `/cc/registrations/${unpaid.row.id}/status`, { token: d.eve.token, body: { status: 'CONFIRMED', reason: 'Sample guest of the team', version: (await reg(unpaid.row.id)).updatedAt.toISOString() } }));
    await d.ok(d.get('/passes/mine', member.token));
    // A pass whose ticket is closed afterwards is never renewed, so it keeps the name it was made with.
    await d.ok(d.close(closed.row.id));
    await d.ok(d.refund(closed.row.id, 5_000));
    await prisma.passScan.create({ data: { passId: (await prisma.pass.findFirstOrThrow({ where: { subjectId: closed.row.id } })).id, attempted: 'sample', result: 'CANCELLED', scannedById: d.eve.id } });

    /* Trips: one closed and owed, one open and paid, each with a receipt sent in. */
    const trip = async () => {
      const date = await d.departure();
      const person = { fullName: SECRETS.traveller, phone: `+255${SECRETS.travellerPhone}`, email: SECRETS.travellerEmail, notes: SECRETS.note };
      const r = await d.api.request('POST', '/community/trips/apply', { token: member.token, body: { departureId: date.id, travellers: [person, person], contactPhone: `+255${SECRETS.tripPhone}`, notes: SECRETS.note } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const booking = await fresh(r.body.reference as string);
      await d.ok(d.api.request('POST', `/cc/applications/${booking.id}/payments`, { token: d.ann.token, body: { amount: booking.totalAmount, currency: 'TZS', method: 'MOBILE_MONEY', reference: `IN${uniq()}` } }));
      await prisma.paymentReceipt.create({ data: { reference: `RCP-${uniq()}`.toUpperCase(), bookingId: booking.id, userId: member.id, amount: 1_000, currency: 'TZS', methodName: 'Sample money', payerPhone: `+255${SECRETS.payerPhone}`, fileAssetId: `sample-${uniq()}`, fileFormat: 'jpg' } });
      return { date, booking };
    };
    const [tripClosed, tripOpen] = [await trip(), await trip()];
    const leaving = await prisma.bookingTraveller.findFirstOrThrow({ where: { bookingId: tripClosed.booking.id } });
    await d.ok(d.api.request('POST', `/cc/applications/${tripClosed.booking.id}/travellers/${leaving.id}/remove`, { token: d.ann.token, body: { reason: WHY, version: (await fresh(tripClosed.booking.id)).updatedAt.toISOString() } }));
    await d.ok(d.decide(d.ann, tripClosed.booking.id, 'cancel'));
    await d.ok(d.get(`/cc/people/members/${member.id}`, boss.token));

    await d.ok(d.api.request('POST', '/me/delete-account', { token: member.token, body: { password: 'TestPass-123', confirm: 'DELETE' } }));

    Object.assign(at, {
      user: member.id, closed: closed.row.id, open: open.row.id, unpaid: unpaid.row.id, event: closed.event.id, eventOpen: open.event.id, due: (await reg(closed.row.id)).refundDue!.id,
      trip: tripClosed.booking.id, tripOpen: tripOpen.booking.id, date: tripClosed.date.id, dateOpen: tripOpen.date.id, tripDue: (await fresh(tripClosed.booking.id)).refundDue!.id,
      line: (await d.line(closed.row.id)).id, incoming: (await d.line(open.row.id, 'INCOME')).id, receipt: (await prisma.paymentReceipt.findFirstOrThrow({ where: { bookingId: tripOpen.booking.id } })).id,
    });
    references = [closed.row.reference, open.row.reference, unpaid.row.reference, tripClosed.booking.reference, tripOpen.booking.reference];
  });

  test('no list, record, report or file of the control centre shows them', async () => {
    const paths = everyRead();
    for (const known of ['/cc/refunds-due', '/cc/registrations/:id', '/cc/finance/transactions', '/cc/finance/export/transactions.csv', '/cc/receipts', '/cc/people/security/audit', '/cc/events/:id/summary', '/cc/applications']) assert.ok(paths.includes(known), `${known} is swept`);
    const leaks: string[] = [];
    let answered = 0;
    const look = async (path: string) => {
      const r = await read(path);
      if (r.status === 200) answered += 1;
      const seen = found(r.text);
      if (seen.length > 0) leaks.push(`${path.replace(/c[a-z0-9]{20,}/g, (id) => Object.entries(at).find(([, value]) => value === id)?.[0] ?? id)}: ${seen.join(', ')}`);
    };
    for (const path of paths) {
      if (!path.includes(':')) {
        await look(`${path}?pageSize=100&take=100&status=all`);
        await look(path);
      } else if (/:id/.test(path) && !/:(index|group|key)/.test(path)) for (const id of Object.values(at)) await look(path.replace(':id', id));
    }
    // What the staff who dealt with this person were told, and the owner's older booking pages.
    for (const [path, by] of [['/me/notifications', d.fay], ['/me/notifications', d.ann], ['/me/notifications', d.gil], ['/admin/bookings', { token: d.owner }], ['/admin/users', { token: d.owner }]] as const) {
      const r = await read(path, by);
      assert.equal(r.status, 200, path);
      if (found(r.text).length > 0) leaks.push(`${path}: ${found(r.text).join(', ')}`);
    }
    assert.ok(answered > 60, `${answered} answers were read`);
    assert.deepEqual(leaks, []);
  });

  test('a search for them finds nothing of that person', async () => {
    const hits: string[] = [];
    for (const path of everyRead().filter((item) => !item.includes(':') && !item.endsWith('/audit.csv'))) {
      // An address that does not search answers the same whatever is asked.
      const nobody = await read(`${path}?q=${encodeURIComponent(`nobody${uniq()}`)}&status=all`);
      for (const secret of [SECRETS.holder, SECRETS.holderPhone, SECRETS.tripPhone, SECRETS.account, SECRETS.accountEmail, SECRETS.traveller]) {
        const r = await read(`${path}?q=${encodeURIComponent(secret)}&status=all`);
        if (r.text === nobody.text) continue;
        // Accepted earlier (m18-privacy.test.ts): security staff who type a sign-in address still find that sign-in, with nothing of the person on it.
        if (path === '/cc/people/security/logins') {
          assert.deepEqual(found(r.text), []);
          continue;
        }
        if (references.some((reference) => r.text.includes(reference)) || r.text.includes(at.user!)) hits.push(`${path}?q=${Object.entries(SECRETS).find(([, value]) => value === secret)![0]}`);
      }
    }
    assert.deepEqual(hits, []);
    // Staff still find the records by their references.
    for (const [path, by] of [['/cc/registrations', references[0]], ['/cc/refunds-due', references[0]], ['/cc/refunds-due', references[3]], ['/cc/applications', references[3]]]) {
      assert.ok((await read(`${path}?q=${by}`)).text.includes(by!), `${path} by reference`);
    }
  });

  test('neither the door lists nor the answers to staff actions show them', async () => {
    const pass = await prisma.pass.findFirstOrThrow({ where: { subjectId: at.closed } });
    const calls: [string, () => Promise<{ status: number; body: any }>][] = [
      ['attendee list', () => d.get(`/passes/listing/EVENT/${at.event}`, boss.token)],
      ['scan history', () => d.get(`/passes/listing/EVENT/${at.event}/scans`, boss.token)],
      ['offline list', () => d.get(`/passes/listing/EVENT/${at.event}/offline`, boss.token)],
      ['scan', () => d.api.request('POST', '/passes/verify', { token: boss.token, body: { listingType: 'EVENT', listingId: at.event, code: pass.reference } })],
      ['check-in by hand', () => d.api.request('POST', `/passes/${pass.id}/check-in`, { token: boss.token, body: {} })],
      ['attendee list of an open ticket', () => d.get(`/passes/listing/EVENT/${at.eventOpen}`, boss.token)],
      ['check-in by reference', () => d.api.request('POST', '/cc/registrations/check-in', { token: d.eve.token, body: { reference: references[2] } })],
      ['second check of a payment', () => d.api.request('PATCH', `/cc/finance/transactions/${at.incoming}`, { token: d.gil.token, body: { status: 'VERIFIED' } })],
      ['refused refund', () => d.reject(d.gil, at.line!)],
      ['new refund', () => d.refund(at.closed!, 5_000)],
      ['refund of a trip', async () => d.api.request('POST', `/cc/applications/${at.trip}/refund`, { token: d.ann.token, body: { amount: 10, currency: 'TZS', method: 'MOBILE_MONEY', reference: `OUT${uniq()}`, reason: WHY, cancel: false, version: (await fresh(at.trip!)).updatedAt.toISOString() } })],
    ];
    for (const [name, call] of calls) {
      const r = await call();
      assert.ok(r.status < 300, `${name}: ${r.status} ${JSON.stringify(r.body)}`);
      assert.deepEqual(found(JSON.stringify(r.body)), [], name);
    }
    const search = await d.get(`/passes/listing/EVENT/${at.event}?q=${SECRETS.account}`, boss.token);
    assert.equal(search.body.items.length, 0, 'the door list is not searchable by the old name');
  });

  test('a receipt picture opens only for Finance, with a reason, and while something is left to settle', async () => {
    const open = (by: { token: string }, body: unknown) => d.api.request('POST', `/cc/receipts/${at.receipt}/file`, { token: by.token, body });
    assert.equal(code(await d.get(`/cc/receipts/${at.receipt}/file`, d.ann.token)), 'account_deleted');
    const clerk = await d.staffWith('gone-clerk', ['bookings.view', 'bookings.edit']);
    assert.equal((await open(clerk, { reason: WHY })).status, 403);
    assert.equal(code(await open(d.ann, {})), 'validation_error');
    const entries = () => prisma.auditLog.findMany({ where: { entityType: 'receipts', entityId: at.receipt } });
    assert.equal((await entries()).length, 0);
    assert.ok((await d.ok(open(d.ann, { reason: 'To check it with the statement' }))).url);
    assert.ok((await entries())[0]!.summary.includes('To check it with the statement'));
    await prisma.paymentReceipt.update({ where: { id: at.receipt }, data: { status: 'REJECTED' } });
    assert.equal(code(await open(d.ann, { reason: WHY })), 'nothing_owed');
  });

  test('what staff are told from now on does not carry them', async () => {
    // Confirming without payment after the account was deleted.
    const event = await d.event();
    const row = await prisma.eventRegistration.create({ data: { reference: `EVT-${uniq()}`.toUpperCase(), eventId: event.id, ticketId: event.tickets[0]!.id, userId: member.id, name: SECRETS.holder, phone: `+255${SECRETS.holderPhone}`, quantity: 1, amountDue: 10_000 } });
    const since = new Date();
    await d.ok(d.api.request('POST', `/cc/registrations/${row.id}/status`, { token: d.eve.token, body: { status: 'CONFIRMED', reason: 'Sample guest of the team', version: row.updatedAt.toISOString() } }));
    await d.ok(d.close(row.id));
    const [told, written] = await Promise.all([prisma.notification.findMany({ where: { createdAt: { gte: since } } }), prisma.auditLog.findMany({ where: { createdAt: { gte: since } } })]);
    assert.ok(told.some((notice) => notice.title.includes(row.reference)), 'Finance was told');
    assert.deepEqual(found(JSON.stringify([told, written])), []);
  });

  test('they open only with finance.create, a reason, and an entry in the audit trail each time', async () => {
    const [viewer, partner] = [await d.staffWith('gone-viewer', ['events.view', 'bookings.view', 'finance.view', 'finance.edit', 'finance.publish', 'finance.export']), await d.partner()];
    const entries = (id: string) => prisma.auditLog.findMany({ where: { entityId: id, action: 'view', summary: { startsWith: 'Opened the contact details' } }, orderBy: { createdAt: 'asc' } });
    for (const [due, owner, expected] of [
      [at.due!, at.closed!, [SECRETS.holder, SECRETS.holderPhone, SECRETS.holderEmail]],
      [at.tripDue!, at.trip!, [SECRETS.tripPhone, SECRETS.traveller]],
    ] as const) {
      const refused = [await CONTACT(due, viewer, WHY), await CONTACT(due, d.eve, WHY), await CONTACT(due, partner, WHY), await CONTACT(due, member, WHY), await d.api.request('POST', `/cc/refunds-due/${due}/contact`, { body: { reason: WHY } })];
      for (const r of refused) assert.ok([401, 403].includes(r.status), String(r.status));
      for (const reason of [undefined, '', '    ', 'why', 7]) assert.equal(code(await CONTACT(due, d.fay, reason)), 'validation_error', `reason ${JSON.stringify(reason)}`);
      for (const r of refused) assert.deepEqual(found(JSON.stringify(r.body)), []);
      assert.equal((await entries(owner)).length, 0, 'a refused try opens nothing');
      for (const reason of ['To send the money by phone', 'The first number did not answer']) {
        const text = JSON.stringify(await d.ok(CONTACT(due, d.fay, reason)));
        for (const secret of expected) assert.ok(text.replace(/ /g, '').includes(secret), secret);
      }
      const written = await entries(owner);
      assert.deepEqual(written.map((entry) => [entry.actorId, entry.sensitive]), [[d.fay.id, true], [d.fay.id, true]]);
      assert.ok(written[0]!.summary.includes('To send the money by phone') && written[1]!.summary.includes('The first number did not answer'));
      assert.deepEqual(found(JSON.stringify(written)), [], 'the entry says who, when and why, not the details');
    }
    // Opening them once does not open them anywhere else.
    assert.deepEqual(found((await read(`/cc/refunds-due/${at.due}`)).text), []);
  });

  test('they close again once nothing is owed', async () => {
    // The rest of the ticket's money, then both checks.
    const left = (await reg(at.closed!)).refundDue!;
    await d.ok(d.refund(at.closed!, left.amountDue - left.amountRecorded));
    assert.equal((await CONTACT(at.due!, d.fay, WHY)).status, 200, 'recorded is not yet returned');
    for (const line of await prisma.financeTransaction.findMany({ where: { registrationId: at.closed, type: 'REFUND', status: 'PENDING' } })) await d.ok(d.verify(d.gil, line.id));
    assert.equal(code(await CONTACT(at.due!, d.fay, WHY)), 'nothing_owed');
    const due = (await fresh(at.trip!)).refundDue!;
    await d.ok(d.api.request('POST', `/cc/applications/${at.trip}/refund`, { token: d.ann.token, body: { amount: due.amountDue - due.amountRecorded, currency: 'TZS', method: 'MOBILE_MONEY', reference: `OUT${uniq()}`, reason: WHY, cancel: false, version: (await fresh(at.trip!)).updatedAt.toISOString() } }));
    for (const line of await prisma.financeTransaction.findMany({ where: { bookingId: at.trip, type: 'REFUND', status: 'PENDING' } })) await d.ok(d.verify(d.ben, line.id));
    assert.equal(code(await CONTACT(at.tripDue!, d.fay, WHY)), 'nothing_owed');
    for (const path of [`/cc/refunds-due/${at.due}`, `/cc/refunds-due?view=resolved&pageSize=100`, `/cc/registrations/${at.closed}`, `/cc/applications/${at.trip}`]) assert.deepEqual(found((await read(path)).text), [], path);
  });

  test('somebody whose account is in use is still shown to staff as before', async () => {
    const { id, reference } = await d.buy(await d.event(), 1);
    const list = await d.ok(d.get(`/cc/registrations?q=${reference}`, d.eve.token));
    assert.deepEqual([list.items[0].id, list.items[0].name, list.items[0].accountDeleted], [id, 'Sample Holder', false]);
    const { booking } = await d.paidBooking();
    const application = await d.ok(d.get(`/cc/applications/${booking.id}`, d.ann.token));
    assert.ok(application.contactPhone && application.travellerList[0].fullName.startsWith('Sample Traveller'));
    await d.ok(d.pay(id, 10_000));
    assert.equal((await d.ok(d.get(`/cc/finance/transactions?q=${reference}`, d.fay.token))).items.every((line: any) => line.counterparty !== 'Account deleted'), true);
  });
});
