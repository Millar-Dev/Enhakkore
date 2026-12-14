import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ageGroup } from '@enhakkore/shared';
import { ACCOUNTS, openDeparture, prisma, startApi, type Api } from './helpers';

/**
 * Round-2 age-safety fixes (r49): the accepted age range at every date-of-birth entry point, the
 * permanent lock, the pause after a change of category (including from an unknown age), the pause
 * applied to the viewer, the trip page, the private-message oracle, single-category member spaces and
 * the approved mixed-age exception, chat member lists, and what a change of category does to chats.
 */
let api: Api;
let adminToken: string;
const stamp = Date.now().toString(36);
let counter = 0;

function dobFor(age: number) {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear() - age, d.getUTCMonth(), d.getUTCDate()) - 40 * 86400_000);
}
const day = (age: number) => dobFor(age).toISOString().slice(0, 10);

type M = { token: string; id: string; username: string; email: string };
async function member(prefix: string, age: number | null, visible = true): Promise<M> {
  counter += 1;
  const username = `${prefix}_${stamp}${counter}`.toLowerCase().slice(0, 20);
  const email = `${prefix}-r49f-${stamp}-${counter}@test.local`;
  const r = await api.request('POST', '/auth/register', {
    body: { name: `${prefix} Person`, email, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', city: 'Dar es Salaam', dateOfBirth: age === null ? '1995-05-10' : day(age), username },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.user.id as string;
  if (age === null) await prisma.user.update({ where: { id }, data: { dateOfBirth: null } });
  const m = { token: r.body.token as string, id, username, email };
  if (visible) assert.equal((await api.request('PATCH', '/me', { token: m.token, body: { profileVisibility: 'MEMBERS' } })).status, 200);
  return m;
}
const ownerSets = (m: M, dateOfBirth: string) => api.request('PUT', `/cc/members/${m.id}/date-of-birth`, { token: adminToken, body: { dateOfBirth, reason: 'Checked an identity document.' } });

async function activity(organiser: M, extra: Record<string, unknown> = {}) {
  counter += 1;
  return prisma.activity.create({
    data: {
      slug: `r49-act-${stamp}-${counter}`, title: `R49 Activity ${counter}`, description: 'A member-hosted activity for the age-safety tests.', status: 'PUBLISHED', source: 'COMMUNITY',
      organiserName: 'Organiser', organiserUserId: organiser.id, startsAt: new Date(Date.now() + 5 * 86400_000), chatEnabled: true, ...extra,
    },
  });
}
const joinActivity = (m: M, slug: string) => api.request('POST', `/community/activities/${slug}/join`, { token: m.token, body: {} });

async function communityGroup(owner: M, name: string) {
  counter += 1;
  const r = await api.request('POST', '/community/groups', {
    token: owner.token,
    body: { kind: 'COMMUNITY', name: `${name} ${stamp} ${counter}`, description: 'A community group made for the age-safety tests.', country: 'Tanzania', city: 'Dar es Salaam', contactName: 'Owner Person', contactPhone: `+2557000${String(10000 + counter).slice(-5)}` },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.slug as string;
}

before(async () => {
  api = await startApi();
  adminToken = await api.login(ACCOUNTS.admin);
});
after(async () => api.close());

/* ------------------------------------------------- 1: age range and lock */

describe('date of birth: accepted range at every entry point, permanent lock', () => {
  test('registration refuses 100+ and under-13 dates, and rolled-over calendar dates', async () => {
    for (const [dateOfBirth, message] of [[day(100), 'Enter a real date of birth.'], [day(120), 'Enter a real date of birth.'], ['2001-02-30', 'Enter a real date of birth.'], [day(12), 'You need to be at least 13 to create an Enhakkore account.']]) {
      counter += 1;
      const r = await api.request('POST', '/auth/register', { body: { name: 'Range Person', email: `range-${stamp}-${counter}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth } });
      assert.equal(r.status, 422, `${dateOfBirth}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error.fields.dateOfBirth, message);
    }
    assert.equal((await member('rgok', 99)).id.length > 0, true, '99 is still accepted');
  });

  test('PATCH /me first set, correction requests and the owner route use the same range', async () => {
    const first = await member('rgfs', null);
    for (const dateOfBirth of [day(100), day(120), day(12)]) {
      const r = await api.request('PATCH', '/me', { token: first.token, body: { dateOfBirth } });
      assert.equal(r.status, 400, `${dateOfBirth}: ${JSON.stringify(r.body)}`);
    }
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: first.id } })).dateOfBirth, null, 'nothing saved');

    const saved = await member('rgcr', 30);
    for (const dateOfBirth of [day(100), day(12)]) {
      const r = await api.request('POST', '/me/date-of-birth/correction', { token: saved.token, body: { dateOfBirth, reason: 'I typed the wrong year when I signed up.' } });
      assert.equal(r.status, 400, `${dateOfBirth}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(await prisma.dobCorrectionRequest.count({ where: { userId: saved.id } }), 0);

    for (const dateOfBirth of [day(100), day(120), day(12), '2001-02-30']) assert.equal((await ownerSets(saved, dateOfBirth)).status, 400, dateOfBirth);
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: saved.id } })).dateOfBirth), 'SIXTEEN_PLUS');
  });

  test('a request saved before the rule that is no longer acceptable cannot be approved', async () => {
    const m = await member('rgap', 30);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: m.id } });
    const req = await prisma.dobCorrectionRequest.create({ data: { userId: m.id, currentDob: user.dateOfBirth!, requestedDob: dobFor(119), reason: 'Saved before the accepted range existed.' } });
    const r = await api.request('POST', `/cc/age-reviews/${req.id}/approve`, { token: adminToken, body: { note: 'checked' } });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).dateOfBirth), 'SIXTEEN_PLUS');
  });

  test('a stored date stays locked even when it now reads as an unknown age (age-120 rollover)', async () => {
    const m = await member('rglk', 30);
    await prisma.user.update({ where: { id: m.id }, data: { dateOfBirth: dobFor(121) } });
    assert.equal(ageGroup((await prisma.user.findUniqueOrThrow({ where: { id: m.id } })).dateOfBirth), 'UNKNOWN');
    const status = await api.request('GET', '/me/date-of-birth', { token: m.token });
    assert.equal(status.body.locked, true, JSON.stringify(status.body));
    const r = await api.request('PATCH', '/me', { token: m.token, body: { dateOfBirth: day(14) } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'dob_locked');
  });

  test('a first date of birth (none stored) starts no pause; unknown → a category by staff starts one', async () => {
    const fresh = await member('rgnp', null);
    assert.equal((await api.request('PATCH', '/me', { token: fresh.token, body: { dateOfBirth: day(30) } })).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: fresh.id } })).ageCategoryChangedAt, null, 'first set: no pause');

    const rolled = await member('rgup', 30);
    await prisma.user.update({ where: { id: rolled.id }, data: { dateOfBirth: dobFor(121), ageCategoryChangedAt: null } });
    const r = await ownerSets(rolled, day(14));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ageCategory, 'UNDER16');
    assert.ok((await prisma.user.findUniqueOrThrow({ where: { id: rolled.id } })).ageCategoryChangedAt, 'unknown (stored) → under-16 is a change of category with the 14-day pause');
  });
});

/* --------------------------------------------- 2: the pause covers viewers */

describe('the 14-day pause applies to the viewer', () => {
  test('a paused member finds nobody, sees no profile and cannot RSVP, open a chat, message or share distance', async () => {
    const paused = await member('pvp', 30);
    const other = await member('pvo', 31);
    const host = await member('pvh', 32);
    await prisma.connection.create({ data: { requesterId: paused.id, addresseeId: other.id, status: 'ACCEPTED', respondedAt: new Date() } });
    await prisma.user.update({ where: { id: paused.id }, data: { ageCategoryChangedAt: new Date() } });
    assert.equal((await api.request('GET', `/public/u/${other.username}`, { token: paused.token })).status, 404, 'profile by username');
    assert.equal((await api.request('GET', `/public/u/${other.username}`)).status, 200, 'the profile itself exists');
    const search = await api.request('GET', `/community/members?q=pvo_`, { token: paused.token });
    assert.ok(search.status !== 200 || !JSON.stringify(search.body).includes(other.id), 'people search finds nobody');
    const categoryId = (await prisma.category.findFirstOrThrow({ where: { name: 'House Parties', experienceSection: 'NIGHTLIFE' } })).id;
    const g = await api.request('POST', '/community/xp/gatherings', {
      token: host.token,
      body: { title: `R49P ${stamp}`, description: 'Good music, good people and the right vibes.', categoryId, startsAt: new Date(Date.now() + 5 * 86400_000).toISOString(), countryCode: 'TZ', city: 'Dar es Salaam', area: 'Masaki', ageRestriction: '', photos: ['/uploads/a.jpg'], coverIndex: 0 },
    });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    const page = await api.request('GET', `/public/xp/gatherings/${g.body.slug}`, { token: paused.token });
    assert.ok(page.status === 404 || page.body.gathering.host.username === null, 'the host is not named to a paused viewer');
    const rsvp = await api.request('POST', `/community/xp/gatherings/${g.body.slug}/rsvp`, { token: paused.token, body: { status: 'GOING' } });
    assert.equal(rsvp.status, 403);
    assert.equal(rsvp.body.error.code, 'age_cooldown');
    const start = await api.request('POST', '/messages/start', { token: paused.token, body: { userId: other.id } });
    assert.equal(start.status, 403);
    assert.equal(start.body.error.code, 'age_cooldown');
    assert.equal((await api.request('PUT', '/social/me', { token: paused.token, body: { friendLocation: true } })).status, 403, 'friend distance opt-in');
  });
});

/* ------------------------------------------------------- 3: trip page */

describe('trip page: travellers and reviews', () => {
  test('under-16 travellers and reviewers follow the viewer’s category; hidden anonymised; private location hides the country', async () => {
    const kid = await member('tpk', 14);
    const kid2 = await member('tpl', 15);
    const adult = await member('tpa', 30);
    const hiddenAdult = await member('tph', 31);
    await api.request('PATCH', '/me', { token: kid.token, body: { profileFields: { location: 'PRIVATE' } } });
    await api.request('PATCH', '/me', { token: hiddenAdult.token, body: { profileVisibility: 'HIDDEN' } });
    const departure = await openDeparture('mikumi-adventure', 3);
    const book = async (m: M) => {
      const b = await api.request('POST', '/bookings', { token: m.token, body: { tripDateId: departure.id, travellers: 1, travellerDetails: [{ fullName: `${m.username} Traveller` }], paymentMethod: 'MOBILE_MONEY' } });
      assert.equal(b.status, 201, JSON.stringify(b.body));
      const row = await prisma.booking.findFirstOrThrow({ where: { userId: m.id, tripDateId: departure.id } });
      await prisma.booking.update({ where: { id: row.id }, data: { status: 'CONFIRMED' } });
      return row.id;
    };
    const kidBooking = await book(kid);
    await book(hiddenAdult);
    await prisma.review.create({ data: { tripId: departure.tripId, organizerId: departure.trip.organizerId, userId: kid.id, bookingId: kidBooking, rating: 5, body: `R49 kid review ${stamp}` } });
    type T = { id: string; name: string; country: string | null };
    const view = async (token?: string) => {
      const page = await api.request('GET', '/trips/mikumi-adventure', { token });
      assert.equal(page.status, 200);
      const review = (page.body.reviews as { body: string; author: T }[]).find((r) => r.body === `R49 kid review ${stamp}`);
      return { travellers: page.body.travellers as T[], review, raw: JSON.stringify(page.body) };
    };
    for (const token of [undefined, adult.token]) {
      const v = await view(token);
      assert.ok(!v.raw.includes(kid.id) && !v.raw.includes(kid.username), 'no under-16 for signed-out visitors and 16+ members');
      assert.equal(v.review?.author.id, '', 'the under-16 reviewer is anonymous');
    }
    const byAdult = await view(adult.token);
    assert.ok(!byAdult.raw.includes(hiddenAdult.id), 'a hidden profile is not linked');
    assert.ok(byAdult.travellers.some((t) => t.id === '' && t.name === 'Traveller'), 'a hidden profile is shown as an anonymous traveller');
    const byKid = await view(kid2.token);
    const k = byKid.travellers.find((t) => t.id === kid.id);
    assert.ok(k, 'an under-16 sees another under-16 traveller');
    assert.equal(k!.country, null, 'location: private hides the country');
    assert.equal(byKid.review?.author.id, kid.id);
    assert.equal(byKid.review?.author.country, null);
    assert.ok(!byKid.raw.includes(hiddenAdult.id) && !byKid.raw.includes(adult.id), 'no 16+ traveller is linked for an under-16');
  });

  test('place reviews: the country follows the reviewer’s location setting', async () => {
    const reviewer = await member('prv', 30);
    await prisma.user.update({ where: { id: reviewer.id }, data: { country: 'Kenya' } });
    await api.request('PATCH', '/me', { token: reviewer.token, body: { profileFields: { location: 'PRIVATE' } } });
    const place = await prisma.place.findFirstOrThrow({ where: { status: 'PUBLISHED' } });
    await prisma.placeReview.create({ data: { placeId: place.id, userId: reviewer.id, rating: 4, body: `R49 place review ${stamp} with enough words.`, status: 'PUBLISHED' } });
    const page = await api.request('GET', `/public/places/${place.slug}`);
    assert.equal(page.status, 200);
    const review = (page.body.reviews as { body: string; author: { country: string | null } }[]).find((r) => r.body.startsWith(`R49 place review ${stamp}`));
    assert.ok(review);
    assert.equal(review!.author.country, null);
  });
});

/* -------------------------------------------------- 4: message oracle */

describe('POST /messages/start never reveals a category', () => {
  test('cross-category, paused, blocked, stranger and missing members all get the same answer', async () => {
    const adult = await member('moa', 30);
    const teen = await member('mot', 14);
    const pausedPeer = await member('mop', 31);
    const blocker = await member('mob', 32);
    const stranger = await member('mos', 33);
    for (const other of [teen, pausedPeer, blocker]) await prisma.connection.create({ data: { requesterId: adult.id, addresseeId: other.id, status: 'ACCEPTED', respondedAt: new Date() } });
    await prisma.user.update({ where: { id: pausedPeer.id }, data: { ageCategoryChangedAt: new Date() } });
    await prisma.block.create({ data: { blockerId: blocker.id, blockedId: adult.id } });
    const answers = new Set<string>();
    for (const userId of [teen.id, pausedPeer.id, blocker.id, stranger.id, `c${stamp}missing0000`]) {
      const r = await api.request('POST', '/messages/start', { token: adult.token, body: { userId } });
      answers.add(`${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.deepEqual([...answers], ['404 {"error":{"code":"not_found","message":"That member is not available."}}']);
  });
});

/* ------------------------------------- 5: single-category member spaces */

describe('member-created spaces belong to one category', () => {
  test('member-hosted activity: cross-category join answers like a missing one; legacy rows are not listed', async () => {
    const host = await member('sah', 30);
    const kid = await member('sak', 14);
    const adult = await member('saa', 25);
    const a = await activity(host);
    const refused = await joinActivity(kid, a.slug);
    const missing = await joinActivity(kid, `${a.slug}-nope`);
    assert.equal(refused.status, 404);
    assert.deepEqual(refused.body, missing.body);
    assert.equal((await joinActivity(adult, a.slug)).status, 201);
    await prisma.activityParticipant.create({ data: { activityId: a.id, userId: kid.id, status: 'APPROVED' } });
    const hosting = await api.request('GET', '/community/hosting', { token: host.token });
    const row = (hosting.body as { id: string; participants: { user: { id: string } }[] }[]).find((r) => r.id === a.id)!;
    assert.ok(row.participants.some((p) => p.user.id === adult.id));
    assert.ok(!row.participants.some((p) => p.user.id === kid.id), 'the organiser does not see the other category');
  });

  test('an under-16’s activity refuses adults the same way', async () => {
    const kidHost = await member('sbh', 15);
    const adult = await member('sba', 30);
    const kid = await member('sbk', 14);
    const a = await activity(kidHost);
    assert.equal((await joinActivity(adult, a.slug)).status, 404);
    assert.equal((await joinActivity(kid, a.slug)).status, 201);
  });

  test('member-created group, study group and guild: other category refused with not-found', async () => {
    const owner = await member('sgo', 30);
    const kid = await member('sgk', 14);
    const adult = await member('sga', 26);
    const slug = await communityGroup(owner, 'Single Group');
    const kidJoin = await api.request('POST', `/community/groups/${slug}/join`, { token: kid.token, body: {} });
    assert.equal(kidJoin.status, 404, JSON.stringify(kidJoin.body));
    assert.equal((await api.request('POST', `/community/groups/${slug}/join`, { token: adult.token, body: {} })).status, 200);

    const sg = await api.request('POST', '/community/study-groups', { token: owner.token, body: { name: `R49 Study ${stamp}`, subject: 'Mathematics', description: 'A study group for the age-safety tests, all welcome.' } });
    assert.ok(sg.status < 300, JSON.stringify(sg.body));
    assert.equal((await api.request('POST', `/community/xp/communities/${sg.body.slug}/join`, { token: kid.token, body: {} })).status, 404);
    assert.equal(await prisma.communityMember.count({ where: { userId: kid.id, community: { slug: sg.body.slug } } }), 0);

    const guild = await api.request('POST', '/gaming/groups', { token: owner.token, body: { kind: 'SQUAD', name: `R49 Squad ${stamp}` } });
    assert.equal(guild.status, 201, JSON.stringify(guild.body));
    assert.equal((await api.request('POST', `/gaming/groups/${guild.body.slug}/join`, { token: kid.token, body: {} })).status, 404);
    assert.ok((await api.request('POST', `/gaming/groups/${guild.body.slug}/join`, { token: adult.token, body: {} })).status < 300);
  });

  test('approved mixed-age: official community admits both; managers see everyone, members only their own category', async () => {
    const owner = await member('smo', 30);
    const kid = await member('smk', 14);
    const adult = await member('sma', 26);
    const slug = await communityGroup(owner, 'Official Group');
    await prisma.community.update({ where: { slug }, data: { official: true } });
    for (const m of [kid, adult]) assert.equal((await api.request('POST', `/community/groups/${slug}/join`, { token: m.token, body: {} })).status, 200);
    const roster = await api.request('GET', `/community/xp/communities/${slug}/members`, { token: owner.token });
    assert.equal(roster.status, 200, JSON.stringify(roster.body));
    const ids = (roster.body.items as { userId: string }[]).map((r) => r.userId);
    assert.ok(ids.includes(kid.id) && ids.includes(adult.id), 'the manager of a mixed-age community sees every member');
    const people = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: adult.token });
    assert.ok(!(people.body.items as { id: string }[]).some((i) => i.id === kid.id), 'an ordinary adult member never sees an under-16');
    const byKid = await api.request('GET', `/community/xp/communities/${slug}/people`, { token: kid.token });
    assert.ok(!(byKid.body.items as { id: string }[]).some((i) => i.id === adult.id || i.id === owner.id), 'an under-16 never sees adult members');
  });
});

/* -------------------------------------------- 6: chat member lists */

describe('experience chats: members and authors follow the viewer’s category', () => {
  test('verified organiser’s activity (mixed-age): organiser sees all; members see their category; authors are not linkable', async () => {
    const organiser = await member('cho', 35);
    await prisma.organiserApplication.create({ data: { userId: organiser.id, legalName: 'Organiser Person', phone: '+255700000111', email: organiser.email, description: 'Verified organiser for tests.', status: 'APPROVED', identityCheckedAt: new Date() } });
    const kid = await member('chk', 14);
    const adult = await member('cha', 27);
    const hidden = await member('chh', 28);
    const a = await activity(organiser);
    for (const m of [kid, adult, hidden]) assert.equal((await joinActivity(m, a.slug)).status, 201, m.username);
    await api.request('PATCH', '/me', { token: hidden.token, body: { profileVisibility: 'HIDDEN' } });
    const opened = await api.request('POST', '/experience-chats/open', { token: kid.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const chatId = opened.body.id as string;
    assert.equal((await api.request('POST', `/experience-chats/${chatId}/messages`, { token: kid.token, body: { body: 'Hello from the kid' } })).status, 201);
    await api.request('POST', '/experience-chats/open', { token: adult.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });
    await api.request('POST', '/experience-chats/open', { token: hidden.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });

    const members = async (m: M) => ((await api.request('GET', `/experience-chats/${chatId}`, { token: m.token })).body.members as { id: string; name: string }[]);
    const byOrganiser = (await members(organiser)).map((x) => x.id);
    assert.ok(byOrganiser.includes(kid.id) && byOrganiser.includes(adult.id) && byOrganiser.includes(hidden.id), 'the responsible organiser sees everyone');
    const byAdult = await members(adult);
    assert.ok(!byAdult.some((x) => x.id === kid.id), 'an adult member does not see the under-16');
    assert.ok(!byAdult.some((x) => x.id === hidden.id), 'a hidden member is not linked for ordinary members');
    assert.ok(byAdult.some((x) => x.id.startsWith('hidden-') && x.name === 'Member'));
    assert.ok(!(await members(kid)).some((x) => x.id === adult.id), 'the under-16 does not see adult members');

    const messages = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: adult.token });
    const fromKid = (messages.body.items as { body: string; author: { id: string; name: string } }[]).find((x) => x.body === 'Hello from the kid')!;
    assert.equal(fromKid.author.id, '');
    assert.equal(fromKid.author.name, 'Member');
    const inbox = await api.request('GET', '/experience-chats', { token: adult.token });
    const row = (inbox.body.items as { id: string; lastAuthor: string | null; lastMessage: { author: { id: string } } | null }[]).find((x) => x.id === chatId);
    if (row?.lastMessage) {
      assert.equal(row.lastMessage.author.id, '', 'inbox preview does not link the under-16');
      assert.equal(row.lastAuthor, 'Member');
    }
    const byOrganiserMessages = await api.request('GET', `/experience-chats/${chatId}/messages`, { token: organiser.token });
    assert.equal((byOrganiserMessages.body.items as { body: string; author: { id: string } }[]).find((x) => x.body === 'Hello from the kid')!.author.id, kid.id);
  });

  test('single-category activity chat: a legacy member of the other category has no place and is not listed', async () => {
    const host = await member('csh', 30);
    const adult = await member('csa', 26);
    const kid = await member('csk', 14);
    const a = await activity(host);
    assert.equal((await joinActivity(adult, a.slug)).status, 201);
    await prisma.activityParticipant.create({ data: { activityId: a.id, userId: kid.id, status: 'APPROVED' } });
    const opened = await api.request('POST', '/experience-chats/open', { token: adult.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    await prisma.conversationMember.create({ data: { conversationId: opened.body.id, userId: kid.id } });
    assert.notEqual((await api.request('POST', '/experience-chats/open', { token: kid.token, body: { subjectType: 'ACTIVITY', subjectId: a.id } })).status, 200);
    // At most read-only history of their own category: no posting, no adult in the list.
    const kidView = await api.request('GET', `/experience-chats/${opened.body.id}`, { token: kid.token });
    if (kidView.status === 200) {
      assert.equal(kidView.body.canPost, false);
      assert.ok(!(kidView.body.members as { id: string }[]).some((x) => x.id === adult.id || x.id === host.id));
    }
    assert.notEqual((await api.request('POST', `/experience-chats/${opened.body.id}/messages`, { token: kid.token, body: { body: 'still here?' } })).status, 201);
    for (const viewer of [host, adult]) {
      const ids = ((await api.request('GET', `/experience-chats/${opened.body.id}`, { token: viewer.token })).body.members as { id: string }[]).map((x) => x.id);
      assert.ok(!ids.includes(kid.id), `${viewer.username} does not see the under-16`);
    }
  });
});

/* ------------------------------------ 7: change of category and chats */

describe('a change of category leaves small private chats across categories', () => {
  test('DMs and a single-category activity chat across the new line are left; same-category ones stay; friends show no card', async () => {
    const mover = await member('ccm', 14);
    const kidFriend = await member('cck', 15);
    const kidHost = await member('cch', 15);
    const adultFriend = await member('cca', 30);
    const dm = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: [mover.id, kidFriend.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: mover.id, members: { create: [{ userId: mover.id }, { userId: kidFriend.id }] } } });
    const a = await activity(kidHost);
    const chat = await prisma.conversation.create({ data: { subjectType: 'ACTIVITY', subjectId: a.id, title: a.title, members: { create: [{ userId: mover.id }, { userId: kidHost.id }] } } });
    const keep = await prisma.conversation.create({ data: { kind: 'DIRECT', title: 'Private conversation', directKey: [mover.id, adultFriend.id].sort().join(':'), requestStatus: 'ACCEPTED', requestedById: mover.id, members: { create: [{ userId: mover.id }, { userId: adultFriend.id }] } } });
    await prisma.connection.create({ data: { requesterId: mover.id, addresseeId: kidFriend.id, status: 'ACCEPTED', respondedAt: new Date() } });

    const r = await ownerSets(mover, day(30));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ageCategory, 'SIXTEEN_PLUS');
    const seat = (conversationId: string) => prisma.conversationMember.findFirstOrThrow({ where: { conversationId, userId: mover.id } });
    assert.ok((await seat(dm.id)).leftAt, 'the DM with an under-16 is left');
    assert.ok((await seat(chat.id)).leftAt, 'the under-16’s activity chat is left');
    assert.equal((await seat(keep.id)).leftAt, null, 'a DM with a 16+ member stays');
    assert.equal(await prisma.conversation.count({ where: { id: { in: [dm.id, chat.id] } } }), 2, 'nothing deleted');

    const friends = await api.request('GET', '/social/friends', { token: kidFriend.token });
    const row = (friends.body.friends as { member: { id: string; name: string }; unavailable?: boolean }[]).find((f) => f.unavailable);
    assert.ok(row, 'the friendship is still listed');
    assert.ok(!JSON.stringify(friends.body).includes(mover.id) && !JSON.stringify(friends.body).includes(mover.username), 'no card details across categories');
  });
});
