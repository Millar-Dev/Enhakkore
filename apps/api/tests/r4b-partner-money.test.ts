import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma } from './helpers';
import { codeOf, openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';

/**
 * Repair 4 part B, step 2: partner money risks.
 *  B4  partners cannot publish payment instructions in public listing text; the team hears of changes to live listings.
 *  B5  ticket prices: partners set them until the first sale; after that only the team changes price or currency,
 *      every change is logged, sold tickets keep their price, and buyers register only at the price they were shown.
 *  B16 a refused event save leaves every field, every ticket and the audit trail exactly as they were.
 */

let d: Desk;
let partner: Staff;
let team: Staff;
const PARTNER = [...new Set([...roleNamed('Business Partner').permissions, ...roleNamed('Property Manager').permissions])];
const TEAM = ['events.view', 'events.edit', 'events.publish', 'experiences.view', 'experiences.edit', 'places.view', 'places.edit'];

before(async () => {
  d = await openAccessDesk();
  partner = await d.withRole('money-partner', PARTNER, 'OWN');
  team = await d.withRole('money-team', TEAM, 'ALL');
});
after(async () => {
  await d.api.close();
});

const text = (body: unknown) => JSON.stringify(body);
const patch = (resource: string, id: string, who: { token: string }, values: Record<string, unknown>) => d.call('PATCH', `/cc/r/${resource}/${id}`, who, { values });
const eventNow = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, include: { tickets: { orderBy: { sortOrder: 'asc' } } } });
const auditCount = (id: string) => prisma.auditLog.count({ where: { entityId: id } });
type Ticket = { id?: string; name: string; currency: string; price: number; capacity?: number | null; active?: boolean };
const form = (tickets: { id: string; name: string; currency: string; price: number; capacity: number | null; active: boolean }[]): Ticket[] =>
  tickets.map((x) => ({ id: x.id, name: x.name, currency: x.currency, price: x.price, capacity: x.capacity, active: x.active }));
const partnerEvent = (price = 10_000) => d.event({ managerId: partner.id, price });

async function register(event: { slug: string }, ticketId: string, extra: Record<string, unknown> = {}, quantity = 1) {
  const member = await d.api.register('pm-buyer');
  const phone = `+2557${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  return d.call('POST', `/community/events/${event.slug}/register`, member, { ticketId, quantity, name: 'Sample Buyer', phone, ...extra });
}

describe('B4: payment instructions in partner listings', () => {
  const REFUSED = [
    'Pay via M-Pesa 0755 123 456 to hold your seat.',
    'Send money to till 556677 before arriving.',
    'Bank transfer, acc. 0150123456789, CRDB.',
    'Lipa Namba 5566778 kabla ya tukio.',
    'Tuma pesa kwa akaunti CRDB 0150123456789.',
    'Lipa sasa. Tuma kwa 0755 123 456.',
  ];
  const ACCEPTED = [
    'Tickets cost TZS 50,000 and doors open at 18:30.',
    'Meet at Plot 12, Sokoine Road, Arusha.',
    'WhatsApp +255 755 123 456 to book.',
    'Call us on 0755 123 456 for directions.',
    'Pay TZS 50000 at the gate.',
    'Lipa 50 000 mlangoni.',
    'Season 2026-2027 payment plans available.',
  ];

  test('a partner cannot put payment numbers in an event, a ticket, an experience or a hotel, in English or Swahili; nothing is saved', async () => {
    const event = await partnerEvent();
    const experience = await prisma.experience.create({ data: { slug: `pm-exp-${uniq()}`, title: 'Sample walk', summary: 'A walk', description: 'A sample walk', managerId: partner.id, status: 'PUBLISHED' } });
    const place = await prisma.place.create({ data: { slug: `pm-place-${uniq()}`, name: 'Sample hotel', managerId: partner.id, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
    const before = [await eventNow(event.id), await prisma.experience.findUniqueOrThrow({ where: { id: experience.id } }), await prisma.place.findUniqueOrThrow({ where: { id: place.id } })];
    for (const words of REFUSED) {
      const tries = [
        [patch('events', event.id, partner, { title: 'A new title', description: words }), 'description'],
        [patch('events', event.id, partner, { title: words }), 'title'],
        [patch('events', event.id, partner, { tickets: [{ ...form(event.tickets)[0]!, name: words }] }), 'tickets.0.name'],
        [patch('experiences', experience.id, partner, { summary: words }), 'summary'],
        [patch('places', place.id, partner, { description: words }), 'description'],
      ] as const;
      for (const [answer, field] of tries) {
        const r = await answer;
        assert.equal(codeOf(r), '422/validation_error', `${words} in ${field}: ${text(r.body)}`);
        assert.ok(r.body.error.fields[field], `${field} is highlighted for “${words}”: ${text(r.body.error.fields)}`);
        assert.match(r.body.error.message, /Nothing has been saved/);
      }
    }
    assert.deepEqual([await eventNow(event.id), await prisma.experience.findUniqueOrThrow({ where: { id: experience.id } }), await prisma.place.findUniqueOrThrow({ where: { id: place.id } })], before, 'nothing was saved');
    const advice = (await patch('places', place.id, partner, { description: REFUSED[0] })).body.error.fields.description;
    assert.match(advice, /Phone or WhatsApp field/, 'hotels are pointed to their contact fields');
  });

  test('ordinary prices, times, addresses and contact numbers are accepted, and a hotel keeps its phone and WhatsApp', async () => {
    const event = await partnerEvent();
    for (const words of ACCEPTED) {
      const r = await patch('events', event.id, partner, { description: words });
      assert.equal(r.status, 200, `${words}: ${text(r.body)}`);
      assert.equal((await eventNow(event.id)).description, words);
    }
    const place = await prisma.place.create({ data: { slug: `pm-place-${uniq()}`, name: 'Sample lodge', managerId: partner.id, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
    const r = await patch('places', place.id, partner, { phone: '+255 755 123 456', whatsapp: '+255 755 654 321', description: 'Breakfast from 07:00. Rooms from TZS 120,000.' });
    assert.equal(r.status, 200, text(r.body));
    const saved = await prisma.place.findUniqueOrThrow({ where: { id: place.id } });
    assert.ok(saved.phone && saved.whatsapp, 'phone and WhatsApp were saved');
  });

  test('a partner re-saving the whole form keeps the team’s own payment instructions and saves the rest', async () => {
    const event = await partnerEvent();
    const [category, country] = await Promise.all([prisma.category.findFirstOrThrow({ where: { kind: 'EVENT', parentId: null, status: 'PUBLISHED' } }), prisma.country.findFirstOrThrow({ where: { code: 'TZ' } })]);
    await prisma.event.update({ where: { id: event.id }, data: { categoryId: category.id, countryId: country.id, paymentInstructions: 'Pay M-Pesa 0700 111 222 (sample, set by the team)' } });
    const now = (await d.call('GET', `/cc/r/events/${event.id}`, partner)).body;
    const values = now.values ?? now;
    const r = await patch('events', event.id, partner, { ...values, summary: 'A better summary' });
    assert.equal(r.status, 200, text(r.body));
    const saved = await eventNow(event.id);
    assert.equal(saved.summary, 'A better summary');
    assert.equal(saved.paymentInstructions, 'Pay M-Pesa 0700 111 222 (sample, set by the team)');
  });

  test('the Enhakkore team is not limited by the partner text check', async () => {
    const event = await partnerEvent();
    const r = await patch('events', event.id, team, { description: REFUSED[0] });
    assert.equal(r.status, 200, text(r.body));
  });

  test('the team is told when a partner changes the text or pictures of a live listing, not of a draft, nor when the team edits', async () => {
    const watcher = await d.withRole('money-watcher', ['events.view', 'events.edit', 'places.view', 'places.edit'], 'ALL');
    const notices = (title: RegExp) => prisma.notification.findMany({ where: { userId: watcher.id } }).then((all) => all.filter((n) => title.test(n.title)));
    const event = await partnerEvent();
    assert.equal((await patch('events', event.id, partner, { description: 'Now with live music.' })).status, 200);
    const said = await notices(/A partner changed a live event/);
    assert.equal(said.length, 1, 'one notice for the text change');
    assert.match(said[0]!.body, /description/i);
    assert.doesNotMatch(said[0]!.body, /Ticket types/, 'only the fields the partner changed are named');
    assert.match(said[0]!.link ?? '', new RegExp(event.id));

    assert.equal((await patch('events', event.id, partner, { gallery: ['/uploads/sample-photo.webp'] })).status, 200);
    const pictureNotice = await notices(/A partner changed a live event/);
    assert.equal(pictureNotice.length, 2, 'and one for the new picture');
    assert.ok(pictureNotice.every((n) => !/Ticket types/.test(n.body)), 'ticket types not named when they were not sent');

    const draft = await prisma.place.create({ data: { slug: `pm-draft-${uniq()}`, name: 'Draft guesthouse', managerId: partner.id, status: 'DRAFT' } });
    assert.equal((await patch('places', draft.id, partner, { description: 'Still being written.' })).status, 200);
    assert.equal((await notices(/A partner changed a live/)).length, 2, 'no notice for a draft');

    assert.equal((await patch('events', event.id, team, { description: 'Edited by the team.' })).status, 200);
    assert.equal((await notices(/A partner changed a live/)).length, 2, 'no notice when the team edits');
  });
});

describe('B5: ticket prices', () => {
  test('before the first sale a partner sets the price and currency', async () => {
    const event = await partnerEvent();
    const r = await patch('events', event.id, partner, { tickets: [{ ...form(event.tickets)[0]!, price: 12_000 }] });
    assert.equal(r.status, 200, text(r.body));
    assert.equal((await eventNow(event.id)).tickets[0]!.price, 12_000);
    const u = await patch('events', event.id, partner, { tickets: [{ ...form((await eventNow(event.id)).tickets)[0]!, currency: 'USD', price: 15 }] });
    assert.equal(u.status, 200, text(u.body));
    const now = (await eventNow(event.id)).tickets[0]!;
    assert.deepEqual([now.currency, now.price], ['USD', 1500]);
  });

  test('after the first sale only the team changes price or currency; sold tickets keep their price; every change is logged', async () => {
    const event = await partnerEvent();
    const sold = await d.buy(event, 2);
    const ticket = form(event.tickets)[0]!;
    const beforeAudit = await auditCount(event.id);
    for (const change of [{ price: 15_000 }, { currency: 'USD', price: 10 }]) {
      const r = await patch('events', event.id, partner, { title: 'Should not save', tickets: [{ ...ticket, ...change }] });
      assert.equal(codeOf(r), '422/validation_error', text(r.body));
      assert.match(r.body.error.fields['tickets.0.price'], /only the Enhakkore team/);
    }
    assert.equal((await eventNow(event.id)).title, event.title);
    assert.equal(await auditCount(event.id), beforeAudit, 'refused saves leave no audit line');

    const renamed = await patch('events', event.id, partner, { tickets: [{ ...ticket, name: 'Early bird' }] });
    assert.equal(renamed.status, 200, `a partner may still rename it: ${text(renamed.body)}`);

    const startedAt = Date.now();
    const r = await patch('events', event.id, team, { tickets: [{ ...ticket, name: 'Early bird', price: 15_000 }] });
    assert.equal(r.status, 200, text(r.body));
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityId: event.id, actorId: team.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(line.createdAt.getTime() >= startedAt - 1000, 'stamped with the time');
    const was = JSON.parse(line.before ?? '{}').tickets;
    const now = JSON.parse(line.after ?? '{}').tickets;
    assert.deepEqual([was[0].price, was[0].currency, now[0].price, now[0].currency], [10_000, 'TZS', 15_000, 'TZS'], text(line));

    const cur = await patch('events', event.id, team, { tickets: [{ ...ticket, name: 'Early bird', price: 10, currency: 'USD' }] });
    assert.equal(cur.status, 200, `the team may change the currency: ${text(cur.body)}`);
    const held = await prisma.eventRegistration.findUniqueOrThrow({ where: { id: sold.id } });
    assert.deepEqual([held.amountDue, held.currency, held.quantity], [20_000, 'TZS', 2], 'the sold tickets keep the price they were bought at');
  });

  test('once paid tickets are sold a partner cannot add a free ticket or make one free; the team can', async () => {
    const event = await partnerEvent();
    const second = await prisma.eventTicket.create({ data: { eventId: event.id, name: 'VIP', price: 30_000, currency: 'TZS', sortOrder: 1 } });
    await d.buy(event, 1);
    const both = form((await eventNow(event.id)).tickets);
    const free = await patch('events', event.id, partner, { tickets: [both[0], { ...both[1]!, price: 0 }] });
    assert.equal(codeOf(free), '422/validation_error', text(free.body));
    assert.match(Object.values(free.body.error.fields).join(' '), /only the Enhakkore team can add or make a free ticket/);
    const added = await patch('events', event.id, partner, { tickets: [...both, { name: 'Guest list', currency: 'TZS', price: 0, active: true }] });
    assert.equal(codeOf(added), '422/validation_error', text(added.body));
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: second.id } })).price, 30_000);
    assert.equal((await eventNow(event.id)).tickets.length, 2);
    const byTeam = await patch('events', event.id, team, { tickets: [both[0], { ...both[1]!, price: 0 }] });
    assert.equal(byTeam.status, 200, text(byTeam.body));
  });

  test('before any paid sale a partner may still offer a free ticket', async () => {
    const event = await partnerEvent();
    const r = await patch('events', event.id, partner, { tickets: [...form(event.tickets), { name: 'Children', currency: 'TZS', price: 0, active: true }] });
    assert.equal(r.status, 200, text(r.body));
  });

  test('a buyer registers only at the price shown; a changed price is refused with the new one and holds nothing', async () => {
    const event = await partnerEvent();
    const ticket = event.tickets[0]!;
    const ok = await register(event, ticket.id, { shownPrice: 10_000, shownCurrency: 'TZS' }, 2);
    assert.equal(ok.status, 201, text(ok.body));
    assert.equal(ok.body.amountDue, 20_000);

    await prisma.eventTicket.update({ where: { id: ticket.id }, data: { price: 12_000 } });
    const soldBefore = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold;
    const count = await prisma.eventRegistration.count({ where: { eventId: event.id } });
    const stale = await register(event, ticket.id, { shownPrice: 10_000, shownCurrency: 'TZS' });
    assert.equal(codeOf(stale), '409/price_changed', text(stale.body));
    assert.deepEqual(stale.body.error.details, { ticketId: ticket.id, price: 12_000, currency: 'TZS' });
    assert.match(stale.body.error.message, /12,000/);
    const wrongCurrency = await register(event, ticket.id, { shownPrice: 12_000, shownCurrency: 'USD' });
    assert.equal(codeOf(wrongCurrency), '409/price_changed');
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: event.id } }), count, 'no registration was made');
    assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).sold, soldBefore, 'no ticket was held');

    const agreed = await register(event, ticket.id, { shownPrice: 12_000, shownCurrency: 'TZS' });
    assert.equal(agreed.status, 201, text(agreed.body));
    assert.equal(agreed.body.amountDue, 12_000);
  });

  test('older apps that send no shown price still register, at the current price', async () => {
    const event = await partnerEvent();
    await prisma.eventTicket.update({ where: { id: event.tickets[0]!.id }, data: { price: 14_000 } });
    const r = await register(event, event.tickets[0]!.id);
    assert.equal(r.status, 201, text(r.body));
    assert.equal(r.body.amountDue, 14_000);
    assert.equal(r.body.status, 'PENDING_PAYMENT');
  });

  test('a ticket made free, or no longer free, is not registered at the old price', async () => {
    const event = await partnerEvent();
    const ticket = event.tickets[0]!;
    await prisma.eventTicket.update({ where: { id: ticket.id }, data: { price: 0 } });
    const r = await register(event, ticket.id, { shownPrice: 10_000, shownCurrency: 'TZS' });
    assert.equal(codeOf(r), '409/price_changed', text(r.body));
    assert.match(r.body.error.message, /free/);

    const free = await d.event({ managerId: partner.id, price: 0 });
    await prisma.eventTicket.update({ where: { id: free.tickets[0]!.id }, data: { price: 5_000 } });
    const guest = await d.api.request('POST', `/community/events/${free.slug}/register`, { body: { ticketId: free.tickets[0]!.id, quantity: 1, name: 'Guest', phone: '+255700999888' } });
    assert.equal(codeOf(guest), '401/sign_in_required', `a guest is not confirmed for free once it costs money: ${text(guest.body)}`);
    assert.equal(await prisma.eventRegistration.count({ where: { eventId: free.id } }), 0);
  });
});

describe('B16: refused event saves change nothing', () => {
  test('a limit below the tickets sold refuses the whole save: title, description, prices and audit stay as they were', async () => {
    const event = await partnerEvent();
    await prisma.eventTicket.create({ data: { eventId: event.id, name: 'VIP', price: 30_000, currency: 'TZS', sortOrder: 1 } });
    await d.buy(event, 3);
    const before = await eventNow(event.id);
    const audits = await auditCount(event.id);
    for (const who of [partner, team]) {
      const tickets = form(before.tickets);
      const r = await patch('events', event.id, who, {
        title: 'Half-saved title',
        description: 'Half-saved description',
        capacity: 500,
        tickets: [{ ...tickets[0]!, capacity: 2 }, { ...tickets[1]!, name: 'VIP renamed', capacity: 50 }],
      });
      assert.equal(codeOf(r), '422/validation_error', text(r.body));
      assert.match(r.body.error.fields['tickets.0.capacity'], /3 already sold/);
      assert.match(r.body.error.message, /Nothing has been saved/);
      assert.deepEqual(await eventNow(event.id), before, 'no field and no ticket changed');
      assert.equal(await auditCount(event.id), audits, 'and no audit line was written');
    }
  });

  test('a price and a registration at the same moment never disagree: each buyer pays the price they were shown', async () => {
    const event = await partnerEvent();
    const ticket = form(event.tickets)[0]!;
    const buyers = await Promise.all([1, 2, 3, 4, 5, 6].map(() => d.api.register('pm-race')));
    const results = await Promise.all([
      patch('events', event.id, team, { tickets: [{ ...ticket, price: 20_000 }] }),
      ...buyers.map((member, i) =>
        d.call('POST', `/community/events/${event.slug}/register`, member, { ticketId: ticket.id, quantity: 1, name: 'Racer', phone: `+25570011${String(i).padStart(4, '0')}`, shownPrice: 10_000, shownCurrency: 'TZS' }),
      ),
    ]);
    // SQLite can also answer the team's save "busy, try again"; like a person, try again (PostgreSQL waits instead).
    let saved = results[0]!;
    for (let i = 0; i < 3 && saved.body?.error?.code === 'database_busy'; i++) saved = await patch('events', event.id, team, { tickets: [{ ...ticket, price: 20_000 }] });
    assert.equal(saved.status, 200, text(saved.body));
    const answers = results.slice(1);
    // SQLite may also answer a racing buyer "busy, try again" (503 database_busy), which holds nothing either.
    for (const a of answers) assert.ok(a.status === 201 || codeOf(a) === '409/price_changed' || a.body?.error?.code === 'database_busy', text(a.body));
    const regs = await prisma.eventRegistration.findMany({ where: { eventId: event.id } });
    assert.equal(regs.length, answers.filter((a) => a.status === 201).length);
    for (const r of regs) assert.equal(r.amountDue, 10_000, 'every held ticket is at the price its buyer saw');
    const now = await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } });
    assert.equal(now.sold, regs.length, 'the tickets held match the registrations');
    assert.equal(now.price, 20_000);
  });
});
