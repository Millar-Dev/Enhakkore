import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { type Api, prisma, startApi } from './helpers';

/**
 * The polled health check must not wake the database (Neon bills every minute
 * it is awake). /api/health checks the database once after start, then only
 * reports the API process; /api/health/db checks the database every time.
 */
describe('health checks and a sleeping database', () => {
  let api: Api;
  const client = prisma as unknown as { $queryRaw: (...args: unknown[]) => Promise<unknown> };
  const original = client.$queryRaw;
  let calls = 0;
  let failing = false;

  before(async () => {
    client.$queryRaw = (...args: unknown[]) => {
      calls += 1;
      if (failing) return Promise.reject(new Error('database asleep or unreachable'));
      return original.apply(prisma, args);
    };
    api = await startApi();
  });
  after(async () => {
    client.$queryRaw = original;
    await api.close();
  });

  test('HD-1 /health checks the database at most once, then never again', async () => {
    await api.request('GET', '/health');
    const afterFirst = calls;
    assert.ok(afterFirst <= 1, `first call made ${afterFirst} database checks`);
    for (let i = 0; i < 20; i += 1) {
      const r = await api.request('GET', '/health');
      assert.equal(r.status, 200);
      assert.equal(r.body.status, 'ok');
    }
    assert.equal(calls, afterFirst, '20 polled health checks made no database queries');
  });

  test('HD-2 /health keeps the fields monitoring relies on, without demoData', async () => {
    const r = await api.request('GET', '/health');
    assert.equal(r.status, 200);
    assert.ok(typeof r.body.version === 'string');
    assert.equal(typeof r.body.payments.live, 'boolean');
    assert.equal(typeof r.body.email.connected, 'boolean');
    assert.equal(r.body.demoData, undefined);
    assert.equal((await fetch(`${api.base}/health`)).headers.get('cache-control'), 'no-store');
  });

  test('HD-3 /health/db checks the database on every call and reports it', async () => {
    const before = calls;
    const r = await api.request('GET', '/health/db');
    assert.equal(r.status, 200);
    assert.equal(r.body.database.reachable, true);
    assert.equal(typeof r.body.database.ms, 'number');
    assert.equal(typeof r.body.demoData, 'boolean');
    assert.equal(calls, before + 1);
    assert.equal((await fetch(`${api.base}/health/db`)).headers.get('cache-control'), 'no-store');
  });

  test('HD-4 while the database is unreachable: /health stays up, /health/db says 503', async () => {
    failing = true;
    try {
      const live = await api.request('GET', '/health');
      assert.equal(live.status, 200, 'the API process is still up');
      const db = await api.request('GET', '/health/db');
      assert.equal(db.status, 503);
      assert.equal(db.body.status, 'degraded');
      assert.equal(db.body.database.reachable, false);
    } finally {
      failing = false;
    }
    const back = await api.request('GET', '/health/db');
    assert.equal(back.status, 200, 'reachable again once the database answers');
  });
});
