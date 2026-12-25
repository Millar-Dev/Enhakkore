import { prisma } from '../lib/prisma';
import { notify } from './notifications';
import { scheduler } from './quietScheduler';

const LEAD_MS = 30 * 60_000;

/** Sends "Remind me" notifications about 30 minutes before kick-off. */
export async function sendDueReminders(now = Date.now()) {
  const due = await prisma.matchReminder.findMany({ where: { sentAt: null, kickoffAt: { lte: new Date(now + LEAD_MS), gte: new Date(now - 15 * 60_000) } }, take: 500 });
  for (const r of due) {
    await notify({ userId: r.userId, type: 'ANNOUNCEMENT', title: `⚽ Starting soon: ${r.title}`, body: `Kick-off ${r.kickoffAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' })} (East Africa time).`, link: r.link, dedupeKey: `sports-reminder:${r.id}` });
    // The key above means a retry (the update below failed, or two servers ran this at once) never sends a second copy.
    await prisma.matchReminder.update({ where: { id: r.id }, data: { sentAt: new Date() } });
  }
  return due.length;
}

/** When the next unsent reminder falls due (null: none waiting). */
export async function nextMatchReminderDue(now = Date.now()): Promise<Date | null> {
  const next = await prisma.matchReminder.findFirst({ where: { sentAt: null, kickoffAt: { gte: new Date(now - 15 * 60_000) } }, orderBy: { kickoffAt: 'asc' }, select: { kickoffAt: true } });
  return next ? new Date(next.kickoffAt.getTime() - LEAD_MS) : null;
}

let started = false;
export function startMatchReminders() {
  if (started) return;
  started = true;
  scheduler.register({ name: 'match-reminders', everyMs: 60_000, run: () => sendDueReminders(), nextDue: () => nextMatchReminderDue() });
}
