/**
 * Final verification, Repair 3 follow-up (A2): a staff alert with a dedupe key is written
 * one recipient at a time. When one write failed for a reason other than "already sent"
 * (a busy SQLite file, a dropped PostgreSQL connection, a full connection pool), the loop
 * stopped and everyone after that person got nothing. Now each recipient is tried on
 * their own, failures are tried once more (safe: the dedupe key allows one copy each),
 * and nobody is sent two.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => api.close());

describe('one failed write does not stop a deduplicated alert reaching everyone', () => {
  test('the first write fails once: all three are told, exactly once each', async () => {
    const people = await Promise.all([api.register('fvn-a'), api.register('fvn-b'), api.register('fvn-c')]);
    const key = `fv-notify-${Date.now()}`;
    const original = prisma.notification.create;
    let calls = 0;
    (prisma.notification as any).create = (args: unknown) => {
      calls += 1;
      if (calls === 1) return Promise.reject(Object.assign(new Error('database is busy (simulated)'), { code: 'P1008' }));
      return (original as any).call(prisma.notification, args);
    };
    try {
      const { notifyMany } = await import('../src/services/notifications');
      await notifyMany(people.map((p) => p.id), { type: 'SYSTEM_ALERT', title: 'FV alert', body: 'FV body', dedupeKey: key });
    } finally {
      (prisma.notification as any).create = original;
    }
    for (const person of people) {
      assert.equal(await prisma.notification.count({ where: { userId: person.id, dedupeKey: key } }), 1, `told ${person.email}`);
    }
  });
});
