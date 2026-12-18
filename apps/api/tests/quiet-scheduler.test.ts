import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { createQuietScheduler, type ScheduledJob } from '../src/services/quietScheduler';
import { nextMatchReminderDue } from '../src/services/matchReminders';
import { nextNearbyExpiry } from '../src/services/nearby';
import { nextJobDue } from '../src/services/jobs';
import { nextSlipDue } from '../src/services/predictions';
import { prisma } from './helpers';

/**
 * The scheduler keeps every job on its interval while people use Enhakkore,
 * and lets the database sleep when nobody does: only work that falls due wakes
 * it. These tests run with windows of milliseconds instead of minutes.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function counter(name: string, everyMs: number, nextDue?: () => Promise<Date | null>) {
  const job = { name, everyMs, runs: 0, run: async () => { job.runs += 1; }, nextDue } as ScheduledJob & { runs: number };
  return job;
}

describe('quiet scheduler', () => {
  const made: Array<ReturnType<typeof createQuietScheduler>> = [];
  const make = (o: Parameters<typeof createQuietScheduler>[0]) => { const s = createQuietScheduler(o); made.push(s); return s; };
  after(() => { for (const s of made) s.stop(); });

  test('QS-1 while active, every job runs on its own interval', async () => {
    const s = make({ quietAfterMs: 10_000, checkEveryMs: 20 });
    const timed = counter('timed', 30, async () => null);
    const background = counter('background', 30);
    s.register(timed); s.register(background);
    await sleep(170);
    assert.equal(s.mode(), 'active');
    assert.ok(timed.runs >= 3, `timed ran ${timed.runs}`);
    assert.ok(background.runs >= 3, `background ran ${background.runs}`);
  });

  test('QS-2 after a quiet spell, nothing runs when nothing is due', async () => {
    const s = make({ quietAfterMs: 60, checkEveryMs: 10 });
    const timed = counter('timed', 20, async () => null);
    const background = counter('background', 20);
    s.register(timed); s.register(background);
    await sleep(120);
    assert.equal(s.mode(), 'quiet');
    const t = timed.runs, b = background.runs;
    await sleep(200);
    assert.equal(timed.runs, t, 'timed job kept running while quiet');
    assert.equal(background.runs, b, 'background job kept running while quiet');
  });

  test('QS-3 while quiet, a timed job runs when its work falls due, and only then', async () => {
    const s = make({ quietAfterMs: 30, checkEveryMs: 10 });
    let due: Date | null = null;
    const ranAt: number[] = [];
    const timed: ScheduledJob = { name: 'reminders', everyMs: 15, run: async () => { ranAt.push(Date.now()); if (due && Date.now() >= due.getTime()) due = null; }, nextDue: async () => due };
    const background = counter('background', 15);
    s.register(timed); s.register(background);
    await sleep(80);
    assert.equal(s.mode(), 'quiet');
    // Something falls due 300 ms from now (the scheduler adds a 1 s margin).
    const dueAt = Date.now() + 300;
    due = new Date(dueAt);
    s.noteActivity(); // the request that created the reminder
    await sleep(80);
    assert.equal(s.mode(), 'quiet', 'went quiet again');
    const before = ranAt.length;
    const b = background.runs;
    await sleep(900);
    assert.equal(ranAt.length, before, 'ran before the work was due');
    await sleep(700);
    assert.equal(ranAt.length, before + 1, 'did not run once when due');
    assert.ok(ranAt[ranAt.length - 1] >= dueAt, 'ran early');
    assert.equal(background.runs, b, 'background job ran while quiet');
  });

  test('QS-4 the first activity after a quiet spell catches timed jobs up and restarts intervals', async () => {
    const s = make({ quietAfterMs: 40, checkEveryMs: 10 });
    const timed = counter('timed', 25, async () => null);
    const background = counter('background', 25);
    s.register(timed); s.register(background);
    await sleep(90);
    assert.equal(s.mode(), 'quiet');
    const t = timed.runs, b = background.runs;
    s.noteActivity();
    assert.equal(s.mode(), 'active');
    await sleep(5);
    assert.equal(timed.runs, t + 1, 'timed job did not catch up at once');
    assert.equal(background.runs, b, 'background job should wait for its interval');
    await sleep(40);
    assert.ok(background.runs > b, 'background job interval did not restart');
  });

  test('QS-5 the quiet-time safety run runs every job', async () => {
    const s = make({ quietAfterMs: 30, checkEveryMs: 10, safetyRunMs: 200 });
    const background = counter('background', 15);
    s.register(background);
    await sleep(70);
    assert.equal(s.mode(), 'quiet');
    const b = background.runs;
    await sleep(1600); // 200 ms safety deadline + 1 s margin
    assert.ok(background.runs >= b + 1, 'safety run did not happen');
  });

  test('QS-6 when a due time cannot be read (database down), it tries again later instead of failing', async () => {
    const s = make({ quietAfterMs: 30, checkEveryMs: 10, retryMs: 100 });
    let fail = true;
    let runs = 0;
    const errors = console.error;
    console.error = () => undefined;
    try {
      s.register({ name: 'flaky', everyMs: 15, run: async () => { runs += 1; }, nextDue: async () => { if (fail) throw new Error('database asleep'); return null; } });
      await sleep(70);
      assert.equal(s.mode(), 'quiet');
      const r = runs;
      fail = false;
      await sleep(1300); // retry after 100 ms + 1 s margin
      assert.ok(runs >= r + 1, 'did not retry after the failure');
    } finally {
      console.error = errors;
    }
  });

  test('QS-11 a due time that stays in the past after the job runs does not cause rapid wakes', async () => {
    const s = make({ quietAfterMs: 30, checkEveryMs: 10, minWakeGapMs: 2000 });
    let runs = 0;
    s.register({ name: 'stuck', everyMs: 15, run: async () => { runs += 1; }, nextDue: async () => new Date(Date.now() - 60_000) });
    await sleep(70);
    assert.equal(s.mode(), 'quiet');
    const r = runs;
    await sleep(2600); // first wake about 1 s after going quiet, the next not before 2 s after that
    assert.equal(runs, r + 1, `woke ${runs - r} times`);
  });

  test('QS-7 a job that has finished for good can unregister itself', async () => {
    const s = make({ quietAfterMs: 10_000, checkEveryMs: 20 });
    let runs = 0;
    s.register({ name: 'logos', everyMs: 15, run: async () => { runs += 1; if (runs === 2) s.unregister('logos'); } });
    await sleep(120);
    assert.equal(runs, 2);
  });
});

describe('when timed work falls due (read from the database)', () => {
  const tag = `qs-${Date.now()}`;
  after(async () => {
    await prisma.matchReminder.deleteMany({ where: { matchId: { startsWith: tag } } });
  });

  const minOf = (a: Date | null, b: Date) => (a && a < b ? a : b);

  test('QS-8 match reminder: 30 minutes before kick-off; sent ones no longer count', async () => {
    const now = Date.now();
    const baseline = await nextMatchReminderDue(now);
    const kickoff = new Date(now + 10 * 60_000);
    const r = await prisma.matchReminder.create({ data: { userId: `${tag}-u`, source: 'LOCAL', matchId: `${tag}-m`, title: 'Test match', kickoffAt: kickoff, link: '/x' } });
    const expected = new Date(kickoff.getTime() - 30 * 60_000);
    assert.deepEqual(await nextMatchReminderDue(now), minOf(baseline, expected));
    await prisma.matchReminder.update({ where: { id: r.id }, data: { sentAt: new Date() } });
    assert.deepEqual(await nextMatchReminderDue(now), baseline);
  });

  test('QS-9 nearby, jobs and slips read their next due time without error', async () => {
    const nearby = await nextNearbyExpiry();
    assert.ok(nearby === null || nearby instanceof Date);
    const jobs = await nextJobDue();
    assert.ok(jobs === null || jobs instanceof Date);
    const slips = await nextSlipDue();
    assert.ok(slips === null || slips instanceof Date);
  });

  test('QS-10 gaming invitation expiry counts towards the jobs due time', async () => {
    const user = await prisma.user.findFirst({ select: { id: true } });
    assert.ok(user);
    const baseline = await nextJobDue();
    const expiresAt = new Date(Date.now() + 7 * 60_000);
    const invite = await prisma.gameInvite.create({ data: { kind: 'FRIENDS', requesterId: user.id, game: 'Test', platform: 'PC', slotsNeeded: 1, slotsRemaining: 1, expiresAt } });
    try {
      assert.deepEqual(await nextJobDue(), minOf(baseline, expiresAt));
    } finally {
      await prisma.gameInvite.delete({ where: { id: invite.id } });
    }
  });
});
