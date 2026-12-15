import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

/**
 * The local preview switch (env.previewIncludeDemos): Explore and the
 * Experiences showcase include demonstration rows, marked isDemo, only when
 * PREVIEW_INCLUDE_DEMOS=1, the app is not in production and the database is a
 * local SQLite file. Everywhere else demo rows stay out and isDemo is false.
 */

// Set before the app (and env.ts) is loaded: env is computed once at startup.
process.env.PREVIEW_INCLUDE_DEMOS = '1';
const sqlite = /^file:/i.test(process.env.DATABASE_URL ?? '');

type Helpers = typeof import('./helpers');
let h: Helpers;
let api: Awaited<ReturnType<Helpers['startApi']>>;
let envMod: typeof import('../src/env');
const stamp = Date.now().toString(36);

before(async () => {
  envMod = await import('../src/env');
  h = await import('./helpers');
  api = await h.startApi();
  const { prisma } = h;
  const tz = await prisma.country.findUniqueOrThrow({ where: { code: 'TZ' } });
  const placeCat = await prisma.category.findFirstOrThrow({ where: { kind: 'PLACE', section: 'VENUES' } });
  await prisma.community.create({ data: { slug: `wr2-demo-c-${stamp}`, name: `WR2 Demo Community ${stamp}`, kind: 'COMMUNITY', status: 'PUBLISHED', countryId: tz.id, isDemo: true } });
  await prisma.event.create({ data: { slug: `wr2-demo-e-${stamp}`, title: `WR2 Demo Event ${stamp}`, description: 'Demo', startsAt: new Date(Date.now() + 7 * 864e5), status: 'PUBLISHED', visibility: 'PUBLIC', countryId: tz.id, isDemo: true } });
  await prisma.activity.create({ data: { slug: `wr2-demo-a-${stamp}`, title: `WR2 Demo Activity ${stamp}`, description: 'Demo', organiserName: 'Demo', status: 'PUBLISHED', visibility: 'PUBLIC', scheduleType: 'ONGOING', countryId: tz.id, isDemo: true } });
  // One ordinary (non-demo) row of each, so "isDemo is false" is checked on real cards.
  await prisma.community.create({ data: { slug: `wr2-real-c-${stamp}`, name: `WR2 Real Community ${stamp}`, kind: 'COMMUNITY', status: 'PUBLISHED', countryId: tz.id } });
  await prisma.event.create({ data: { slug: `wr2-real-e-${stamp}`, title: `WR2 Real Event ${stamp}`, description: 'Real', startsAt: new Date(Date.now() + 7 * 864e5), status: 'PUBLISHED', visibility: 'PUBLIC', countryId: tz.id } });
  await prisma.activity.create({ data: { slug: `wr2-real-a-${stamp}`, title: `WR2 Real Activity ${stamp}`, description: 'Real', organiserName: 'Real', status: 'PUBLISHED', visibility: 'PUBLIC', scheduleType: 'ONGOING', countryId: tz.id } });
  await prisma.place.create({ data: { slug: `wr2-real-p-${stamp}`, name: `WR2 Real Place ${stamp}`, categoryId: placeCat.id, countryId: tz.id, status: 'PUBLISHED', coverImage: 'https://example.org/real.jpg', visitedAt: new Date() } });
  await prisma.place.create({ data: { slug: `wr2-demo-p-${stamp}`, name: `WR2 Demo Place ${stamp}`, categoryId: placeCat.id, countryId: tz.id, status: 'PUBLISHED', coverImage: 'https://example.org/demo.jpg', visitedAt: new Date(), featured: true, isDemo: true } });
});
after(async () => {
  delete process.env.PREVIEW_INCLUDE_DEMOS;
  await api.close();
});

const explore = async (tab: string) => (await api.request('GET', `/public/xp/explore?tab=${tab}&country=TZ&q=WR2`)).body.items as { title: string; isDemo: boolean }[];
const showcase = async () => (await api.request('GET', '/public/xp/showcase?country=TZ')).body as { visits: { name: string; isDemo: boolean }[]; featured: { name: string; isDemo: boolean }[] };

describe('the switch itself', () => {
  const local = 'file:/tmp/x/test.db';
  test('off by default: no flag, or any value but 1', () => {
    assert.equal(envMod.previewDemosAllowed({ flag: undefined, isProduction: false, databaseUrl: local }), false);
    assert.equal(envMod.previewDemosAllowed({ flag: '', isProduction: false, databaseUrl: local }), false);
    assert.equal(envMod.previewDemosAllowed({ flag: 'true', isProduction: false, databaseUrl: local }), false);
    assert.equal(envMod.previewDemosAllowed({ flag: '0', isProduction: false, databaseUrl: local }), false);
  });
  test('ignored in production (NODE_ENV=production)', () => {
    assert.equal(envMod.previewDemosAllowed({ flag: '1', isProduction: true, databaseUrl: local }), false);
  });
  test('ignored with a PostgreSQL (or any non-file) database URL', () => {
    assert.equal(envMod.previewDemosAllowed({ flag: '1', isProduction: false, databaseUrl: 'postgresql://u@localhost:5432/db' }), false);
    assert.equal(envMod.previewDemosAllowed({ flag: '1', isProduction: false, databaseUrl: 'postgres://u@db.example.com/db' }), false);
  });
  test('on only with flag 1, not production and a local SQLite file', () => {
    assert.equal(envMod.previewDemosAllowed({ flag: '1', isProduction: false, databaseUrl: local }), true);
  });
  test('the running app read it once at startup, and only on SQLite', () => {
    assert.equal(envMod.env.previewIncludeDemos, sqlite);
  });
  test('NODE_ENV=production in a fresh process ignores the flag', async () => {
    const { spawnSync } = await import('node:child_process');
    const out = spawnSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/env').then((m) => console.log('RESULT=' + m.env.previewIncludeDemos))"], {
      cwd: `${__dirname}/..`,
      env: { ...process.env, NODE_ENV: 'production', PREVIEW_INCLUDE_DEMOS: '1', DATABASE_URL: 'file:/tmp/wr2-never-opened.db', JWT_SECRET: 'wr2-test-only-not-a-real-secret' },
      encoding: 'utf8',
    });
    assert.match(out.stdout, /RESULT=false/, out.stderr);
  });
});

describe('Explore and the showcase', () => {
  test(sqlite ? 'switch on (local SQLite): demo rows appear, marked isDemo' : 'PostgreSQL run: the flag is ignored, demo rows stay out', async () => {
    const rows = [...(await explore('activities')), ...(await explore('events')), ...(await explore('communities'))];
    const demo = rows.filter((r) => r.title.includes(`WR2 Demo`) && r.title.includes(stamp));
    const show = await showcase();
    const demoPlaces = [...show.visits, ...show.featured].filter((p) => p.name === `WR2 Demo Place ${stamp}`);
    if (sqlite) {
      assert.equal(demo.length, 3, JSON.stringify(rows));
      assert.ok(rows.filter((r) => r.title.includes('WR2 Real')).every((r) => r.isDemo === false));
      assert.ok(demo.every((r) => r.isDemo === true));
      assert.equal(demoPlaces.length, 2);
      assert.ok(demoPlaces.every((p) => p.isDemo === true));
    } else {
      assert.equal(demo.length, 0);
      assert.equal(demoPlaces.length, 0);
    }
  });

  test('switch off: demo rows are left out and isDemo is present and false on every card', async () => {
    const was = envMod.env.previewIncludeDemos;
    envMod.env.previewIncludeDemos = false;
    try {
      for (const tab of ['activities', 'events', 'communities']) {
        const all = (await api.request('GET', `/public/xp/explore?tab=${tab}`)).body.items as { title: string; isDemo: unknown }[];
        assert.ok(all.length > 0, tab);
        assert.ok(all.every((r) => r.isDemo === false), tab);
        const mine = (await explore(tab)).filter((r) => r.title.includes(stamp));
        assert.deepEqual(mine.map((r) => r.title.replace(` ${stamp}`, '')).filter((t) => t.includes('Demo')), [], tab);
        assert.equal(mine.length, 1, tab); // the ordinary row is still there
      }
      const show = (await api.request('GET', '/public/xp/showcase')).body;
      const cards = [...show.visits, ...show.featured] as { name: string; isDemo: unknown }[];
      assert.ok(cards.every((p) => p.isDemo === false));
      assert.ok(!cards.some((p) => p.name === `WR2 Demo Place ${stamp}`));
      assert.ok(cards.some((p) => p.name === `WR2 Real Place ${stamp}`));
    } finally {
      envMod.env.previewIncludeDemos = was;
    }
  });
});
