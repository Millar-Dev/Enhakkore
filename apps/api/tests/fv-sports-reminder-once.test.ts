/**
 * Final verification, A-3: a sports "Remind me" notice was sent, then the reminder was
 * marked sent. If marking it failed (or two servers ran the job at once) the next run
 * sent the same reminder again. The notice now carries a dedupe key, so it arrives once.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { prisma, startApi, type Api } from './helpers';
import { sendDueReminders } from '../src/services/matchReminders';

let api: Api;
before(async () => { api = await startApi(); });
after(async () => api.close());

describe('a sports match reminder arrives once', () => {
  test('marking it sent fails the first time: the second run does not send it again', async () => {
    const fan = await api.register('fvremind');
    const kickoff = new Date(Date.now() + 10 * 60_000);
    const link = `/fv-reminder/${Date.now()}`;
    const reminder = await prisma.matchReminder.create({ data: { userId: fan.id, source: 'LOCAL', matchId: `fv-${Date.now()}`, title: 'FV United v FV City', kickoffAt: kickoff, link } });
    const original = prisma.matchReminder.update;
    let failed = false;
    (prisma.matchReminder as any).update = (args: any) => {
      if (!failed && args?.where?.id === reminder.id) { failed = true; return Promise.reject(new Error('connection dropped (simulated)')); }
      return (original as any).call(prisma.matchReminder, args);
    };
    try {
      await assert.rejects(sendDueReminders());
    } finally {
      (prisma.matchReminder as any).update = original;
    }
    await sendDueReminders();
    assert.equal(await prisma.notification.count({ where: { userId: fan.id, link } }), 1);
    assert.ok((await prisma.matchReminder.findUniqueOrThrow({ where: { id: reminder.id } })).sentAt, 'marked sent on the second run');
  });
});
