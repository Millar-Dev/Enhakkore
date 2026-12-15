import { prisma } from '../lib/prisma';
import { memberWhen } from '../lib/localDays';
import { notify } from './notifications';

/** Sends "Remind me" notifications about 30 minutes before kick-off. */
export async function sendDueReminders(now = Date.now()) {
  const due = await prisma.matchReminder.findMany({ where: { sentAt: null, kickoffAt: { lte: new Date(now + 30 * 60_000), gte: new Date(now - 15 * 60_000) } }, take: 500 });
  // Each reminder is for one member, so the kick-off is shown on their clock (saved zone, else Dar es Salaam).
  const zones = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(due.map((r) => r.userId))] } }, select: { id: true, timeZone: true } })).map((u) => [u.id, u.timeZone]));
  for (const r of due) {
    await notify({ userId: r.userId, type: 'ANNOUNCEMENT', title: `⚽ Starting soon: ${r.title}`, body: `Kick-off ${memberWhen(r.kickoffAt, zones.get(r.userId), 'time')}.`, link: r.link });
    await prisma.matchReminder.update({ where: { id: r.id }, data: { sentAt: new Date() } });
  }
  return due.length;
}

let timer: NodeJS.Timeout | null = null;
export function startMatchReminders() {
  if (timer) return;
  timer = setInterval(() => void sendDueReminders().catch((e) => console.error('[reminders]', e)), 60_000);
}
