import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, prisma } from './helpers';
import { harness, type Harness, type Member } from './p1-child-helpers';

/**
 * Follow-up to A2-1/A2-2: GET /experience-chats/subject/updates (an event page's Updates tab) named the
 * organiser of every announcement to every attendee, whatever their age category.
 *
 * Now it applies the same rule as the chat's message list (chatVisibility): an author the viewer may not
 * see by name (another age category, or the viewer inside the pause after a change of category) is the
 * anonymous "Member" label, with no id, username or picture, and not flagged as organiser. The organiser,
 * staff, the author themselves and same-category attendees still see the name.
 */
let h: Harness;
let admin = '';
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function eventWith(organiser: Member, attendees: Member[]) {
  const event = await prisma.event.create({
    data: { slug: `p1-upd-${uniq()}`, title: 'P1 updates event', description: 'x', startsAt: new Date(Date.now() + 700 * 86_400_000), status: 'PUBLISHED', managerId: organiser.id, createdById: organiser.id, registrationMode: 'ENHAKKORE', chatEnabled: true },
  });
  for (const a of attendees) {
    await prisma.eventRegistration.create({ data: { reference: `EVT-${uniq().toUpperCase()}`.slice(0, 16), eventId: event.id, userId: a.id, name: a.name, phone: `+2557160${String(Math.floor(Math.random() * 90000) + 10000)}`, status: 'CONFIRMED' } });
  }
  const opened = await h.api.request('POST', '/experience-chats/open', { token: organiser.token, body: { subjectType: 'EVENT', subjectId: event.id } });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const sent = await h.api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: organiser.token, body: { kind: 'ANNOUNCEMENT', body: 'Doors open at 6pm.' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  return event.id;
}

const updates = (token: string, eventId: string) => h.api.request('GET', `/experience-chats/subject/updates?type=EVENT&id=${eventId}`, { token });

function assertAnonymous(body: any, organiser: Member, label: string) {
  assert.equal(body.items.length, 1, label);
  const item = body.items[0];
  assert.equal(item.body, 'Doors open at 6pm.', `${label}: the update itself is still shown`);
  assert.equal(item.author.anonymous, true, `${label}: anonymous author`);
  assert.equal(item.author.id, '', `${label}: no id`);
  assert.equal(item.author.name, 'Member');
  assert.equal(item.author.avatarUrl, null);
  assert.equal(item.author.isOrganizer, false, `${label}: not flagged as organiser`);
  const text = JSON.stringify(body);
  for (const leak of [organiser.id, organiser.username, organiser.name, organiser.name.split(' ')[0]!]) assert.ok(!text.includes(leak), `${label}: leaks ${leak}`);
}

function assertNamed(body: any, organiser: Member, label: string) {
  assert.equal(body.items.length, 1, label);
  const item = body.items[0];
  assert.equal(item.author.id, organiser.id, `${label}: named`);
  assert.equal(item.author.name, `@${organiser.username}`);
  assert.equal(item.author.isOrganizer, true);
  assert.ok(!item.author.anonymous);
}

before(async () => {
  h = await harness('su');
  admin = await h.api.login(ACCOUNTS.admin);
});
after(async () => {
  await h.close();
});

describe('/subject/updates: organiser identity follows the age rule', () => {
  test('a 16+ organiser is not named to an under-16 attendee; adults, the organiser and staff see the name', async () => {
    const organiser = await h.member('suo', 30);
    const kid = await h.member('suk', 14);
    const adult = await h.member('sua', 25);
    const eventId = await eventWith(organiser, [kid, adult]);

    const forKid = await updates(kid.token, eventId);
    assert.equal(forKid.status, 200, JSON.stringify(forKid.body));
    assertAnonymous(forKid.body, organiser, 'under-16 attendee');
    assertNamed((await updates(adult.token, eventId)).body, organiser, 'adult attendee');
    assertNamed((await updates(organiser.token, eventId)).body, organiser, 'organiser');
    assertNamed((await updates(admin, eventId)).body, organiser, 'staff');
  });

  test('an under-16 organiser is not named to a 16+ attendee; under-16 attendees, the organiser and staff see the name', async () => {
    const organiser = await h.member('suu', 15);
    const kid = await h.member('suv', 13);
    const adult = await h.member('suw', 40);
    const eventId = await eventWith(organiser, [kid, adult]);

    assertAnonymous((await updates(adult.token, eventId)).body, organiser, '16+ attendee');
    assertNamed((await updates(kid.token, eventId)).body, organiser, 'under-16 attendee');
    assertNamed((await updates(organiser.token, eventId)).body, organiser, 'organiser');
    assertNamed((await updates(admin, eventId)).body, organiser, 'staff');
  });

  test('an attendee inside the pause after a change of category sees no names', async () => {
    const organiser = await h.member('sux', 30);
    const adult = await h.member('suy', 30);
    const eventId = await eventWith(organiser, [adult]);
    await prisma.user.update({ where: { id: adult.id }, data: { ageCategoryChangedAt: new Date() } });
    assertAnonymous((await updates(adult.token, eventId)).body, organiser, 'paused attendee');
  });

  test('people not taking part still get nothing (403)', async () => {
    const organiser = await h.member('suz', 30);
    const outsider = await h.member('suq', 30);
    const eventId = await eventWith(organiser, []);
    const r = await updates(outsider.token, eventId);
    assert.ok([403, 404].includes(r.status), JSON.stringify(r.body));
    assert.ok(!JSON.stringify(r.body).includes(organiser.username));
  });
});
