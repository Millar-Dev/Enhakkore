import { hasPermission, rightsOfRoles } from '@enhakkore/shared';
import { prisma } from '../lib/prisma';
import { rolesOf } from '../middleware/auth';
import { notify } from './notifications';
import { scheduler } from './quietScheduler';

/**
 * Repair 3 (A-2): one reminder a day, at 09:00 East Africa time (06:00 UTC), to the people who can act on
 * reports, when reports have been open for more than a day. Nothing is sent, and the database is not woken,
 * on a day with nothing waiting. The notice says how many are waiting and nothing about them.
 */
const SEND_HOUR_UTC = 6; // 09:00 East Africa time (UTC+3, no daylight saving)
const WAITING_MS = 24 * 3600_000;
const MESSAGE_TYPES = ['DIRECT_MESSAGE', 'DIRECT_CONVERSATION', 'MESSAGE'];
const OPEN = { in: ['OPEN', 'REVIEWING'] };

/**
 * The day a send belongs to: the UTC date. 06:00 UTC and 09:00 East Africa time fall on the same date, and
 * keying on the UTC date means the East Africa date turning over at 21:00 UTC never starts a second send.
 */
function sendDay(at: number) {
  return new Date(at).toISOString().slice(0, 10);
}
/** 06:00 UTC on the day of `at` (UTC). */
function sendTimeOn(at: number) {
  const day = new Date(at);
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), SEND_HOUR_UTC);
}

let lastRunDay: string | null = null;

export async function sendOpenReportReminder(now = Date.now()): Promise<number> {
  if (now < sendTimeOn(now)) return 0;
  const day = sendDay(now);
  if (lastRunDay === day) return 0;
  const before = new Date(now - WAITING_MS);
  const [inMessages, inQueue] = await Promise.all([
    prisma.report.count({ where: { status: OPEN, createdAt: { lt: before }, targetType: { in: MESSAGE_TYPES } } }),
    prisma.report.count({ where: { status: OPEN, createdAt: { lt: before }, targetType: { notIn: MESSAGE_TYPES } } }),
  ]);
  lastRunDay = day;
  if (inMessages + inQueue === 0) return 0;
  const team = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'STAFF'] }, status: 'ACTIVE' }, include: { adminRole: true, extraRoles: { include: { role: true } } } });
  let sent = 0;
  for (const person of team) {
    const { full } = rightsOfRoles(rolesOf(person));
    const owner = person.role === 'ADMIN';
    const waiting = (owner || hasPermission(full, 'reviews.view') ? inQueue : 0) + (owner || hasPermission(full, 'messages.view') ? inMessages : 0);
    if (!waiting) continue;
    // One per person per day, even after a restart or on a second server (the key is unique per person).
    await notify({
      userId: person.id,
      type: 'SYSTEM_ALERT',
      title: 'Reports waiting for review',
      body: `${waiting} ${waiting === 1 ? 'report has' : 'reports have'} been open for more than a day.`,
      link: hasPermission(full, 'reviews.view') || owner ? '/admin/moderation' : '/admin/messages',
      dedupeKey: `report-reminder:${day}`,
    });
    sent++;
  }
  return sent;
}

/** The next 09:00 East Africa time, or null when no report is open (so the database can sleep). */
export async function nextReportReminderDue(now = Date.now()): Promise<Date | null> {
  const open = await prisma.report.count({ where: { status: OPEN } });
  if (!open) return null;
  const today = sendTimeOn(now);
  return new Date(now < today || lastRunDay !== sendDay(now) ? today : today + 24 * 3600_000);
}

/** Tests: forget which day already ran. */
export function resetReportReminder() {
  lastRunDay = null;
}

let started = false;
export function startReportReminders() {
  if (started) return;
  started = true;
  scheduler.register({ name: 'report-reminders', everyMs: 30 * 60_000, run: () => sendOpenReportReminder(), nextDue: () => nextReportReminderDue() });
}
