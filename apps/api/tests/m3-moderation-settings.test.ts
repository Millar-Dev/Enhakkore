import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { DEFAULT_ROLES, hasPermission } from '@enhakkore/shared';
import {
  CONTENT_MODERATION_KEY,
  clearContentModerationCache,
  getContentModerationSettings,
  wordFilterIsOn,
} from '../src/services/contentModerationSettings';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * M3 — the master switch ("Abusive-Word Moderation") and the category
 * switches: stored settings, protected admin endpoints, the special
 * permission, recent sign-in, reasons and the audit history. The word filter
 * is not wired into posting yet (task M5), so these tests check the settings
 * themselves and that they leave reporting, existing moderation and held
 * posts alone.
 */

let api: Api;
let owner: string;
let ownerId: string;
let ownerName: string;
let ownerReauth: string;
const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const SETTINGS = '/cc/content-moderation/settings';
const SWITCH = '/cc/content-moderation/switch';
const CATEGORIES = '/cc/content-moderation/categories';
const HISTORY = '/cc/content-moderation/history';

async function staffWith(prefix: string, permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `${prefix}-${uniq()}`, permissions: JSON.stringify(permissions) } });
  const email = `${prefix}-${uniq()}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': ownerReauth }, body: { email, name: `Staff ${prefix}`, roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const password = await api.acceptInvite(invitationLinkFor(email));
  return { id: created.body.id as string, email, password, token: await api.login(email, password) };
}

const auditCount = () => prisma.auditLog.count({ where: { entityType: 'content_moderation' } });
const settings = async () => (await api.request('GET', SETTINGS, { token: owner })).body;

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  const ownerRow = await prisma.user.findFirstOrThrow({ where: { email: ACCOUNTS.admin } });
  ownerId = ownerRow.id;
  ownerName = ownerRow.name;
  const step = await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } });
  assert.equal(step.status, 200);
  ownerReauth = step.body.reauthToken;
  await prisma.platformSetting.deleteMany({ where: { key: CONTENT_MODERATION_KEY } });
  clearContentModerationCache();
});
after(async () => {
  await api.close();
});

describe('defaults', () => {
  test('off until an administrator turns it on; all six categories on; nobody has changed it yet', async () => {
    const r = await api.request('GET', SETTINGS, { token: owner });
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, false);
    assert.equal(r.body.status, 'OFF');
    assert.deepEqual(
      r.body.categories.map((c: { key: string; enabled: boolean }) => [c.key, c.enabled]),
      [['PROFANITY', true], ['INSULTS', true], ['HATE', true], ['THREATS', true], ['SEXUAL_HARASSMENT', true], ['OTHER', true]],
    );
    assert.equal(r.body.lastSwitchChange, null);
    assert.equal(r.body.version, 0);
    assert.equal(r.body.canManage, true, 'the owner can manage it');
    assert.match(r.body.notice, /Reporting and existing moderation keep working/);
    assert.equal(await wordFilterIsOn(), false);
  });
});

describe('permissions — checked on the server', () => {
  test('the new special permission is not part of reviews.* and is not held by the Moderator role', () => {
    assert.equal(hasPermission(['reviews.*'], 'reviews.word_filter'), false);
    assert.equal(hasPermission(['*'], 'reviews.word_filter'), true);
    assert.equal(hasPermission(['reviews.word_filter'], 'reviews.word_filter'), true);
    const moderator = DEFAULT_ROLES.find((r) => r.name === 'Moderator')!;
    assert.equal(hasPermission(moderator.permissions, 'reviews.word_filter'), false);
    assert.equal(hasPermission(moderator.permissions, 'reviews.view'), true);
  });

  test('the owner can grant it from the roles screen: it is listed with the special permissions', async () => {
    const r = await api.request('GET', '/cc/people/roles', { token: owner });
    assert.equal(r.status, 200);
    assert.ok(r.body.special.some((p: { key: string }) => p.key === 'reviews.word_filter'));
  });

  test('a moderator can see the settings but cannot change the switch or the categories', async () => {
    const moderator = DEFAULT_ROLES.find((r) => r.name === 'Moderator')!;
    const mod = await staffWith('m3mod', [...moderator.permissions]);
    const seen = await api.request('GET', SETTINGS, { token: mod.token });
    assert.equal(seen.status, 200);
    assert.equal(seen.body.canManage, false);
    const flip = await api.request('PUT', SWITCH, { token: mod.token, body: { enabled: true, reason: 'trying' } });
    assert.equal(flip.status, 403);
    const cats = await api.request('PUT', CATEGORIES, { token: mod.token, body: { categories: { INSULTS: false } } });
    assert.equal(cats.status, 403);
    assert.equal((await settings()).enabled, false, 'nothing changed');
  });

  test('a role with reviews.* still cannot change it', async () => {
    const all = await staffWith('m3all', ['reviews.*']);
    assert.equal((await api.request('PUT', SWITCH, { token: all.token, body: { enabled: true, reason: 'wildcard' } })).status, 403);
  });

  test('staff without reviews.view cannot even read it; members and visitors cannot reach it', async () => {
    const finance = await staffWith('m3fin', ['finance.view']);
    assert.equal((await api.request('GET', SETTINGS, { token: finance.token })).status, 403);
    assert.equal((await api.request('GET', HISTORY, { token: finance.token })).status, 403);
    const member = await api.register('m3member');
    assert.equal((await api.request('GET', SETTINGS, { token: member.token })).status, 403);
    assert.equal((await api.request('PUT', SWITCH, { token: member.token, body: { enabled: true, reason: 'member' } })).status, 403);
    assert.equal((await api.request('GET', SETTINGS)).status, 401);
    assert.equal((await api.request('PUT', SWITCH, { body: { enabled: true, reason: 'anon' } })).status, 401);
  });

  test('a role that names reviews.word_filter can change it', async () => {
    const manager = await staffWith('m3mgr', ['reviews.view', 'reviews.word_filter']);
    const on = await api.request('PUT', SWITCH, { token: manager.token, body: { enabled: true, reason: 'Delegated manager test' } });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.enabled, true);
    assert.equal(on.body.lastSwitchChange.by.id, manager.id);
    const off = await api.request('PUT', SWITCH, { token: manager.token, body: { enabled: false, reason: 'Back off after the test' } });
    assert.equal(off.status, 200);
    assert.equal(off.body.enabled, false);
  });
});

describe('the master switch', () => {
  test('needs a reason (refused as invalid input, 422)', async () => {
    const before = await auditCount();
    for (const body of [{ enabled: true }, { enabled: true, reason: '' }, { enabled: true, reason: 'no' }, { enabled: true, reason: 'x'.repeat(501) }]) {
      const r = await api.request('PUT', SWITCH, { token: owner, body });
      assert.equal(r.status, 422, JSON.stringify(body));
    }
    assert.equal(await auditCount(), before);
    assert.equal((await settings()).enabled, false);
  });

  test('refuses unexpected fields and non-boolean values', async () => {
    assert.equal((await api.request('PUT', SWITCH, { token: owner, body: { enabled: 'yes', reason: 'testing types' } })).status, 422);
    assert.equal((await api.request('PUT', SWITCH, { token: owner, body: { enabled: true, reason: 'testing extra', extra: 1 } })).status, 422);
  });

  test('needs a recent sign-in: an older session is refused until the password is confirmed again', async () => {
    const manager = await staffWith('m3old', ['reviews.view', 'reviews.word_filter']);
    await prisma.session.updateMany({ where: { userId: manager.id }, data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
    const refused = await api.request('PUT', SWITCH, { token: manager.token, body: { enabled: true, reason: 'Old session attempt' } });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'reauth_required');
    assert.equal((await settings()).enabled, false, 'nothing changed');
    const step = await api.request('POST', '/auth/reauth', { token: manager.token, body: { password: manager.password } });
    assert.equal(step.status, 200, JSON.stringify(step.body));
    const ok = await api.request('PUT', SWITCH, { token: manager.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { enabled: true, reason: 'After confirming password' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const off = await api.request('PUT', SWITCH, { token: manager.token, headers: { 'X-Reauth': step.body.reauthToken }, body: { enabled: false, reason: 'Reset after test' } });
    assert.equal(off.status, 200);
  });

  test('turning it on: status, who, when, reason — and it takes effect immediately', async () => {
    const before = await settings();
    const auditsBefore = await auditCount();
    const r = await api.request('PUT', SWITCH, { token: owner, body: { enabled: true, reason: 'Launch day: checking community posts' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.enabled, true);
    assert.equal(r.body.status, 'ON');
    assert.equal(r.body.changed, true);
    assert.equal(r.body.version, before.version + 1);
    assert.deepEqual(r.body.lastSwitchChange.by, { id: ownerId, name: ownerName });
    assert.equal(r.body.lastSwitchChange.reason, 'Launch day: checking community posts');
    assert.ok(Math.abs(Date.parse(r.body.lastSwitchChange.at) - Date.now()) < 60_000);
    assert.equal(await wordFilterIsOn(), true, 'the posting paths see it at once');
    assert.equal(await auditCount(), auditsBefore + 1);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation' }, orderBy: { createdAt: 'desc' } });
    assert.equal(row.actorId, ownerId);
    assert.equal(row.action, 'settings');
    assert.equal(row.entityId, 'switch');
    assert.match(row.summary, /turned ON\. Reason: Launch day/);
    assert.deepEqual(JSON.parse(row.before!), { enabled: false });
    assert.deepEqual(JSON.parse(row.after!), { enabled: true, reason: 'Launch day: checking community posts' });
  });

  test('setting it to what it already is changes nothing and writes nothing', async () => {
    const before = await settings();
    const audits = await auditCount();
    const r = await api.request('PUT', SWITCH, { token: owner, body: { enabled: true, reason: 'Already on' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.changed, false);
    assert.equal(r.body.version, before.version);
    assert.equal(await auditCount(), audits);
  });

  test('a change based on an old version is refused, so two admins cannot silently overwrite each other', async () => {
    const current = await settings();
    const audits = await auditCount();
    const r = await api.request('PUT', SWITCH, { token: owner, body: { enabled: false, reason: 'Stale screen', version: current.version - 1 } });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'stale_settings');
    assert.equal((await settings()).enabled, true, 'nothing changed');
    assert.equal(await auditCount(), audits);
  });

  test('two changes sent at the same moment from the same screen: exactly one wins', async () => {
    const current = await settings();
    const [a, b] = await Promise.all([
      api.request('PUT', CATEGORIES, { token: owner, body: { categories: { THREATS: false }, version: current.version } }),
      api.request('PUT', CATEGORIES, { token: owner, body: { categories: { HATE: false }, version: current.version } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const after = await settings();
    assert.equal(after.version, current.version + 1);
    const off = after.categories.filter((c: { enabled: boolean }) => !c.enabled).map((c: { key: string }) => c.key);
    assert.equal(off.length, 1, 'only the winning change was applied');
    await api.request('PUT', CATEGORIES, { token: owner, body: { categories: { THREATS: true, HATE: true } } });
  });

  test('another server changing it is picked up within a few seconds (minimal caching)', async () => {
    assert.equal(await wordFilterIsOn(), true);
    const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: CONTENT_MODERATION_KEY } });
    const changed = { ...JSON.parse(row.value), enabled: false };
    await prisma.platformSetting.update({ where: { key: CONTENT_MODERATION_KEY }, data: { value: JSON.stringify(changed) } });
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    assert.equal(await wordFilterIsOn(), false, 'cache is at most 3 seconds old');
    await prisma.platformSetting.update({ where: { key: CONTENT_MODERATION_KEY }, data: { value: row.value } });
    clearContentModerationCache();
    assert.equal(await wordFilterIsOn(), true);
  });

  test('a damaged stored value falls back to safe defaults instead of crashing', async () => {
    const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: CONTENT_MODERATION_KEY } });
    await prisma.platformSetting.update({ where: { key: CONTENT_MODERATION_KEY }, data: { value: '{not json' } });
    clearContentModerationCache();
    const s = await getContentModerationSettings();
    assert.equal(s.enabled, false);
    assert.ok(Object.values(s.categories).every(Boolean));
    assert.equal((await api.request('GET', SETTINGS, { token: owner })).status, 200);
    await prisma.platformSetting.update({ where: { key: CONTENT_MODERATION_KEY }, data: { value: row.value } });
    clearContentModerationCache();
  });
});

describe('categories', () => {
  test('each category switches on and off on its own, with an optional reason, audited', async () => {
    const audits = await auditCount();
    const r = await api.request('PUT', CATEGORIES, { token: owner, body: { categories: { INSULTS: false }, reason: 'Too many false alarms for now' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const insults = r.body.categories.find((c: { key: string }) => c.key === 'INSULTS');
    assert.equal(insults.enabled, false);
    assert.ok(r.body.categories.filter((c: { key: string }) => c.key !== 'INSULTS').every((c: { enabled: boolean }) => c.enabled));
    assert.equal(r.body.lastCategoryChange.by.id, ownerId);
    assert.equal(r.body.enabled, true, 'the master switch is untouched');
    assert.equal((await getContentModerationSettings()).categories.INSULTS, false);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'content_moderation', entityId: 'categories' }, orderBy: { createdAt: 'desc' } });
    assert.match(row.summary, /Insults and personal attacks OFF\. Reason: Too many false alarms/);
    assert.deepEqual(JSON.parse(row.before!), { INSULTS: true });
    assert.equal(await auditCount(), audits + 1);
    const back = await api.request('PUT', CATEGORIES, { token: owner, body: { categories: { INSULTS: true } } });
    assert.equal(back.status, 200);
  });

  test('refuses unknown categories, empty changes and non-boolean values', async () => {
    const audits = await auditCount();
    for (const body of [{ categories: { SPAM: false } }, { categories: {} }, { categories: { INSULTS: 'off' } }, {}, { categories: { INSULTS: false }, reason: 'no' }]) {
      const r = await api.request('PUT', CATEGORIES, { token: owner, body });
      assert.equal(r.status, 422, JSON.stringify(body));
    }
    assert.equal(await auditCount(), audits);
  });
});

describe('history', () => {
  test('lists every change, newest first, with staff names and no email addresses', async () => {
    const r = await api.request('GET', `${HISTORY}?limit=100`, { token: owner });
    assert.equal(r.status, 200);
    assert.ok(r.body.items.length >= 5);
    const times = r.body.items.map((i: { at: string }) => Date.parse(i.at));
    for (let i = 1; i < times.length; i++) assert.ok(times[i - 1] >= times[i]);
    const launch = r.body.items.find((i: { summary: string }) => /Launch day/.test(i.summary));
    assert.deepEqual(launch.by, { id: ownerId, name: ownerName });
    assert.deepEqual(launch.before, { enabled: false });
    assert.doesNotMatch(JSON.stringify(r.body), /@/, 'no email address in the history');
  });

  test('pages through older entries', async () => {
    const first = await api.request('GET', `${HISTORY}?limit=2`, { token: owner });
    assert.equal(first.body.items.length, 2);
    assert.ok(first.body.nextBefore);
    const next = await api.request('GET', `${HISTORY}?limit=2&before=${encodeURIComponent(first.body.nextBefore)}`, { token: owner });
    assert.equal(next.status, 200);
    assert.ok(next.body.items.every((i: { id: string }) => !first.body.items.some((f: { id: string }) => f.id === i.id)));
  });

  test('moderators can read the history', async () => {
    const mod = await staffWith('m3hist', ['reviews.view']);
    assert.equal((await api.request('GET', HISTORY, { token: mod.token })).status, 200);
  });
});

describe('agreed behaviour when the switch is OFF', () => {
  test('held posts stay exactly as they are: turning it off never publishes or changes them', async () => {
    assert.equal((await settings()).enabled, true);
    const holds = await Promise.all(
      [1, 2, 3].map((i) =>
        prisma.moderationHold.create({ data: { surface: 'ANNOUNCEMENT', contextId: `m3-${uniq()}`, authorId: `m3-author-${i}`, payload: JSON.stringify({ title: `Held ${i}`, body: 'x' }), matches: '[]' } }),
      ),
    );
    const before = await prisma.moderationHold.findMany({ where: { id: { in: holds.map((h) => h.id) } }, orderBy: { id: 'asc' } });
    const r = await api.request('PUT', SWITCH, { token: owner, body: { enabled: false, reason: 'Testing that held posts stay held' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.enabled, false);
    assert.ok(r.body.pendingHolds >= 3, 'the dashboard still counts them as waiting');
    const after = await prisma.moderationHold.findMany({ where: { id: { in: holds.map((h) => h.id) } }, orderBy: { id: 'asc' } });
    assert.deepEqual(after, before, 'every held post is byte-for-byte unchanged and still PENDING');
    assert.ok(after.every((h) => h.status === 'PENDING' && h.publishedId === null));
    await prisma.moderationHold.deleteMany({ where: { id: { in: holds.map((h) => h.id) } } });
  });

  test('members can still report, and moderators still see and act on reports', async () => {
    assert.equal(await wordFilterIsOn(), false);
    const member = await api.register('m3reporter');
    const target = await api.register('m3target');
    const filed = await api.request('POST', '/community/reports', { token: member.token, body: { targetType: 'USER', targetId: target.id, reason: 'Abusive language', details: 'M3 test report with the filter off' } });
    assert.equal(filed.status, 201, JSON.stringify(filed.body));
    const moderator = DEFAULT_ROLES.find((r) => r.name === 'Moderator')!;
    const mod = await staffWith('m3rep', [...moderator.permissions]);
    const list = await api.request('GET', '/cc/reports', { token: mod.token });
    assert.equal(list.status, 200);
    const report = (Array.isArray(list.body) ? list.body : list.body.items ?? list.body.reports ?? []).find((x: { targetId: string }) => x.targetId === target.id);
    assert.ok(report, 'the report reaches the existing moderation list');
    const handled = await api.request('POST', `/cc/reports/${report.id}`, { token: mod.token, body: { status: 'REVIEWING' } });
    assert.ok([200, 204].includes(handled.status), JSON.stringify(handled.body));
  });
});
