import { OPTIONAL_NOTIFICATIONS, effectiveNotificationsOff, hasPermission, notificationCategory, rightsOfRoles, wellFormedText, type NotificationType } from '@enhakkore/shared';
import { sendPush } from './push';
import { parseList } from '../lib/json';
import { prisma } from '../lib/prisma';
import { rolesOf } from '../middleware/auth';

interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string | null;
  /** The same key for the same person never creates a second notification. */
  dedupeKey?: string | null;
  /** How the phone shows it, like a messaging app: the sender's name and profile picture. */
  push?: { title?: string; icon?: string | null };
  /** The thing this is about (chat, activity, request…), sent to the phone app for routing (A4). */
  entityId?: string | null;
  /** Told how many devices accepted the push (0 when none, or when push is off or held back). */
  onPush?: (accepted: number) => void;
}

interface Prefs {
  off?: string[];
  v?: number;
  quietStart?: string | null;
  quietEnd?: string | null;
  channels?: { push?: boolean; email?: boolean; whatsapp?: boolean };
}

/**
 * Writes an in-app notification, then fans out to the channels the member
 * chose (browser push today; email when an email provider is connected).
 * Every caller routes through here.
 */
/** Which optional preference key (if any) controls a notification type. Essential types return null. */
function optionalKey(type: string) {
  return OPTIONAL_NOTIFICATIONS.find((item) => item.types.includes(type))?.key ?? null;
}

function parsePrefs(raw: string | null | undefined): Prefs {
  try {
    const value = JSON.parse(raw || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** Quiet hours are kept in East Africa Time (UTC+3), the platform's home time zone. */
export function inQuietHours(prefs: Prefs, at = new Date()) {
  if (!prefs.quietStart || !prefs.quietEnd) return false;
  const minutes = (at.getUTCHours() * 60 + at.getUTCMinutes() + 180) % 1440;
  const toMin = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
  const start = toMin(prefs.quietStart);
  const end = toMin(prefs.quietEnd);
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

async function recipientsFor(userIds: string[], type: string) {
  const key = optionalKey(type);
  const rows = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, notificationPrefs: true } });
  return rows
    .map((row) => ({ id: row.id, prefs: parsePrefs(row.notificationPrefs) }))
    .filter((row) => !key || !effectiveNotificationsOff(row.prefs).has(key));
}

async function fanOut(recipient: { id: string; prefs: Prefs }, input: Omit<NotifyInput, 'userId'>, notificationId: string) {
  // Push is on unless the member turned it off; it is held back during quiet hours
  // except for essential notices (which have no optional key).
  const pushOn = recipient.prefs.channels?.push !== false;
  const essential = !optionalKey(input.type);
  if (pushOn && (essential || !inQuietHours(recipient.prefs))) {
    const sent = await sendPush(recipient.id, {
      title: input.push?.title ?? input.title,
      body: input.body,
      link: input.link,
      tag: notificationId,
      icon: input.push?.icon ?? null,
      data: { type: input.type, ...(input.entityId ? { id: input.entityId } : {}), notificationId },
    }).catch(() => ({ accepted: 0 }));
    input.onPush?.(sent?.accepted ?? 0);
  } else input.onPush?.(0);
}

export async function notify(raw: NotifyInput) {
  // D-3: text cut elsewhere can carry half an emoji; the database refuses it and the notice would be lost.
  const input = { ...raw, title: wellFormedText(raw.title), body: wellFormedText(raw.body) };
  const [recipient] = await recipientsFor([input.userId], input.type);
  if (!recipient) return null;
  try {
    const created = await prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        category: notificationCategory(input.type),
        title: input.title,
        body: input.body,
        link: input.link ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
    });
    void fanOut(recipient, input, created.id);
    return created;
  } catch (error) {
    // Unique (userId, dedupeKey): this event was already notified.
    if ((error as { code?: string }).code === 'P2002') return null;
    throw error;
  }
}

/** Wait before trying failed recipients of a deduplicated notice once more. */
const RETRY_AFTER_MS = 500;

export async function notifyMany(userIds: string[], raw: Omit<NotifyInput, 'userId'>) {
  const input = { ...raw, title: wellFormedText(raw.title), body: wellFormedText(raw.body) };
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return;
  const recipients = await recipientsFor(unique, input.type);
  if (recipients.length === 0) return;
  if (input.dedupeKey) {
    // One recipient's failed write (a busy database, a dropped connection) must not
    // stop everyone after them from being told. The failed ones are tried once more:
    // safe, because the dedupe key lets each person hold this notice only once.
    let failed: string[] = [];
    for (const recipient of recipients) {
      try {
        await notify({ ...input, userId: recipient.id });
      } catch {
        failed.push(recipient.id);
      }
    }
    if (failed.length) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      const again = failed;
      failed = [];
      for (const userId of again) await notify({ ...input, userId }).catch(() => failed.push(userId));
    }
    if (failed.length) console.error(`[notifications] ${input.type} not delivered to ${failed.length} of ${recipients.length} recipients after a retry`);
    return;
  }
  await prisma.notification.createMany({
    data: recipients.map((recipient) => ({
      userId: recipient.id,
      type: input.type,
      category: notificationCategory(input.type),
      title: input.title,
      body: input.body,
      link: input.link ?? null,
    })),
  });
  for (const recipient of recipients) void fanOut(recipient, input, `${input.type}-${Date.now()}`);
}

/**
 * Notifies every team member whose role has this permission — the people
 * responsible for that kind of request — in their control-centre bell.
 *
 * A right limited to someone's own listings does not count here. When the
 * notice is about one listing, pass the person who manages it as `managerId`:
 * they hear about it too, if their role lets them open that kind of request.
 */
export async function notifyStaff(permission: string, input: Omit<NotifyInput, 'userId'>, options: { managerId?: string | null } = {}) {
  const team = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'STAFF'] }, status: 'ACTIVE' },
    include: { adminRole: true, extraRoles: { include: { role: true } } },
  });
  const ids = team
    .filter((user) => {
      if (user.role === 'ADMIN') return true;
      const { full, own } = rightsOfRoles(rolesOf(user));
      return hasPermission(full, permission) || (user.id === options.managerId && own.includes(permission));
    })
    .map((user) => user.id);
  await notifyMany(ids, input);
  return ids.length;
}

/** For ticket money: only people whose rights cover everything, never a partner. */
export const notifyStaffNotPartners = (permission: string, input: Omit<NotifyInput, 'userId'>) => notifyStaff(permission, input);
