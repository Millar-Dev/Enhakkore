import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DEMO_PASSWORD, prisma } from './helpers';
import { seven } from './ticketDesk';
import { codeOf, EVERY_SECTION, everyAddress, openAccessDesk, roleNamed, uniq, type Desk, type Staff } from './acDesk';

/**
 * Repair 4, part A: a role limited to its own listings (scope OWN) stays limited, whatever it was given and
 * whatever other roles the same person holds. The owner's rules: partners read enquiries about their own
 * places only and never change them; they never change payment instructions, organiser names or ticket links.
 */
let d: Desk;
type Business = Awaited<ReturnType<Desk['business']>>;
let ours: Business;
let theirs: Business;
let partner: Staff & { roleId: string };
let rival: Staff & { roleId: string };
const PARTNER = [...new Set([...roleNamed('Business Partner').permissions, ...roleNamed('Property Manager').permissions])];
const text = (body: unknown) => JSON.stringify(body);
const patchEvent = (id: string, who: { token: string }, values: Record<string, unknown>) => d.call('PATCH', `/cc/r/events/${id}`, who, { values });
const eventNow = (id: string) => prisma.event.findUniqueOrThrow({ where: { id }, include: { tickets: true } });
const placeNow = (id: string) => prisma.place.findUniqueOrThrow({ where: { id } });

before(async () => {
  d = await openAccessDesk();
  partner = await d.withRole('partner', PARTNER, 'OWN');
  rival = await d.withRole('rival', PARTNER, 'OWN');
  ours = await d.business(partner, 'Ours');
  theirs = await d.business(rival, 'Theirs');
});
after(async () => { await d.api.close(); });

/* ----------------------------- A limited role, given everything ----------------------------- */

/** What someone limited to their own listings may open at all. Everything else must answer 403 or, for one item, 404. */
const OPEN_READS = ['/cc/me', '/cc/overview', '/cc/settings', '/cc/enquiries', '/cc/registrations', '/cc/media', '/cc/lookup/categories', '/cc/lookup/cities', '/cc/lookup/countries', '/cc/lookup/places', '/cc/lookup/users', '/cc/r/places', '/cc/r/experiences', '/cc/r/events'];

for (const [name, permissions] of [['every section', EVERY_SECTION], ['“everything”', ['*']]] as const) {
  test(`a limited role holding ${name} opens nothing that belongs to others, at any address of the control centre`, async () => {
    // The limit on writes per minute is per person: a few people with the same role share the addresses.
    const people: Staff[] = [];
    for (const n of [1, 2, 3, 4]) people.push(await d.withRole(`limited${n}`, [...permissions], 'OWN'));
    const addresses = everyAddress();
    assert.ok(addresses.length > 300, `only ${addresses.length} addresses found`);
    const before = await Promise.all([eventNow(theirs.event.id), placeNow(theirs.place.id), prisma.enquiry.findUniqueOrThrow({ where: { id: theirs.enquiry.id } }), prisma.eventRegistration.findUniqueOrThrow({ where: { id: theirs.ticket.id } })]);
    const wrong: string[] = [];
    for (const [i, { method, path }] of addresses.entries()) {
      const id = /places/.test(path) ? theirs.place.id : /enquir/.test(path) ? theirs.enquiry.id : /registr/.test(path) ? theirs.ticket.id : /media/.test(path) ? theirs.media.id : theirs.event.id;
      const url = path.replace(':group', 'payments').replace(':kind', 'EVENT').replace(/:\w+/g, id) + (method === 'DELETE' || path.endsWith('/bulk') ? '?confirm=yes' : '');
      const body = /\/status$/.test(path) ? { status: 'ARCHIVED', confirm: true } : /bulk/.test(path) ? { ids: [id], action: 'delete', confirm: true } : { confirm: true, action: path.includes('gaming') ? 'suspend' : 'approve' };
      const answer = await fetch(d.api.base + url, { method, headers: { Authorization: `Bearer ${people[i % 4]!.token}`, 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) });
      const said = await answer.text();
      // Published places are public, and so are their names; everything else of the other business carries its mark.
      const shown = said.replaceAll(theirs.place.name, '').includes(theirs.mark);
      const listed = method === 'GET' && OPEN_READS.includes(path);
      const createsOwn = method === 'POST' && /^\/cc\/(r\/(places|experiences|events)|media)$/.test(path);
      // These two have no status to change: they refuse the value before looking at the person.
      const noStatus = answer.status === 400 && /^\/cc\/r\/(payment-methods|agreements)\/:id\/status$/.test(path);
      // A guest's reference, and a map link to read: tools of their own, which ask for it first.
      const needsReference = ['/cc/registrations/check-in', '/cc/places-import/read-link'].includes(path) && answer.status === 422;
      const nothingFound = path.endsWith('/bulk') && /^\/cc\/r\/(places|experiences|events)\//.test(path) && !shown && [200, 404].includes(answer.status);
      if (shown || !(listed || createsOwn || needsReference || noStatus || nothingFound || answer.status === 403 || (answer.status === 404 && path.includes('/:')))) wrong.push(`${answer.status} ${method} ${path}${shown ? ' shows the other business' : ''} ${said.slice(0, 120)}`);
    }
    assert.deepEqual(wrong, []);
    const now = await Promise.all([eventNow(theirs.event.id), placeNow(theirs.place.id), prisma.enquiry.findUniqueOrThrow({ where: { id: theirs.enquiry.id } }), prisma.eventRegistration.findUniqueOrThrow({ where: { id: theirs.ticket.id } })]);
    assert.deepEqual(now, before, 'the other business is untouched');
  });
}

test('the same limited role still reaches its own listings', async () => {
  const wide = await d.withRole('wide', ['*'], 'OWN');
  const own = await d.business(wide, 'Wide');
  for (const [key, row] of [['places', own.place], ['events', own.event]] as const) {
    const list = await d.call('GET', `/cc/r/${key}?pageSize=100`, wide);
    assert.equal(list.status, 200);
    assert.ok(list.body.items.some((item: any) => item.id === row.id));
    assert.ok(list.body.items.every((item: any) => item.managerId === undefined || item.managerId === wide.id || item.managerId?.id === wide.id));
    assert.equal((await d.call('GET', `/cc/r/${key}/${row.id}`, wide)).status, 200);
  }
});

/* ----------------------------- More roles never widen a limited one ----------------------------- */

test('an extra role in another section does not open other people’s listings, tickets or tools', async () => {
  const mixed = await d.withRole('mixed', [...PARTNER, 'places.publish', 'events.publish'], 'OWN');
  const own = await d.business(mixed, 'Mixed');
  await d.addRole(mixed.id, ['stories.view', 'members.view', 'finance.view']);
  const refused: [string, string, string, unknown?][] = [
    ['edit an event', 'PATCH', `/cc/r/events/${theirs.event.id}`, { values: { paymentInstructions: 'Send it here' } }],
    ['edit a place', 'PATCH', `/cc/r/places/${theirs.place.id}`, { values: { name: 'Renamed' } }],
    ['archive a place', 'POST', `/cc/r/places/${theirs.place.id}/status`, { status: 'ARCHIVED', confirm: true }],
    ['publish a draft', 'POST', `/cc/r/places/${theirs.draft.id}/status`, { status: 'PUBLISHED', confirm: true }],
    ['copy an event', 'POST', `/cc/r/events/${theirs.event.id}/duplicate`, {}],
    ['read an event', 'GET', `/cc/r/events/${theirs.event.id}`],
    ['read a registration', 'GET', `/cc/registrations/${theirs.ticket.id}`],
    ['check a guest in', 'POST', '/cc/registrations/check-in', { reference: theirs.ticket.reference }],
    ['record a payment', 'POST', `/cc/registrations/${theirs.ticket.id}/payments`, { amount: 10_000, currency: 'TZS', method: 'MOBILE_MONEY', reference: `X${uniq()}` }],
    ['cancel tickets', 'POST', `/cc/registrations/${theirs.ticket.id}/status`, { status: 'CANCELLED', reason: 'Sample reason' }],
    ['cancel an event', 'POST', `/cc/events/${theirs.event.id}/cancel`, { reason: 'Sample reason', tickets: 1 }],
    ['move a pin', 'POST', `/cc/places/${theirs.place.id}/pin`, { link: 'https://www.google.com/maps/@-3.1111,36.2222,15z' }],
    ['fill in details', 'POST', `/cc/places/${theirs.place.id}/enrich`, {}],
    ['find photos', 'POST', `/cc/places/${theirs.place.id}/photo-search`, {}],
    ['use a photo', 'POST', `/cc/places/${theirs.place.id}/photo`, { url: 'https://upload.wikimedia.org/x.jpg' }],
  ];
  const before = [await eventNow(theirs.event.id), await placeNow(theirs.place.id), await placeNow(theirs.draft.id), await seven(theirs.ticket.id)];
  for (const [what, method, path, body] of refused) {
    const answer = await d.call(method, path, mixed, body);
    assert.ok([403, 404].includes(answer.status), `${what}: ${codeOf(answer)}`);
    assert.ok(!text(answer.body).includes(theirs.mark), what);
  }
  assert.deepEqual([await eventNow(theirs.event.id), await placeNow(theirs.place.id), await placeNow(theirs.draft.id), await seven(theirs.ticket.id)], before);
  for (const path of ['/cc/r/events?pageSize=100', '/cc/r/places?pageSize=100', '/cc/registrations?pageSize=100', '/cc/enquiries?pageSize=100', '/cc/media?pageSize=100']) {
    const answer = await d.call('GET', path, mixed);
    assert.equal(answer.status, 200, path);
    assert.ok(!text(answer.body).includes(theirs.mark), `${path} lists the other business`);
    if (!path.includes('media')) assert.ok(text(answer.body).includes(own.mark), `${path} lists their own`);
  }
  // The extra role itself works in full.
  assert.equal((await d.call('GET', '/cc/people/members', mixed)).status, 200);
  assert.equal((await d.call('GET', '/cc/finance/transactions', mixed)).status, 200);
  // And their own listings stay theirs to run, publishing included.
  assert.equal((await patchEvent(own.event.id, mixed, { summary: 'A new summary' })).status, 200);
  assert.equal((await d.call('POST', `/cc/r/places/${own.draft.id}/status`, mixed, { status: 'PUBLISHED', confirm: true })).status, 200);
});

test('selecting many rows, and saying “all”, reaches only their own', async () => {
  const many = await d.withRole('many', [...PARTNER, 'places.publish', 'places.delete'], 'OWN');
  const own = await d.business(many, 'Many');
  await d.addRole(many.id, ['stories.view']);
  for (const action of ['archive', 'delete']) {
    await d.call('POST', '/cc/r/places/bulk?confirm=yes', many, { ids: [theirs.place.id, theirs.draft.id], action, confirm: true });
    assert.equal((await placeNow(theirs.place.id)).status, 'PUBLISHED');
    assert.equal((await placeNow(theirs.draft.id)).status, 'DRAFT');
  }
  assert.equal((await d.call('DELETE', `/cc/r/places/${theirs.draft.id}?confirm=yes`, many)).status, 404);
  assert.ok(await prisma.place.findUnique({ where: { id: own.place.id } }));
});

test('a full role for the same section does open it, as the owner chose', async () => {
  const both = await d.withRole('both', PARTNER, 'OWN');
  await d.addRole(both.id, ['events.view', 'events.edit']);
  assert.equal((await d.call('GET', `/cc/registrations/${theirs.ticket.id}`, both)).status, 200);
  assert.equal((await patchEvent(theirs.event.id, both, { summary: 'Edited by the team' })).status, 200);
  // Places come only from the limited role, so they stay limited.
  assert.equal((await d.call('PATCH', `/cc/r/places/${theirs.place.id}`, both, { values: { name: 'Renamed' } })).status, 404);
});

test('taking the extra role away, or the listing, counts from the next request', async () => {
  const p = await d.withRole('moves', PARTNER, 'OWN');
  const own = await d.business(p, 'Moves');
  const extra = await d.addRole(p.id, ['events.view', 'events.edit']);
  assert.equal((await d.call('GET', `/cc/r/events/${theirs.event.id}`, p)).status, 200);
  await prisma.userAdminRole.deleteMany({ where: { userId: p.id, roleId: extra.id } });
  assert.equal((await d.call('GET', `/cc/r/events/${theirs.event.id}`, p)).status, 404);
  await prisma.place.update({ where: { id: own.place.id }, data: { managerId: rival.id } });
  assert.equal((await d.call('GET', `/cc/r/places/${own.place.id}`, p)).status, 404);
  assert.ok(!text((await d.call('GET', '/cc/enquiries', p)).body).includes(own.mark));
});

/* ----------------------------- Enquiries: their own places, read only ----------------------------- */

test('a partner reads enquiries about their own places, and nothing of the team’s or of others', async () => {
  await prisma.enquiry.createMany({ data: [
    { reference: `ENP-${uniq()}`, type: 'PARTNERSHIP', subjectType: 'PLACE', subjectId: ours.place.id, subjectTitle: ours.place.name, name: 'Hidden Partnership', phone: '+255700555001', message: 'x' },
    { reference: `ENS-${uniq()}`, type: 'ROOM', status: 'SPAM', subjectType: 'PLACE', subjectId: ours.place.id, subjectTitle: ours.place.name, name: 'Hidden Spam', phone: '+255700555002', message: 'x' },
    { reference: `ENG-${uniq()}`, type: 'GENERAL', name: 'Hidden General', phone: '+255700555003', message: 'x' },
  ] });
  for (const query of ['', '?status=all', '?status=SPAM', '?type=PARTNERSHIP', `?q=${theirs.mark}`, '?q=Hidden', '?subjectId=' + theirs.place.id]) {
    const { status, body } = await d.call('GET', `/cc/enquiries${query}`, partner);
    assert.equal(status, 200, query);
    assert.ok(!/Hidden|Team note|internalNotes|handledBy|decidedBy|decisionReason|notifyStatus|notifyError|userId/.test(text(body)), `${query}: ${text(body)}`);
    assert.ok(!text(body).includes(theirs.mark), query);
  }
  const { body } = await d.call('GET', '/cc/enquiries', partner);
  assert.deepEqual(body.items.map((item: any) => item.id), [ours.enquiry.id]);
  assert.equal(body.items[0].phone, '+255700555111', 'the customer can be answered');
  assert.equal(body.total, 1);
  assert.deepEqual(body.statusCounts, { NEW: 1 }, 'the counts are their own too');
});

test('a partner cannot change, decide, resend or note an enquiry, not even their own', async () => {
  const before = await prisma.enquiry.findUniqueOrThrow({ where: { id: ours.enquiry.id } });
  for (const [method, path, body] of [
    ['PATCH', '', { status: 'CONTACTED' }], ['PATCH', '', { internalNotes: 'mine' }], ['POST', '/decision', { action: 'decline', reason: 'No room left' }], ['POST', '/notify', {}],
  ] as const) assert.equal((await d.call(method, `/cc/enquiries/${ours.enquiry.id}${path}`, partner, body)).status, 403, `${method} ${path}`);
  assert.deepEqual(await prisma.enquiry.findUniqueOrThrow({ where: { id: ours.enquiry.id } }), before);
  assert.equal((await d.call('GET', '/cc/deliveries', partner)).status, 403);
});

test('the contact details of a customer who deleted their account are not shown to a partner, nor found by search', async () => {
  const gone = await d.api.register('ac-gone');
  const row = await prisma.enquiry.create({ data: { reference: `END-${uniq()}`.toUpperCase(), type: 'ROOM', subjectType: 'PLACE', subjectId: ours.place.id, subjectTitle: ours.place.name, userId: gone.id, name: 'Goneguest Sample', phone: '+255700555444', email: 'goneguest@sample.test', message: 'Call Goneguest' } });
  assert.equal((await d.call('POST', '/me/delete-account', gone, { password: 'TestPass-123', confirm: 'DELETE' })).status, 200);
  const list = await d.call('GET', '/cc/enquiries', partner);
  assert.ok(list.body.items.some((item: any) => item.id === row.id), 'the enquiry itself stays');
  assert.ok(!/goneguest|555444/i.test(text(list.body)));
  assert.deepEqual((await d.call('GET', '/cc/enquiries?q=Goneguest', partner)).body.items, []);
  assert.deepEqual((await d.call('GET', '/cc/enquiries?q=555444', partner)).body.items, []);
});

test('staff with the full right see and handle every enquiry as before', async () => {
  const staff = await d.withRole('support', ['enquiries.view', 'enquiries.edit']);
  const { body } = await d.call('GET', '/cc/enquiries?pageSize=100', staff);
  assert.ok([ours, theirs].every((b) => text(body).includes(b.enquiry.reference) && text(body).includes(b.enquiry.internalNotes!)));
  assert.equal((await d.call('PATCH', `/cc/enquiries/${theirs.enquiry.id}`, staff, { status: 'CONTACTED' })).status, 200);
});

test('a new enquiry alerts the team and the partner of that place, and no other partner', async () => {
  const staff = await d.withRole('alerted', ['enquiries.view']);
  const guest = await d.api.register('ac-guest');
  const sent = await d.call('POST', '/community/enquiries', guest, { type: 'ROOM', name: 'Sample Guest', phone: '+255700123456', message: 'Two nights please', subjectType: 'PLACE', subjectId: theirs.place.id, startDate: '2027-02-01', endDate: '2027-02-03', people: 2 });
  assert.equal(sent.status, 201, text(sent.body));
  const reached = async (userId: string) => (await prisma.notification.findMany({ where: { userId } })).filter((n) => text(n).includes(sent.body.reference)).length;
  for (let i = 0; i < 40 && (await reached(staff.id)) === 0; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await reached(staff.id), 1);
  assert.equal(await reached(rival.id), 1, 'whose place it is');
  assert.equal(await reached(partner.id), 0, 'another partner hears nothing');
});

/* ----------------------------- Payment instructions, organiser and ticket links ----------------------------- */

const LOCKED = { paymentInstructions: 'Send money to 0700 000 000 (sample)', host: 'ENHAKKORE', hostName: 'Someone else', externalUrl: 'https://tickets.sample.test/buy' };

test('a partner cannot change where buyers pay, who organises or where tickets are sold, alone or among other changes', async () => {
  const before = await eventNow(ours.event.id);
  for (const [field, value] of Object.entries(LOCKED)) {
    for (const values of [{ [field]: value }, { [field]: value, title: 'Changed with it' }]) {
      const answer = await patchEvent(ours.event.id, partner, values);
      assert.equal(codeOf(answer), '403/team_only_fields', field);
    }
  }
  for (const cleared of ['', null]) assert.equal((await patchEvent(ours.event.id, partner, { paymentInstructions: cleared })).status, 403, 'nor empty it');
  assert.deepEqual(await eventNow(ours.event.id), before, 'nothing was saved, the title included');
  const buyer = await d.api.register('ac-payer');
  const bought = await d.call('POST', `/community/events/${ours.event.slug}/register`, buyer, { ticketId: ours.event.tickets[0]!.id, quantity: 1, name: 'Sample Buyer', phone: '+255700222333' });
  assert.equal(bought.body.paymentInstructions, before.paymentInstructions, 'buyers are told what the team set');
});

test('the form sent whole, with those fields unchanged, saves the rest', async () => {
  const now = (await d.call('GET', `/cc/r/events/${ours.event.id}`, partner)).body;
  const values = now.values ?? now;
  const answer = await patchEvent(ours.event.id, partner, { paymentInstructions: values.paymentInstructions, host: values.host, hostName: values.hostName, externalUrl: values.externalUrl ?? '', summary: 'A better summary', address: 'Sample street 5' });
  assert.equal(answer.status, 200, text(answer.body));
  const after = await eventNow(ours.event.id);
  assert.equal(after.summary, 'A better summary');
  assert.equal(after.paymentInstructions, ours.event.paymentInstructions);
});

test('a new event or a copy made by a partner carries none of them and never claims to be Enhakkore’s', async () => {
  const maker = await d.withRole('maker', [...PARTNER, 'events.create', 'events.publish', 'experiences.create'], 'OWN');
  const own = await d.business(maker, 'Maker');
  const [category, country] = await Promise.all([prisma.category.findFirstOrThrow({ where: { kind: 'EVENT', parentId: null, status: 'PUBLISHED' } }), prisma.country.findFirstOrThrow({ where: { code: 'TZ' } })]);
  await prisma.event.update({ where: { id: own.event.id }, data: { categoryId: category.id, countryId: country.id, host: 'ENHAKKORE', externalUrl: 'https://tickets.sample.test/old' } });
  const copy = await d.call('POST', `/cc/r/events/${own.event.id}/duplicate`, maker, {});
  assert.equal(copy.status, 201, text(copy.body));
  const made = await d.call('POST', '/cc/r/events', maker, { values: { ...LOCKED, managerId: rival.id, title: `New ${uniq()}`, categoryId: category.id, summary: 'A sample', description: 'A sample event', startsAt: new Date(Date.now() + 9e8).toISOString(), endsAt: new Date(Date.now() + 9.1e8).toISOString(), venue: 'Hall', countryId: country.id, timezone: 'Africa/Dar_es_Salaam' } });
  assert.equal(made.status, 201, text(made.body));
  for (const id of [copy.body.id, made.body.id]) {
    const row = await eventNow(id);
    assert.deepEqual([row.paymentInstructions, row.host, row.hostName, row.externalUrl, row.managerId], [null, 'THIRD_PARTY', null, null, maker.id]);
  }
});

test('authorised staff still change them, and the audit trail says so', async () => {
  const staff = await d.withRole('eventstaff', ['events.view', 'events.edit']);
  const answer = await patchEvent(theirs.event.id, staff, LOCKED);
  assert.equal(answer.status, 200, text(answer.body));
  const row = await eventNow(theirs.event.id);
  assert.deepEqual([row.paymentInstructions, row.host, row.hostName, row.externalUrl], Object.values(LOCKED));
  const line = await prisma.auditLog.findFirst({ where: { entityId: theirs.event.id, actorId: staff.id }, orderBy: { createdAt: 'desc' } });
  assert.ok(line && text(line).includes('paymentInstructions'));
});

test('a partner cannot use the archive to publish without the right to', async () => {
  const draft = await prisma.event.update({ where: { id: (await d.event({ managerId: partner.id })).id }, data: { status: 'DRAFT' } });
  const status = (to: string) => d.call('POST', `/cc/r/events/${draft.id}/status`, partner, { status: to, confirm: true });
  assert.equal((await status('PUBLISHED')).status, 403);
  assert.equal((await status('ARCHIVED')).status, 200);
  assert.equal((await status('PUBLISHED')).status, 403);
  assert.equal((await patchEvent(draft.id, partner, { status: 'PUBLISHED' })).status, 403);
  assert.notEqual((await eventNow(draft.id)).status, 'PUBLISHED');
});

/* ----------------------------- What the default partner roles saw of others ----------------------------- */

test('a partner sees neither others’ private address, drafts, photos and people, nor the review queues', async () => {
  const visitor = await d.api.register('ac-visitor');
  const address = async (who: { token: string }, b: Business) => text((await d.call('GET', `/public/events/${b.event.slug}`, who)).body).includes(`Private address ${b.mark}`);
  assert.equal(await address(partner, ours), true, 'their own');
  assert.equal(await address(partner, theirs), false);
  assert.equal(await address(visitor, theirs), false);
  for (const path of ['/cc/moderation/queue', '/cc/moderation/history', '/cc/organiser-applications', '/cc/deliveries', '/cc/places-import/drafts']) {
    const answer = await d.call('GET', path, partner);
    assert.ok([403, 404].includes(answer.status), `${path}: ${codeOf(answer)}`);
  }
  assert.ok(!text((await d.call('GET', `/cc/lookup/places?q=${theirs.mark}`, partner)).body).includes(theirs.draft.name));
  assert.ok(text((await d.call('GET', `/cc/lookup/places?q=${ours.mark}`, partner)).body).includes(ours.draft.name));
  assert.deepEqual((await d.call('GET', `/cc/lookup/users?q=${theirs.mark}`, partner)).body.map((row: any) => row.id), [partner.id]);
  const media = await d.call('GET', '/cc/media', partner);
  assert.deepEqual(media.body.items.map((item: any) => item.id), [ours.media.id]);
  assert.ok(!text(media.body).includes(theirs.mark), 'folder names included');
});

test('a partner’s overview counts their own listings and shows no money or members', async () => {
  const { status, body } = await d.call('GET', '/cc/overview', partner);
  assert.equal(status, 200);
  assert.equal(body.counts.places, 1);
  assert.ok(!body.counts.members);
  assert.ok(Object.values(body.money ?? {}).filter((value) => value !== null && typeof value !== 'string').length === 0, text(body.money));
  assert.ok(!text(body).includes(theirs.mark));
});

test('a partner’s ordinary work still goes on: details, pin, photos, guests', async () => {
  assert.equal((await d.call('PATCH', `/cc/r/places/${ours.place.id}`, partner, { values: { summary: 'By the river' } })).status, 200);
  assert.equal((await d.call('POST', `/cc/places/${ours.place.id}/pin`, partner, { link: 'https://www.google.com/maps/@-3.1111,36.2222,15z' })).status, 200);
  assert.equal((await placeNow(ours.place.id)).latitude, -3.1111);
  assert.equal((await d.call('POST', '/cc/media', partner, { url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', title: 'Front door' })).status, 201);
  assert.equal((await d.call('GET', `/cc/registrations/${ours.ticket.id}`, partner)).status, 200);
  const me = (await d.call('GET', '/cc/me', partner)).body;
  assert.deepEqual([...me.permissions].sort(), [...PARTNER].sort());
  assert.deepEqual([...me.ownPermissions].sort(), [...PARTNER].sort());
});

/* ----------------------------- The role editor ----------------------------- */

test('the owner cannot save a limited role with rights that have no owner to check; other roles save as before', async () => {
  const step = await d.api.request('POST', '/auth/reauth', { token: d.owner, body: { password: DEMO_PASSWORD } });
  const headers = { 'X-Reauth': step.body.reauthToken };
  const send = (method: string, path: string, body: unknown) => d.api.request(method, path, { token: d.owner, headers, body });
  for (const permissions of [['*'], ['places.view', 'finance.view'], ['places.*'], ['bookings.confirm_unpaid'], ['enquiries.view', 'enquiries.edit'], ['media.delete']]) {
    assert.equal(codeOf(await send('POST', '/cc/people/roles', { name: `Limited ${uniq()}`, permissions, scope: 'OWN' })), '422/not_partner_safe', String(permissions));
  }
  const kept = await send('POST', '/cc/people/roles', { name: `Limited ${uniq()}`, permissions: PARTNER, scope: 'OWN' });
  assert.equal(kept.status, 201, text(kept.body));
  assert.equal((await send('PATCH', `/cc/people/roles/${kept.body.id}`, { permissions: [...PARTNER, 'members.view'] })).status, 422);
  const full = await send('POST', '/cc/people/roles', { name: `Full ${uniq()}`, permissions: ['finance.view'], scope: 'ALL' });
  assert.equal(full.status, 201);
  assert.equal((await send('PATCH', `/cc/people/roles/${full.body.id}`, { scope: 'OWN' })).status, 422, 'nor turn a full role into one');
  // A role saved before this rule can still be renamed; its extra rights already give nothing.
  const old = await d.withRole('old', ['*'], 'OWN');
  assert.equal((await send('PATCH', `/cc/people/roles/${old.roleId}`, { name: `Renamed ${uniq()}` })).status, 200);
});

test('a partner cannot act on another account by holding staff rights in a limited role', async () => {
  const p = await d.withRole('boss', ['*'], 'OWN');
  const member = await d.api.register('ac-target');
  for (const [path, body] of [[`/cc/people/members/${member.id}/status`, { status: 'SUSPENDED', reason: 'Sample reason' }], ['/cc/people/roles', { name: 'x', permissions: ['*'], scope: 'ALL' }]] as const) assert.equal((await d.call('POST', path, p, body)).status, 403, path);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).status, 'ACTIVE');
});
