import { prisma } from '../lib/prisma';
import { expireGameInvites } from '../routes/gaming';
import { sendSessionReminders } from '../routes/groups';
import { sendMatchReminders } from '../routes/gamingHub';
import { scheduler } from './quietScheduler';

/**
 * Small recurring jobs: session reminders, expiring gaming invitations and
 * gaming match reminders.
 *
 * They run inside the API process every few minutes while people are using
 * Enhakkore; when nobody is, the scheduler wakes them when the next one falls
 * due (see quietScheduler). Expiry is also checked whenever an invitation is
 * opened, so nothing depends on the timer alone.
 */
export async function runJobsOnce() {
  await Promise.allSettled([sendSessionReminders(), expireGameInvites(), sendMatchReminders()]);
}

/** Session reminders go out within the hour before the start; match reminders within 70 minutes. */
const SESSION_LEAD_MS = 60 * 60_000;
const GAME_MATCH_LEAD_MS = 70 * 60_000;

/** The earliest of: next session reminder, next invitation expiry, next gaming match reminder. */
export async function nextJobDue(now = Date.now()): Promise<Date | null> {
  const [session, invite, match] = await Promise.all([
    prisma.groupSession.findFirst({ where: { cancelledAt: null, reminderSentAt: null, startsAt: { gt: new Date(now) } }, orderBy: { startsAt: 'asc' }, select: { startsAt: true } }),
    prisma.gameInvite.findFirst({ where: { status: 'OPEN' }, orderBy: { expiresAt: 'asc' }, select: { expiresAt: true } }),
    // Gaming match reminders are not marked as sent (a notification key stops repeats), so only reminders still ahead count.
    prisma.gameMatch.findFirst({ where: { status: 'ACCEPTED', scheduledAt: { gt: new Date(now + GAME_MATCH_LEAD_MS) } }, orderBy: { scheduledAt: 'asc' }, select: { scheduledAt: true } }),
  ]);
  const times: number[] = [];
  if (session) times.push(session.startsAt.getTime() - SESSION_LEAD_MS);
  if (invite?.expiresAt) times.push(invite.expiresAt.getTime());
  if (match?.scheduledAt) times.push(match.scheduledAt.getTime() - GAME_MATCH_LEAD_MS);
  return times.length ? new Date(Math.min(...times)) : null;
}

let started = false;
export function startJobs(intervalMs = 5 * 60 * 1000) {
  if (started) return;
  started = true;
  scheduler.register({ name: 'jobs', everyMs: intervalMs, run: runJobsOnce, nextDue: () => nextJobDue() });
  void runJobsOnce().catch(() => undefined);
}
