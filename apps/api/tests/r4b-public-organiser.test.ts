/**
 * Repair 4 Part B, Step 4 correction 1: public activity pages and organisers who deleted their account.
 *
 * A member hosts two public activities (one on its own, one in a public community) and then deletes their account
 * through the website. Every public address that lists or shows activities must then call the organiser
 * "Enhakkore organiser" and never show the stored name; searching by that name must find nothing. The activities
 * themselves (title, description, photo, dates, joining) stay as they were, the stored name is not changed, and an
 * organiser who keeps their account is shown as before.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './helpers';
import { openAccessDesk, uniq, type Desk } from './acDesk';

let d: Desk;
const T = uniq().replace(/\W/g, '').slice(-8);
const GONE_NAME = `ZqGoneHost${T}`;
const LIVE_NAME = `ZqLiveHost${T}`;
const LABEL = 'Enhakkore organiser';
const ids: Record<string, string> = {};
const slug: Record<string, string> = {};
let member: { token: string; id: string };
let viewer: { token: string; id: string };
const anon = { token: '' };

const later = new Date(Date.now() + 20 * 86_400_000);
function activity(key: string, owner: string, name: string, extra: Record<string, unknown> = {}) {
  slug[key] = `r4bpo${key}${T}`.toLowerCase();
  return prisma.activity.create({
    data: {
      slug: slug[key]!, title: `Sunrise walk ${key} ${T}`, summary: `Summary ${key}`, description: `Description ${key}`, coverImage: `/uploads/sample-${key}.jpg`,
      source: 'MEMBER', status: 'PUBLISHED', visibility: 'PUBLIC', scheduleType: 'ONGOING', startsAt: later,
      organiserUserId: owner, createdById: owner, organiserName: name, organiserPhone: '+255700111222', ...extra,
    } as never,
  });
}
const text = (body: unknown) => JSON.stringify(body);

before(async () => {
  d = await openAccessDesk();
  member = await d.api.register(`r4bpo${T}`);
  viewer = await d.api.register(`r4bpov${T}`);
  const live = await d.api.register(`r4bpol${T}`);
  await prisma.user.update({ where: { id: member.id }, data: { name: GONE_NAME } });
  const community = await prisma.community.create({ data: { slug: `r4bpoc${T}`.toLowerCase(), name: `Walkers ${T}`, summary: 's', kind: 'COMMUNITY', status: 'PUBLISHED' } });
  slug.community = community.slug;
  ids.gone = (await activity('gone', member.id, GONE_NAME)).id;
  ids.goneGroup = (await activity('group', member.id, GONE_NAME, { communityId: community.id })).id;
  ids.live = (await activity('live', live.id, LIVE_NAME)).id;

  const gone = await d.call('POST', '/me/delete-account', member, { password: 'TestPass-123', confirm: 'DELETE' });
  assert.equal(gone.status, 200, text(gone.body));
});
after(async () => {
  await d.api.close();
});

describe('Public activity pages: an organiser who deleted their account', () => {
  test('activity page: "Enhakkore organiser" (also in the organiser box), no stored name or profile; the activity itself unchanged', async () => {
    for (const who of [anon, viewer]) {
      const page = await d.call('GET', `/public/activities/${slug.gone}`, who);
      assert.equal(page.status, 200, text(page.body));
      assert.equal(page.body.activity.organiserName, LABEL);
      assert.deepEqual(page.body.host.organiser, { name: LABEL, username: null, avatarUrl: null }, 'the organiser box shows the label, no profile or picture');
      assert.ok(!text(page.body).includes(GONE_NAME), 'the stored name is not on the page');
      assert.ok(!text(page.body).includes('Deleted member'), 'no account label either');
      assert.equal(page.body.activity.title, `Sunrise walk gone ${T}`);
      assert.equal(page.body.activity.description, 'Description gone');
      assert.equal(page.body.activity.coverImage, '/uploads/sample-gone.jpg');
      assert.equal(new Date(page.body.activity.startsAt).getTime(), later.getTime());
      assert.equal(page.body.activity.status, 'PUBLISHED');
    }
  });

  test('the activity can still be joined', async () => {
    const join = await d.call('POST', `/community/activities/${slug.gone}/join`, viewer, {});
    assert.ok([200, 201].includes(join.status), text(join.body));
  });

  test('activity lists, cards and search: no stored name; searching by it finds nothing', async () => {
    const lists: Array<[string, string]> = [
      ['public list', `/public/activities?pageSize=60`],
      ['public list search by title', `/public/activities?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`],
      ['home', '/public/home'],
      ['discover', `/public/discover?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`],
      ['explore', `/public/xp/explore?tab=activities&q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`],
      ['experiences home', `/public/xp/home?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`],
      ['activity directory', `/public/xp/activities?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`],
      ['community page', `/public/communities/${slug.community}`],
    ];
    let seen = 0;
    const leaks: string[] = [];
    for (const [label, path] of lists) {
      const res = await d.call('GET', path, viewer);
      assert.equal(res.status, 200, `${label}: ${text(res.body)}`);
      if (text(res.body).includes(GONE_NAME)) leaks.push(label);
      if (text(res.body).includes(`Sunrise walk gone ${T}`) || text(res.body).includes(`Sunrise walk group ${T}`)) seen += 1;
    }
    assert.deepEqual(leaks, [], `addresses that show the deleted organiser's stored name: ${leaks.join(', ')}`);
    assert.ok(seen >= 5, `the activities themselves are still listed (${seen})`);
    const list = await d.call('GET', `/public/activities?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`, anon);
    assert.equal(list.body.items.find((a: { id: string }) => a.id === ids.gone)?.organiserName, LABEL);
    const discover = await d.call('GET', `/public/discover?q=${encodeURIComponent(`Sunrise walk gone ${T}`)}`, anon);
    const card = JSON.parse(text(discover.body)).cards ?? Object.values(discover.body).flat();
    assert.ok(text(card).includes(LABEL), 'the discover card says "Enhakkore organiser"');
    const byName = await d.call('GET', `/public/activities?q=${GONE_NAME}`, anon);
    assert.equal(byName.status, 200);
    assert.equal(byName.body.items.length, 0, 'a search by the stored name finds nothing');
  });

  test('the stored organiser name and phone are not changed', async () => {
    const rows = await prisma.activity.findMany({ where: { id: { in: [ids.gone!, ids.goneGroup!] } }, select: { organiserName: true, organiserPhone: true } });
    for (const row of rows) {
      assert.equal(row.organiserName, GONE_NAME);
      assert.equal(row.organiserPhone, '+255700111222');
    }
  });

  test('an organiser who keeps their account is shown as before (page, list and search by name)', async () => {
    const page = await d.call('GET', `/public/activities/${slug.live}`, anon);
    assert.equal(page.status, 200);
    assert.equal(page.body.activity.organiserName, LIVE_NAME);
    const byName = await d.call('GET', `/public/activities?q=${LIVE_NAME}`, anon);
    assert.deepEqual(byName.body.items.map((a: { id: string }) => a.id), [ids.live]);
    assert.equal(byName.body.items[0].organiserName, LIVE_NAME);
    const explore = await d.call('GET', `/public/xp/explore?tab=activities&q=${encodeURIComponent(`Sunrise walk live ${T}`)}`, anon);
    assert.ok(text(explore.body).includes(LIVE_NAME));
  });
});
