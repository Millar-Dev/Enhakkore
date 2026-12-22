import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { DEFAULT_THEME, THEME_IDS } from '@enhakkore/shared';
import { THEMES_KEY, clearThemesCache, memberThemeKey } from '../src/services/themes';
import { ACCOUNTS, DEMO_PASSWORD, type Api, invitationLinkFor, prisma, startApi } from './helpers';

/**
 * Theme availability: which colour themes people may choose, switched in the
 * control centre, and the theme saved on each account. Everything is checked
 * through the API itself, as a person going around the screens would do it.
 */
let api: Api;
let owner: string;
let reauth: string;
let n = 0;
const run = Date.now().toString(36);

const clean = async () => {
  await prisma.platformSetting.deleteMany({ where: { key: { startsWith: 'appearance.' } } });
  clearThemesCache();
};
const admin = async (token = owner) => (await api.request('GET', '/cc/themes', { token })).body;
const flip = async (id: string, enabled: boolean, extra: { token?: string; version?: number } = {}) =>
  api.request('PUT', `/cc/themes/${id}`, { token: extra.token ?? owner, body: { enabled, version: extra.version ?? (await admin()).version } });
const visitor = async () => (await api.request('GET', '/public/themes')).body;
const mine = async (token: string) => (await api.request('GET', '/me/theme', { token })).body;
const choose = (token: string, theme: unknown) => api.request('PUT', '/me/theme', { token, body: { theme } });

async function member() {
  n += 1;
  const r = await api.request('POST', '/auth/register', {
    body: { name: 'Theme Tester', email: `theme-${run}-${n}@test.local`, password: 'TestPass-123', acceptedTerms: true, country: 'Tanzania', dateOfBirth: '1995-05-10', username: `th_${run}${n}`.slice(0, 20) },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token as string, id: r.body.user.id as string };
}

async function staff(permissions: string[]) {
  const role = await prisma.adminRole.create({ data: { name: `theme-${run}-${(n += 1)}`, permissions: JSON.stringify(permissions) } });
  const email = `theme-staff-${run}-${n}@test.local`;
  const created = await api.request('POST', '/cc/people/staff', { token: owner, headers: { 'X-Reauth': reauth }, body: { email, name: 'Theme Staff', roleId: role.id } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return api.login(email, await api.acceptInvite(invitationLinkFor(email)));
}

before(async () => {
  api = await startApi();
  owner = await api.login(ACCOUNTS.admin);
  reauth = (await api.request('POST', '/auth/reauth', { token: owner, body: { password: DEMO_PASSWORD } })).body.reauthToken;
});
beforeEach(clean);
after(async () => {
  await clean();
  await api.close();
});

describe('themes to begin with', () => {
  test('every built theme is on and Monochrome is the default', async () => {
    assert.equal(DEFAULT_THEME, 'monochrome');
    assert.deepEqual(await visitor(), { enabled: [...THEME_IDS], default: 'monochrome', version: 0 });
    const a = await admin();
    assert.deepEqual(a.themes.map((t: { id: string }) => t.id), ['monochrome', 'raspberry', 'midnight-horizon', 'champagne-night']);
    assert.ok(a.themes.every((t: { enabled: boolean; usedBy: number }) => t.enabled && t.usedBy === 0));
    assert.deepEqual(a.themes.filter((t: { isDefault: boolean }) => t.isDefault).map((t: { id: string }) => t.id), ['monochrome']);
  });

  test('a new member has not chosen, so gets the default; a choice is kept on the account', async () => {
    const m = await member();
    assert.equal((await mine(m.token)).mine, null);
    const saved = await choose(m.token, 'raspberry');
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.mine, 'raspberry');
    assert.equal((await mine(m.token)).mine, 'raspberry');
    assert.equal((await admin()).themes.find((t: { id: string }) => t.id === 'raspberry').usedBy, 1);
  });

  test('the website gets the same list with its settings', async () => {
    await flip('raspberry', false);
    assert.deepEqual((await api.request('GET', '/public/site')).body.themes, await visitor());
  });
});

describe('switching a theme off and on', () => {
  test('it disappears from the one list that the website and the app both read, and comes back', async () => {
    const off = await flip('midnight-horizon', false);
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.changed, true);
    assert.equal(off.body.lastChange.theme, 'midnight-horizon');
    const m = await member();
    for (const seen of [await visitor(), await mine(m.token)]) assert.deepEqual(seen.enabled, ['monochrome', 'raspberry', 'champagne-night']);
    assert.equal((await visitor()).version, 1);
    await flip('midnight-horizon', true);
    assert.deepEqual((await visitor()).enabled, [...THEME_IDS]);
  });

  test('only its users move to Monochrome, on their saved choice, with nothing else changed', async () => {
    const [pink, gold] = [await member(), await member()];
    await choose(pink.token, 'raspberry');
    await choose(gold.token, 'champagne-night');
    const before = await prisma.user.findUniqueOrThrow({ where: { id: pink.id } });
    const off = await flip('raspberry', false);
    assert.equal(off.body.moved, 1);
    assert.equal((await mine(pink.token)).mine, 'monochrome');
    assert.equal((await prisma.platformSetting.findUniqueOrThrow({ where: { key: memberThemeKey(pink.id) } })).value, 'monochrome');
    assert.equal((await mine(gold.token)).mine, 'champagne-night');
    assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: pink.id } }), before);
    // Switching it on again does not move people back without asking them.
    await flip('raspberry', true);
    assert.equal((await mine(pink.token)).mine, 'monochrome');
  });

  test('a theme that is off, or unknown, cannot be chosen through the API', async () => {
    const m = await member();
    await flip('raspberry', false);
    const r = await choose(m.token, 'raspberry');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'theme_unavailable');
    for (const bad of ['neon', '', 'Monochrome', '__proto__', 7, null, ['raspberry']]) assert.ok([400, 422].includes((await choose(m.token, bad)).status), String(bad));
    assert.equal((await mine(m.token)).mine, null);
  });

  test('a value left over from an unavailable or removed theme reads as Monochrome', async () => {
    const m = await member();
    for (const value of ['raspberry', 'a-theme-that-is-gone']) {
      await prisma.platformSetting.upsert({ where: { key: memberThemeKey(m.id) }, create: { key: memberThemeKey(m.id), value }, update: { value } });
      if (value === 'raspberry') {
        await prisma.platformSetting.create({ data: { key: THEMES_KEY, value: JSON.stringify({ off: ['raspberry'], version: 3 }) } });
        clearThemesCache();
      }
      assert.equal((await mine(m.token)).mine, 'monochrome');
    }
  });
});

describe('Monochrome always stays on', () => {
  test('it cannot be switched off, even when everything else is', async () => {
    for (const id of THEME_IDS.filter((t) => t !== DEFAULT_THEME)) assert.equal((await flip(id, false)).status, 200);
    const r = await flip(DEFAULT_THEME, false);
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'default_theme');
    assert.deepEqual((await visitor()).enabled, ['monochrome']);
  });

  test('not even by a damaged stored value', async () => {
    for (const value of [JSON.stringify({ off: THEME_IDS, version: 1 }), 'not json', 'null', '[]', '{"off":"all","version":-4}']) {
      await prisma.platformSetting.upsert({ where: { key: THEMES_KEY }, create: { key: THEMES_KEY, value }, update: { value } });
      clearThemesCache();
      assert.ok((await visitor()).enabled.includes('monochrome'), value);
    }
  });
});

describe('who may change it', () => {
  test('visitors, members and staff without the settings permission cannot see or change it', async () => {
    const [m, moderator, viewer] = [await member(), await staff(['reviews.view', 'reviews.edit']), await staff(['settings.view'])];
    const put = (token?: string) => api.request('PUT', '/cc/themes/raspberry', { token, body: { enabled: false, version: 0 } });
    assert.equal((await put()).status, 401);
    for (const token of [m.token, moderator, viewer]) assert.equal((await put(token)).status, 403);
    assert.equal((await api.request('GET', '/cc/themes')).status, 401);
    for (const token of [m.token, moderator]) assert.equal((await api.request('GET', '/cc/themes', { token })).status, 403);
    assert.equal((await admin(viewer)).canManage, false);
    assert.equal((await api.request('GET', '/me/theme')).status, 401);
    assert.equal((await api.request('PUT', '/me/theme', { body: { theme: 'raspberry' } })).status, 401);
    assert.deepEqual((await visitor()).enabled, [...THEME_IDS]);
  });

  test('a member cannot reach it through their profile or the general settings editor', async () => {
    const m = await member();
    await api.request('PATCH', '/me', { token: m.token, body: { theme: 'neon', 'appearance.themes': { off: [] } } });
    assert.equal(await prisma.platformSetting.count({ where: { key: { startsWith: 'appearance.' } } }), 0);
    for (const group of ['appearance.themes', 'themes', '../appearance.themes']) {
      assert.equal((await api.request('PUT', `/cc/settings/${encodeURIComponent(group)}`, { token: owner, body: { value: {}, confirm: true } })).status, 404);
    }
  });

  test('staff with the settings permission can, and it is written in the audit log', async () => {
    const editor = await staff(['settings.view', 'settings.edit']);
    assert.equal((await flip('champagne-night', false, { token: editor })).status, 200);
    const line = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'appearance_theme' }, orderBy: { createdAt: 'desc' } });
    assert.match(line.summary, /Champagne Night turned OFF/);
    assert.equal(line.actorName!.includes('Theme Staff'), true, line.actorName!);
  });
});

describe('reliability', () => {
  test('bad requests change nothing', async () => {
    assert.equal((await flip('neon', false)).status, 404);
    for (const body of [{}, { enabled: 'no', version: 0 }, { enabled: false }, { enabled: false, version: 0, default: 'raspberry' }]) {
      assert.equal((await api.request('PUT', '/cc/themes/raspberry', { token: owner, body })).status, 422, JSON.stringify(body));
    }
    assert.equal((await visitor()).version, 0);
  });

  test('two administrators at the same moment: one wins, the other is told; nothing is lost', async () => {
    const results = await Promise.all(['raspberry', 'midnight-horizon', 'champagne-night'].map((id) => flip(id, false, { version: 0 })));
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join());
    assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.body.error.code === 'stale_settings'));
    assert.equal((await visitor()).enabled.length, 3);
  });

  test('asking for what is already so changes nothing and writes no audit line', async () => {
    const lines = await prisma.auditLog.count({ where: { entityType: 'appearance_theme' } });
    const r = await flip('raspberry', true);
    assert.equal(r.status, 200);
    assert.equal(r.body.changed, false);
    assert.equal(await prisma.auditLog.count({ where: { entityType: 'appearance_theme' } }), lines);
  });

  test('switches and choices survive a restart of the API', async () => {
    const m = await member();
    await choose(m.token, 'champagne-night');
    await flip('raspberry', false);
    await api.close();
    clearThemesCache();
    api = await startApi();
    assert.deepEqual((await visitor()).enabled, ['monochrome', 'midnight-horizon', 'champagne-night']);
    assert.equal((await mine(m.token)).mine, 'champagne-night');
  });

  test('browsers must ask again each time, so nobody is shown an old list', async () => {
    const res = await fetch(`${api.base}/public/themes`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
  });

  test('deleting an account removes its saved theme', async () => {
    const m = await member();
    await choose(m.token, 'raspberry');
    assert.equal((await api.request('POST', '/me/delete-account', { token: m.token, body: { password: 'TestPass-123', confirm: 'DELETE' } })).status, 200);
    assert.equal(await prisma.platformSetting.count({ where: { key: memberThemeKey(m.id) } }), 0);
  });
});
