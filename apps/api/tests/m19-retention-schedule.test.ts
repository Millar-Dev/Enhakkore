import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { HOLD_AUDIT_ENTITY } from '../src/services/contentScreening';
import {
  DELETED_ACCOUNT_RETENTION_DAYS,
  REMOVED_PAYLOAD,
  RETENTION_FAILURE_GAP_MS,
  RETENTION_MIN_GAP_MS,
  applyDeletedAccountRetention,
  nextRetentionDue,
  resetRetentionScheduleForTests,
  retentionSteps,
  runScheduledRetention,
  scheduleStartupRetention,
} from '../src/services/heldPostRetention';
import { createQuietScheduler } from '../src/services/quietScheduler';
import { type Api, prisma, startApi } from './helpers';

/**
 * M19 — when the 90-day retention of deleted accounts' held posts runs.
 *
 * The API on Render restarts on every deploy and can be restarted by the
 * platform; its scheduler goes quiet after a few minutes without visitors.
 * The retention step must therefore run shortly after start-up, and wake the
 * scheduler in quiet time when a deleted account reaches its 90 days, without
 * polling the database, without running twice at once, and without one
 * failure stopping the rest. The 90-day rule itself is unchanged.
 *
 * Held rows are made directly (no word list, the switch is never touched).
 */

let api: Api;
const stamp = Date.now().toString(36).slice(-6);
const DAY = 86_400_000;
const CONTEXT = `m19ctx${stamp}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const users: string[] = [];
const holds: string[] = [];

/** A member who deleted their account `daysAgo` days ago (by the deletion audit line). */
async function deletedMember(daysAgo: number): Promise<string> {
  const p = await api.register('m19del');
  users.push(p.id);
  await prisma.user.update({ where: { id: p.id }, data: { status: 'DELETED', name: 'Deleted member' } });
  await prisma.auditLog.create({ data: { action: 'ACCOUNT_DELETED', entityType: 'User', entityId: p.id, summary: 'Account deleted (M19 test)', createdAt: new Date(Date.now() - daysAgo * DAY) } });
  return p.id;
}
async function activeMember(): Promise<string> {
  const p = await api.register('m19act');
  users.push(p.id);
  return p.id;
}
async function heldPost(authorId: string, status = 'REJECTED'): Promise<string> {
  const h = await prisma.moderationHold.create({
    data: {
      surface: 'RECAP_COMMENT',
      contextId: CONTEXT,
      authorId,
      payload: JSON.stringify({ body: `M19 ${stamp} the submitted text` }),
      matches: JSON.stringify([{ field: 'body', termId: 'm19term', term: 'brindlewomp', category: 'INSULTS', start: 0, end: 3 }]),
      status,
    },
  });
  holds.push(h.id);
  return h.id;
}
const row = (id: string) => prisma.moderationHold.findUniqueOrThrow({ where: { id } });
const removed = async (id: string) => (await row(id)).payload === REMOVED_PAYLOAD;
const redactLines = (id: string) => prisma.auditLog.count({ where: { entityType: HOLD_AUDIT_ENTITY, entityId: id, action: 'redact' } });

before(async () => {
  api = await startApi();
});

beforeEach(async () => {
  // Each test starts from no other held rows and a scheduler that has not run.
  await prisma.moderationHold.deleteMany({});
  resetRetentionScheduleForTests();
});

after(async () => {
  await prisma.moderationHold.deleteMany({});
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...users, ...holds] } } });
  resetRetentionScheduleForTests();
  await api.close();
});

describe('start-up run', () => {
  test('R1 shortly after start-up: expired content removed, waiting posts withdrawn, nothing else touched', async () => {
    const expired = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const recent = await deletedMember(10);
    const active = await activeMember();
    const expiredHold = await heldPost(expired);
    const recentWaiting = await heldPost(recent, 'PENDING');
    const recentDecided = await heldPost(recent, 'REJECTED');
    const activeHold = await heldPost(active, 'PENDING');

    const timer = scheduleStartupRetention(30);
    try {
      for (let i = 0; i < 100 && !(await removed(expiredHold)); i++) await sleep(50);
    } finally {
      clearTimeout(timer);
    }
    // One removed post only shows that the start-up run has begun: the run handles deleted accounts one after
    // another, in no set order, so the other account may not have been reached yet. Wait for that same run to
    // finish: while a run is in flight, runScheduledRetention() hands back that run instead of starting another,
    // and straight after one it starts nothing (minimum gap), so this adds no second pass.
    await runScheduledRetention();

    assert.equal(await removed(expiredHold), true, 'content past 90 days removed by the start-up run');
    assert.equal(await redactLines(expiredHold), 1, 'by one run only');
    const w = await row(recentWaiting);
    assert.equal(w.status, 'WITHDRAWN', 'a deleted member’s waiting post is withdrawn');
    assert.notEqual(w.payload, REMOVED_PAYLOAD, 'but its content is kept until 90 days');
    assert.notEqual((await row(recentDecided)).payload, REMOVED_PAYLOAD, 'content before 90 days is kept');
    const a = await row(activeHold);
    assert.equal(a.status, 'PENDING', 'an active member is untouched');
    assert.notEqual(a.payload, REMOVED_PAYLOAD);
  });
});

describe('repeated and concurrent runs', () => {
  test('R2 a second run within the hour is skipped; a later run changes nothing more', async () => {
    const m = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 5);
    const id = await heldPost(m);
    const first = await runScheduledRetention();
    assert.equal(first?.removed, 1);
    assert.equal(await runScheduledRetention(), null, 'skipped: the previous run was less than an hour ago');
    const later = await runScheduledRetention(new Date(Date.now() + RETENTION_MIN_GAP_MS + 60_000));
    assert.deepEqual(later, { withdrawn: 0, removed: 0, failed: 0 });
    assert.equal(await redactLines(id), 1, 'one audit line only');
    assert.equal(await removed(id), true);
  });

  test('R3 runs at the same moment (this process, and another process during a deploy) remove each post once', async () => {
    const a = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 2);
    const b = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 3);
    const ids = [await heldPost(a), await heldPost(a, 'PENDING'), await heldPost(b)];
    const one = runScheduledRetention();
    const two = runScheduledRetention();
    assert.equal(one, two, 'a call while one is running shares it');
    // applyDeletedAccountRetention stands in for the same step running in a second API process.
    const [mine, other] = await Promise.all([one, applyDeletedAccountRetention()]);
    assert.equal((mine?.removed ?? 0) + other.removed, 3);
    assert.equal((mine?.withdrawn ?? 0) + other.withdrawn, 1);
    for (const id of ids) {
      assert.equal(await removed(id), true);
      assert.equal(await redactLines(id), 1, 'removed exactly once');
    }
  });
});

describe('expired and unexpired records', () => {
  test('R4 an hour before 90 days nothing is removed; an hour after, it is', async () => {
    const before90 = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS - 1 / 24);
    const after90 = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1 / 24);
    const early = await heldPost(before90);
    const late = await heldPost(after90);
    const r = await runScheduledRetention();
    assert.equal(r?.removed, 1);
    assert.equal(await removed(early), false, 'not removed before its 90 days');
    assert.equal(await removed(late), true);
  });

  test('R5 when it is next due: null with nothing waiting, the 90-day moment otherwise, never sooner than an hour after a run', async () => {
    assert.equal(await nextRetentionDue(), null, 'nothing waiting: the database can sleep');
    const m = await deletedMember(80);
    await heldPost(m);
    const deletion = (await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'User', entityId: m, action: 'ACCOUNT_DELETED' } })).createdAt.getTime();
    assert.equal((await nextRetentionDue())?.getTime(), deletion + DELETED_ACCOUNT_RETENTION_DAYS * DAY);
    await heldPost(m, 'PENDING');
    const now = Date.now();
    const due = (await nextRetentionDue(new Date(now)))!.getTime();
    assert.ok(due <= Date.now(), 'a waiting post of a deleted account is due at once');
    await runScheduledRetention(new Date(now));
    const next = (await nextRetentionDue(new Date(now)))!.getTime();
    assert.equal(next, deletion + DELETED_ACCOUNT_RETENTION_DAYS * DAY, 'after the withdrawal, the next due time is the 90-day moment');
    // A due time in the past cannot make it run again within the hour.
    resetRetentionScheduleForTests();
    await runScheduledRetention(new Date(now));
    const m2 = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    await heldPost(m2);
    assert.equal((await nextRetentionDue(new Date(now)))!.getTime(), now + RETENTION_MIN_GAP_MS);
  });
});

describe('failure recovery', () => {
  test('R6 one post that fails does not stop the others; it is retried later, not in a loop', async () => {
    const a = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const b = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const ids = [await heldPost(a), await heldPost(b)];
    // The first removal of the run fails (as a dropped database connection would).
    const real = retentionSteps.removeContent;
    let calls = 0;
    retentionSteps.removeContent = async (id: string) => {
      calls += 1;
      if (calls === 1) throw new Error('M19 simulated database failure');
      return real(id);
    };
    const now = Date.now();
    let result;
    try {
      result = await runScheduledRetention(new Date(now));
    } finally {
      retentionSteps.removeContent = real;
    }
    assert.equal(calls, 2, 'the run went on after the failure');
    assert.deepEqual(result, { withdrawn: 0, removed: 1, failed: 1 });
    assert.equal((await Promise.all(ids.map(removed))).filter(Boolean).length, 1, 'the other post was removed');
    assert.ok((await nextRetentionDue(new Date(now)))!.getTime() >= now + RETENTION_FAILURE_GAP_MS, 'retried hours later, not in a loop');

    const retry = await runScheduledRetention(new Date(now + RETENTION_FAILURE_GAP_MS));
    assert.deepEqual(retry, { withdrawn: 0, removed: 1, failed: 0 });
    for (const id of ids) {
      assert.equal(await removed(id), true);
      assert.equal(await redactLines(id), 1);
    }
  });

  test('R7 one deleted account that fails does not stop another', async () => {
    const a = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const b = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const ha = await heldPost(a, 'PENDING');
    const hb = await heldPost(b, 'PENDING');
    const real = retentionSteps.withdraw;
    retentionSteps.withdraw = async (authorId: string, at?: Date) => {
      if (authorId === a) throw new Error('M19 simulated database failure');
      return real(authorId, at);
    };
    let result;
    try {
      result = await runScheduledRetention();
    } finally {
      retentionSteps.withdraw = real;
    }
    assert.deepEqual(result, { withdrawn: 1, removed: 1, failed: 1 });
    assert.equal((await row(ha)).status, 'PENDING');
    assert.equal(await removed(ha), false);
    const hbRow = await row(hb);
    assert.equal(hbRow.status, 'WITHDRAWN');
    assert.equal(hbRow.payload, REMOVED_PAYLOAD);
    const retry = await runScheduledRetention(new Date(Date.now() + RETENTION_FAILURE_GAP_MS));
    assert.deepEqual(retry, { withdrawn: 1, removed: 1, failed: 0 });
    assert.equal((await row(ha)).status, 'WITHDRAWN');
    assert.equal(await removed(ha), true);
  });

  test('R8 a run that fails as a whole is retried by the next run', async () => {
    const m = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const id = await heldPost(m);
    const real = retentionSteps.deletedAuthors;
    retentionSteps.deletedAuthors = async () => {
      throw new Error('M19 simulated database failure');
    };
    const now = Date.now();
    try {
      await assert.rejects(runScheduledRetention(new Date(now)), /simulated/);
    } finally {
      retentionSteps.deletedAuthors = real;
    }
    assert.equal(await removed(id), false);
    assert.ok((await nextRetentionDue(new Date(now)))!.getTime() >= now + RETENTION_FAILURE_GAP_MS, 'retried hours later, not in a loop');
    const retry = await runScheduledRetention(new Date(now + RETENTION_FAILURE_GAP_MS));
    assert.equal(retry?.removed, 1);
    assert.equal(await removed(id), true);
  });
});

describe('with the quiet scheduler', () => {
  test('R9 in quiet time the scheduler wakes for a deleted account past its 90 days and runs the step', async () => {
    const m = await deletedMember(DELETED_ACCOUNT_RETENTION_DAYS + 1);
    const id = await heldPost(m);
    const s = createQuietScheduler({ quietAfterMs: 40, checkEveryMs: 10 });
    try {
      s.register({ name: 'held-post-retention', everyMs: 3600_000, run: () => runScheduledRetention(), nextDue: () => nextRetentionDue() });
      for (let i = 0; i < 80 && !(await removed(id)); i++) await sleep(50);
      assert.equal(s.mode(), 'quiet');
      assert.equal(await removed(id), true, 'run on the quiet-time wake');
    } finally {
      s.stop();
    }
  });
});
