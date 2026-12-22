import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';
import { OWNER_ALIAS, setOwnerVisible } from '../src/services/ownerPresence';
import { assetIdFor } from '../src/services/storage';

/**
 * The last three privacy points before the redesign goes on, checked by direct API requests:
 *  1. the account id in a photo's address does not lead to the name of a member hidden from the viewer;
 *  2. a recap does not name a private activity to people outside that activity;
 *  3. an invisible website owner's account name is not the organiser's name on what they publish.
 */

let api: Api;
const stamp = Date.now().toString(36).slice(-5);
let n = 0;
const madeActivities: string[] = [];
const madeEvents: string[] = [];

interface Person { token: string; id: string; username: string; name: string }
async function member(prefix: string, dob = '1994-04-04'): Promise<Person> {
  n += 1;
  const username = `${prefix.slice(0, 9)}_${stamp}${n}`;
  const name = `${prefix[0]!.toUpperCase()}${prefix.slice(1)}${stamp} Surname${prefix}${stamp}`;
  const r = await api.request('POST', '/auth/register', { body: { name, email: `${username}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: dob, username } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await prisma.user.update({ where: { id: r.body.user.id }, data: { profileVisibility: 'PUBLIC' } });
  return { token: r.body.token, id: r.body.user.id, username, name };
}
async function staff(prefix: string, permissions: string[]): Promise<Person> {
  const p = await member(prefix);
  const role = await prisma.adminRole.create({ data: { name: `p4-${stamp}-${n}`, permissions: JSON.stringify(permissions) } });
  await prisma.user.update({ where: { id: p.id }, data: { role: 'STAFF', adminRoleId: role.id } });
  return p;
}
const get = (path: string, token?: string | null) => api.request('GET', path, { token });
const post = (path: string, token: string, body: unknown) => api.request('POST', path, { token, body });
function absent(body: unknown, words: string[], why: string) {
  const raw = JSON.stringify(body) ?? '';
  for (const w of words) assert.ok(!raw.includes(w), `${why}: found "${w}"`);
}
const namesOf = (p: Person) => [p.username, ...p.name.split(' ')];
const yearsAgo = (y: number) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 10); };
const day = 86_400_000;

let owner: Person;
before(async () => {
  api = await startApi();
  owner = await member('siteowner');
  await prisma.user.update({ where: { id: owner.id }, data: { role: 'ADMIN', isDemo: false } });
  await setOwnerVisible(false);
});
after(async () => {
  await setOwnerVisible(false);
  await prisma.activity.deleteMany({ where: { id: { in: madeActivities } } });
  await prisma.event.deleteMany({ where: { id: { in: madeEvents } } });
  await prisma.communityMember.deleteMany({ where: { userId: owner.id } });
  await prisma.user.update({ where: { id: owner.id }, data: { role: 'TRAVELER' } });
  await api.close();
});

/* ------------------------------------------------- 1: the id in a photo's address */

describe('the account id in an uploaded photo’s address', () => {
  let viewer: Person; let teen: Person; let blocked: Person; let plain: Person; let helper: Person; let squad: string;
  const idInPhoto = (p: Person) => assetIdFor('CHAT_MEDIA', p.id).split('/')[2]!;

  before(async () => {
    viewer = await member('looker'); teen = await member('teen', yearsAgo(14)); blocked = await member('shutout'); plain = await member('plain');
    helper = await staff('helper', ['members.view']);
    await prisma.block.create({ data: { blockerId: blocked.id, blockedId: viewer.id } });
    squad = (await post('/gaming/groups', viewer.token, { kind: 'SQUAD', name: `P4 squad ${stamp}` })).body.slug;
    assert.ok(squad);
  });

  const lookups = (id: string): [string, string, unknown?][] => [
    ['GET', `/community/members/${id}`], ['GET', `/community/members?q=${id}`], ['GET', `/community/usernames?q=${id}`], ['GET', `/public/u/${id}`],
    ['GET', `/social/relationship/${id}`], ['GET', `/social/players?q=${id}`], ['GET', `/public/search?q=${id}`], ['GET', `/recaps?user=${id}`],
    ['POST', '/social/friends', { userId: id }], ['GET', '/social/friends'], ['POST', `/social/follows/${id}`, {}], ['GET', '/social/follows'],
    ['POST', '/community/connections', { userId: id }], ['GET', '/community/connections'], ['POST', '/messages/start', { userId: id }],
    ['POST', `/gaming/groups/${squad}/invite`, { userId: id }], ['GET', `/public/gaming/groups/${squad}`],
    ['POST', '/community/blocks', { userId: id }], ['GET', '/community/blocks'],
  ];

  test('does not lead to the name of someone of the other age category, or of the invisible owner', async () => {
    for (const hidden of [teen, owner]) {
      const id = idInPhoto(hidden);
      assert.equal(id, hidden.id, 'the address holds the account id');
      for (const [method, path, body] of lookups(id)) {
        const r = await api.request(method as 'GET', path, { token: viewer.token, ...(body ? { body } : {}) });
        absent(r.body, namesOf(hidden), `${method} ${path.replace(id, '<id>')}`);
      }
      await api.request('DELETE', `/community/blocks/${id}`, { token: viewer.token });
    }
  });

  test('someone who blocked the viewer cannot be opened or contacted with it', async () => {
    const id = idInPhoto(blocked);
    for (const [path, body] of [['/social/friends', { userId: id }], ['/messages/start', { userId: id }], [`/gaming/groups/${squad}/invite`, { userId: id }]] as const) {
      const r = await post(path, viewer.token, body);
      assert.ok(r.status >= 400, `${path} ${r.status}`);
      absent(r.body, namesOf(blocked), path);
    }
  });

  test('the blocked list names people the viewer may see, and everyone to the team; unblocking works for all', async () => {
    for (const p of [teen, plain]) assert.equal((await post('/community/blocks', viewer.token, { userId: p.id })).status, 201);
    const list = (await get('/community/blocks', viewer.token)).body as { userId: string; name: string }[];
    assert.equal(list.find((r) => r.userId === plain.id)?.name, plain.name);
    assert.equal(list.find((r) => r.userId === teen.id)?.name, 'Member');
    await post('/community/blocks', helper.token, { userId: teen.id });
    assert.equal((await get('/community/blocks', helper.token)).body[0].name, teen.name);
    await api.request('DELETE', `/community/blocks/${teen.id}`, { token: viewer.token });
    assert.deepEqual(((await get('/community/blocks', viewer.token)).body as { userId: string }[]).map((r) => r.userId), [plain.id]);
  });
});

/* ------------------------------------------------- 2: recaps of a private activity */

describe('a recap of a private activity', () => {
  const secret = `Secretgathering${stamp}`; const open = `Openrun${stamp}`;
  let host: Person; let cohost: Person; let going: Person; let session: Person; let waiting: Person; let outsider: Person; let author: Person; let creator: Person; let team: Person;
  let community: { id: string; slug: string }; let priv: { id: string; slug: string }; let pub: { id: string; slug: string }; let hiddenRecap: string; let openRecap: string;

  before(async () => {
    host = await member('host'); cohost = await member('cohost'); going = await member('going'); session = await member('session'); waiting = await member('waiting');
    outsider = await member('outsider'); author = await member('author'); creator = await member('creator'); team = await staff('modteam', ['activities.edit']);
    community = await prisma.community.create({ data: { slug: `p4-club-${stamp}`, name: `P4 club ${stamp}`, description: 'A club for this test.', status: 'PUBLISHED', official: true }, select: { id: true, slug: true } });
    const country = await prisma.country.findFirstOrThrow({ where: { code: 'TZ' } });
    const make = async (title: string, visibility: string) => {
      const a = await prisma.activity.create({
        data: { slug: title.toLowerCase(), title, description: 'x', countryId: country.id, organiserName: 'Test club', organiserUserId: host.id, createdById: creator.id, coHostIds: JSON.stringify([cohost.id]), communityId: community.id, visibility, status: 'COMPLETED', source: 'ADMIN', startsAt: new Date(Date.now() - 2 * day), publishedAt: new Date() },
        select: { id: true, slug: true },
      });
      madeActivities.push(a.id);
      return a;
    };
    priv = await make(secret, 'PRIVATE'); pub = await make(open, 'PUBLIC');
    for (const [p, status] of [[author, 'APPROVED'], [going, 'APPROVED'], [waiting, 'REQUESTED']] as const) await prisma.activityParticipant.create({ data: { activityId: priv.id, userId: p.id, status } });
    const s = await prisma.activitySession.create({ data: { activityId: priv.id, startsAt: new Date(Date.now() - 2 * day) } });
    await prisma.sessionRegistration.create({ data: { sessionId: s.id, userId: session.id, status: 'REGISTERED' } });
    const recap = (activityId: string) => prisma.activityRecap.create({ data: { activityId, userId: author.id, caption: 'What a day', media: '[]', status: 'PUBLISHED', shareToCommunity: true } });
    hiddenRecap = (await recap(priv.id)).id; openRecap = (await recap(pub.id)).id;
  });
  after(async () => { await prisma.community.delete({ where: { id: community.id } }); });

  const lists = () => ['/recaps?limit=30', `/recaps?community=${community.slug}&limit=30`, `/recaps?user=${author.username}&limit=30`];
  const has = (r: { body: unknown }, id: string) => JSON.stringify(r.body).includes(id);

  test('is not listed for, or opened by, people outside the activity', async () => {
    for (const [who, token] of [['signed out', null], ['another member', outsider.token], ['someone still waiting for a place', waiting.token]] as const) {
      for (const path of lists()) {
        const r = await get(path, token);
        assert.equal(r.status, 200, `${who} ${path}`);
        absent(r.body, [secret, priv.slug, hiddenRecap], `${who} ${path}`);
        assert.ok(has(r, openRecap), `${who} ${path} still lists the public activity's recap`);
      }
      const one = await get(`/recaps/${hiddenRecap}`, token);
      assert.equal(one.status, 404, who);
      assert.deepEqual(one.body, (await get('/recaps/does-not-exist', token)).body, 'the same answer as a recap that does not exist');
      assert.equal((await get(`/recaps/${openRecap}`, token)).status, 200, who);
    }
  });

  test('is there, with its title, for the people in it, its author and moderators', async () => {
    for (const [who, p] of Object.entries({ host, cohost, creator, going, session, author, team })) {
      for (const path of lists()) {
        const r = await get(path, p.token);
        assert.ok(has(r, hiddenRecap) && has(r, secret), `${who} ${path}`);
      }
      const one = await get(`/recaps/${hiddenRecap}`, p.token);
      assert.equal(one.status, 200, who); assert.equal(one.body.activity.title, secret, who);
    }
  });

  test('private links work as before: the activity’s page and its own recap list open by its address', async () => {
    for (const token of [null, outsider.token]) {
      assert.equal((await get(`/public/activities/${priv.slug}`, token)).status, 200);
      assert.ok(has(await get(`/recaps?activity=${priv.slug}`, token), hiddenRecap));
    }
  });

  test('someone with the activity’s link opens its recap, comments and reactions; the link is the only key', async () => {
    const via = [`?activity=${priv.slug}`, `?activity=${priv.id}`];
    await prisma.recapComment.create({ data: { recapId: hiddenRecap, userId: going.id, body: `Insidewords${stamp}` } });
    for (const token of [null, outsider.token]) for (const q of via) {
      const one = await get(`/recaps/${hiddenRecap}${q}`, token);
      assert.equal(one.status, 200); assert.equal(one.body.activity.title, secret);
      assert.equal(one.body.href, `/recaps/${hiddenRecap}?activity=${priv.slug}`, 'the address to share works like the activity’s own link');
      assert.ok(JSON.stringify((await get(`/recaps/${hiddenRecap}/comments${q}`, token)).body).includes(`Insidewords${stamp}`));
    }
    const said = await post(`/recaps/${hiddenRecap}/comments${via[0]}`, outsider.token, { body: 'Looks great' });
    assert.equal(said.status, 201);
    assert.equal((await post(`/recaps/${hiddenRecap}/reactions${via[0]}`, outsider.token, { emoji: '🔥' })).body.mine[0], '🔥');

    // Without the link, with a wrong one, or with another activity's: nothing, and nothing is written.
    const count = await prisma.recapComment.count({ where: { recapId: hiddenRecap } });
    for (const [who, token] of [['signed out', null], ['outsider', outsider.token], ['waiting', waiting.token]] as const) {
      for (const q of ['', '?activity=', `?activity=${pub.slug}`, `?activity=${pub.id}`, '?activity=wrong', `?activity=${priv.slug}x`, `?activity[]=${priv.slug}`, `?activity=${priv.slug}&activity=${pub.slug}`]) {
        const gone = (await get(`/recaps/does-not-exist${q}`, token)).body;
        for (const path of [`/recaps/${hiddenRecap}${q}`, `/recaps/${hiddenRecap}/comments${q}`]) {
          const r = await get(path, token);
          assert.equal(r.status, 404, `${who} ${path}`); assert.deepEqual(r.body, gone, `${who} ${path}`);
        }
        if (!token) continue;
        assert.equal((await post(`/recaps/${hiddenRecap}/comments${q}`, token, { body: 'Hello' })).status, 404, `${who} comment ${q}`);
        assert.equal((await post(`/recaps/${hiddenRecap}/reactions${q}`, token, { emoji: '👏' })).status, 404, `${who} react ${q}`);
      }
    }
    assert.equal(await prisma.recapComment.count({ where: { recapId: hiddenRecap } }), count);
    // The link opens the recap; it does not put it on any list.
    for (const path of lists()) absent((await get(path, outsider.token)).body, [secret, priv.slug, hiddenRecap], path);
  });

  test('the link does not get round the author’s own privacy or age rules', async () => {
    const teen = await member('younger', yearsAgo(14));
    const theirs = await prisma.activityRecap.create({ data: { activityId: priv.id, userId: teen.id, caption: 'x', media: '[]', status: 'PUBLISHED', shareToCommunity: true } });
    for (const token of [null, outsider.token]) {
      const r = await get(`/recaps/${theirs.id}?activity=${priv.slug}`, token);
      assert.equal(r.status, 404); absent(r.body, namesOf(teen), 'a younger author');
    }
  });

  test('recaps of public activities, and people in the private one, need no link', async () => {
    for (const token of [null, outsider.token]) {
      const one = await get(`/recaps/${openRecap}`, token);
      assert.equal(one.status, 200); assert.equal(one.body.href, `/recaps/${openRecap}`);
      assert.equal((await get(`/recaps/${openRecap}/comments`, token)).status, 200);
    }
    for (const p of [host, cohost, creator, going, session, author, team]) {
      assert.equal((await get(`/recaps/${hiddenRecap}/comments`, p.token)).status, 200);
      assert.equal((await post(`/recaps/${hiddenRecap}/reactions`, p.token, { emoji: '👏' })).status, 200);
    }
  });

  test('an outsider cannot join another list to the activity’s own to get round the rule', async () => {
    const r = await get(`/recaps?activity=${pub.slug}&community=${community.slug}`, outsider.token);
    absent(r.body, [secret, priv.slug, hiddenRecap], 'two filters');
  });
});

/* ------------------------------------------------- 3: the invisible owner as organiser */

describe('what the website owner publishes', () => {
  let normal: Person; let categoryId: string; let place: { countryId: string; id: string };
  const builder = (title: string, destination: 'ACTIVITY' | 'EVENT', displayName?: string) => ({
    optionKey: destination === 'EVENT' ? 'conference' : 'running', destination, title, description: 'A friendly meeting for everyone who wants to take part this week.', details: {},
    schedule: { type: 'ONE_TIME', startsAt: new Date(Date.now() + 5 * day).toISOString() }, location: { mode: 'IN_PERSON', countryId: place.countryId, cityId: place.id, meetingPoint: 'Main gate of the park', venue: 'Town hall' },
    participation: { price: 0, capacity: 20 }, host: { organiserPhone: '+255700000000', ...(displayName ? { displayName } : {}) }, acceptedRules: true,
  });
  async function publish(p: Person, destination: 'ACTIVITY' | 'EVENT', displayName?: string) {
    n += 1;
    const r = await post('/host/builder/publish', p.token, builder(`P4 listing ${stamp} ${n}`, destination, displayName));
    assert.ok(r.status < 300, JSON.stringify(r.body));
    if (destination === 'ACTIVITY') {
      const a = await prisma.activity.findFirstOrThrow({ where: { title: `P4 listing ${stamp} ${n}` } });
      madeActivities.push(a.id); await prisma.activity.update({ where: { id: a.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
      return { id: a.id, slug: a.slug, title: a.title, stored: a.organiserName };
    }
    const e = await prisma.event.findFirstOrThrow({ where: { title: `P4 listing ${stamp} ${n}` } });
    madeEvents.push(e.id); await prisma.event.update({ where: { id: e.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    return { id: e.id, slug: e.slug, title: e.title, stored: e.hostName };
  }

  before(async () => {
    normal = await member('normal');
    categoryId = (await prisma.category.findFirstOrThrow({ where: { kind: 'ACTIVITY' } })).id;
    place = await prisma.city.findFirstOrThrow({ where: { country: { code: 'TZ' } }, select: { id: true, countryId: true } });
  });

  test('without a name of its own, a new listing is by “Enhakkore”, on every way to publish', async () => {
    const activity = await publish(owner, 'ACTIVITY'); const event = await publish(owner, 'EVENT');
    assert.equal(activity.stored, OWNER_ALIAS.name); assert.equal(event.stored, OWNER_ALIAS.name);
    const body = (title: string) => ({ title, description: 'A friendly meeting for everyone who wants to take part this week.', categoryId, mode: 'IN_PERSON', countryId: place.countryId, cityId: place.id, meetingPoint: 'Main gate', startsAt: new Date(Date.now() + 5 * day).toISOString(), capacity: 10, organiserPhone: '+255700000000', acceptedRules: true, scheduleType: 'ONE_TIME', durationMinutes: 60, level: 'ALL', publish: true });
    for (const path of ['/host/activities', '/community/activities/submit']) {
      const title = `P4 way ${stamp} ${path.length}`;
      const r = await post(path, owner.token, body(title));
      assert.ok(r.status < 300, `${path} ${JSON.stringify(r.body)}`);
      const a = await prisma.activity.findFirstOrThrow({ where: { title } }); madeActivities.push(a.id);
      assert.equal(a.organiserName, OWNER_ALIAS.name, path);
    }
  });

  test('a name the owner gave is kept, and other members’ listings carry their own name', async () => {
    const named = await publish(owner, 'ACTIVITY', `Sunrise club ${stamp}`);
    assert.equal((await get(`/public/activities/${named.slug}`)).body.activity.organiserName, `Sunrise club ${stamp}`);
    assert.ok(JSON.stringify((await get(`/public/activities?q=${encodeURIComponent(`Sunrise club ${stamp}`)}`)).body).includes(named.slug), 'found by that name');
    const theirs = await publish(normal, 'ACTIVITY'); const event = await publish(normal, 'EVENT');
    assert.equal((await get(`/public/activities/${theirs.slug}`)).body.activity.organiserName, normal.name);
    assert.equal((await get(`/public/events/${event.slug}`)).body.hostName, normal.name);
    assert.ok(JSON.stringify((await get(`/public/activities?q=${encodeURIComponent(normal.name)}`)).body).includes(theirs.slug), 'found by their name');
  });

  test('a listing already stored with the owner’s account name shows “Enhakkore” everywhere, and search does not answer to the name', async () => {
    const activity = await publish(owner, 'ACTIVITY'); const event = await publish(owner, 'EVENT');
    await prisma.activity.update({ where: { id: activity.id }, data: { organiserName: owner.name } });
    await prisma.event.update({ where: { id: event.id }, data: { hostName: owner.name } });
    const country = (await prisma.country.findUniqueOrThrow({ where: { id: place.countryId } })).code;
    const section = (await prisma.activity.findUniqueOrThrow({ where: { id: activity.id }, select: { category: { select: { experienceSection: true } } } })).category?.experienceSection;
    const pages = [
      `/public/activities/${activity.slug}`, `/public/events/${event.slug}`, `/public/activities?q=${encodeURIComponent(activity.title)}`, `/public/events?q=${encodeURIComponent(event.title)}`,
      `/public/xp/explore?tab=activities&country=${country}&q=${encodeURIComponent(activity.title)}`, `/public/xp/explore?tab=events&country=${country}&q=${encodeURIComponent(event.title)}`,
      `/public/discover?q=${encodeURIComponent(activity.title)}`, `/public/discover?q=${encodeURIComponent(event.title)}`, '/public/home', '/public/xp/home',
      `/public/xp/activities?section=${section}&q=${encodeURIComponent(activity.title)}`,
    ];
    for (const token of [null, normal.token]) for (const path of pages) {
      const r = await get(path, token);
      assert.equal(r.status, 200, path);
      absent(r.body, namesOf(owner), path);
      if (path.includes('?')) assert.ok(JSON.stringify(r.body).includes(path.includes(encodeURIComponent(event.title)) ? event.slug : activity.slug), `${path} lists it`);
    }
    assert.equal((await get(`/public/activities/${activity.slug}`)).body.activity.organiserName, OWNER_ALIAS.name);
    assert.equal((await get(`/public/events/${event.slug}`)).body.hostName, OWNER_ALIAS.name);
    const search = await get(`/public/activities?q=${encodeURIComponent(owner.name)}`, normal.token);
    absent(search.body, [activity.slug], 'search by the account name');
    assert.equal(search.body.total ?? search.body.items?.length ?? 0, 0);
    // Nothing stored was changed; a visible owner is named as anyone else is.
    assert.equal((await prisma.activity.findUniqueOrThrow({ where: { id: activity.id } })).organiserName, owner.name);
    await setOwnerVisible(true);
    try {
      assert.equal((await get(`/public/activities/${activity.slug}`)).body.activity.organiserName, owner.name);
      assert.equal((await publish(owner, 'ACTIVITY')).stored, owner.name);
    } finally { await setOwnerVisible(false); }
  });

  test('a search by organiser still finds listings without a member account', async () => {
    const a = await prisma.activity.create({ data: { slug: `p4-team-${stamp}`, title: `P4 team ${stamp}`, description: 'x', countryId: place.countryId, organiserName: `Teamclub${stamp}`, visibility: 'PUBLIC', status: 'PUBLISHED', source: 'ADMIN', startsAt: new Date(Date.now() + day), publishedAt: new Date() } });
    madeActivities.push(a.id);
    assert.ok(JSON.stringify((await get(`/public/activities?q=Teamclub${stamp}`)).body).includes(a.slug));
  });
});
