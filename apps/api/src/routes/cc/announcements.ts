import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../../lib/http';
import { readJsonSetting, writeJsonSetting } from '../../lib/json';
import { prisma } from '../../lib/prisma';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { notifyMany } from '../../services/notifications';

/**
 * Announcements (Phase 1H admin): the team writes once, chooses who receives
 * it, and every recipient gets an in-app notification — plus a push where the
 * member has allowed push and the type is switched on in their settings.
 * Delivery figures are counts of real rows: notifications created, opened
 * (marked read) and push subscriptions that last succeeded. Nothing claims a
 * phone received a push unless the push service accepted it.
 */
export const announcementsRouter = Router();

const TYPES = ['ANNOUNCEMENT', 'IMPACT_UPDATE', 'SYSTEM_ALERT', 'COMMUNITY_ANNOUNCEMENT', 'EVENT_CHANGE', 'TRIP_UPDATE', 'ACTIVITY_UPDATE', 'EVENT_REMINDER', 'TRAVEL_UPDATE', 'PREDICTION_UPDATE'] as const;
const audienceSchema = z.object({ kind: z.enum(['ALL', 'COUNTRY', 'CITY', 'COMMUNITY', 'ACTIVITY', 'TRIP_DEPARTURE', 'STAFF']), value: z.string().trim().max(120).optional() });

/** Member ids for an audience. Suspended and demo accounts are never included. */
async function audienceIds(audience: z.infer<typeof audienceSchema>): Promise<{ ids: string[]; label: string }> {
  const active = { status: 'ACTIVE', isDemo: false };
  switch (audience.kind) {
    case 'ALL':
      return { ids: (await prisma.user.findMany({ where: active, select: { id: true } })).map((u) => u.id), label: 'All members' };
    case 'STAFF':
      return { ids: (await prisma.user.findMany({ where: { ...active, role: { in: ['ADMIN', 'STAFF'] } }, select: { id: true } })).map((u) => u.id), label: 'The team' };
    case 'COUNTRY':
    case 'CITY': {
      if (!audience.value) throw ApiError.badRequest(`Name the ${audience.kind === 'CITY' ? 'city' : 'country'}.`);
      const field = audience.kind === 'CITY' ? 'city' : 'country';
      const rows = await prisma.user.findMany({ where: { ...active, [field]: audience.value }, select: { id: true } });
      return { ids: rows.map((u) => u.id), label: `Members in ${audience.value}` };
    }
    case 'COMMUNITY': {
      const group = await prisma.community.findFirst({ where: { OR: [{ id: audience.value ?? '' }, { slug: audience.value ?? '' }] } });
      if (!group) throw ApiError.notFound('That community or group was not found.');
      const rows = await prisma.communityMember.findMany({ where: { communityId: group.id, status: 'ACTIVE' }, select: { userId: true } });
      return { ids: rows.map((r) => r.userId), label: `Members of ${group.name}` };
    }
    case 'ACTIVITY': {
      const activity = await prisma.activity.findFirst({ where: { OR: [{ id: audience.value ?? '' }, { slug: audience.value ?? '' }] } });
      if (!activity) throw ApiError.notFound('That activity was not found.');
      const [a, b] = await Promise.all([
        prisma.activityParticipant.findMany({ where: { activityId: activity.id, status: 'APPROVED' }, select: { userId: true } }),
        prisma.sessionRegistration.findMany({ where: { status: 'REGISTERED', session: { activityId: activity.id } }, select: { userId: true } }),
      ]);
      return { ids: [...a, ...b].map((r) => r.userId), label: `Participants of ${activity.title}` };
    }
    case 'TRIP_DEPARTURE': {
      const rows = await prisma.booking.findMany({ where: { tripDateId: audience.value ?? '', status: { in: ['PENDING_PAYMENT', 'CONFIRMED'] } }, select: { userId: true } });
      return { ids: rows.map((r) => r.userId), label: 'Travellers on one departure' };
    }
  }
}

announcementsRouter.get(
  '/announcements',
  route(async (req, res) => {
    assertPermission(req, 'homepage.view');
    const rows = await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
    const stats = await Promise.all(
      rows.map(async (row) => {
        const where = { dedupeKey: { startsWith: `announcement:${row.id}:` } };
        const [created, opened] = await Promise.all([prisma.notification.count({ where }), prisma.notification.count({ where: { ...where, read: true } })]);
        return { created, opened };
      }),
    );
    const [subscriptions, failing] = await Promise.all([
      prisma.pushSubscription.count(),
      prisma.pushSubscription.count({ where: { OR: [{ lastSuccessAt: null }, { lastSuccessAt: { lt: new Date(Date.now() - 30 * 86_400_000) } }] } }),
    ]);
    res.json({
      items: rows.map((row, index) => ({ ...row, audience: JSON.parse(row.audience), inApp: stats[index]!.created, opened: stats[index]!.opened })),
      push: { subscriptions, notRecentlyConfirmed: failing },
      templates: (await readJsonSetting<{ items: { name: string; title: string; body: string; type: string }[] }>('notification.templates', { items: [] })).items,
      channels: {
        inApp: true,
        push: true,
        email: !!process.env.RESEND_API_KEY,
        sms: false,
        whatsapp: !!(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
      },
    });
  }),
);

/** How many members an audience reaches, before sending. */
announcementsRouter.post(
  '/announcements/preview',
  route(async (req, res) => {
    assertPermission(req, 'homepage.view');
    const audience = audienceSchema.parse(req.body?.audience ?? req.body);
    const { ids, label } = await audienceIds(audience);
    res.json({ recipients: new Set(ids).size, label });
  }),
);

announcementsRouter.post(
  '/announcements',
  route(async (req, res) => {
    assertPermission(req, 'homepage.publish');
    const input = z
      .object({
        title: z.string().trim().min(3).max(120),
        body: z.string().trim().min(3).max(1000),
        link: z.string().trim().max(300).regex(/^\/[^\s]*$/, 'Use a link inside the site, starting with /').optional().or(z.literal('')),
        type: z.enum(TYPES).default('ANNOUNCEMENT'),
        audience: audienceSchema,
      })
      .parse(req.body);
    const { ids, label } = await audienceIds(input.audience);
    const unique = [...new Set(ids)];
    if (unique.length === 0) throw ApiError.unprocessable('Nobody is in that audience yet.');
    const row = await prisma.announcement.create({ data: { title: input.title, body: input.body, link: input.link || null, type: input.type, audience: JSON.stringify(input.audience), audienceLabel: label, recipients: unique.length, createdById: req.auth!.id } });
    // One notification per member; the dedupe key means a retry can never send twice.
    for (let i = 0; i < unique.length; i += 200) {
      const chunk = unique.slice(i, i + 200);
      await Promise.all(chunk.map((userId) => notifyMany([userId], { type: input.type, title: input.title, body: input.body, link: input.link || '/account/notifications', dedupeKey: `announcement:${row.id}:${userId}` })));
    }
    await audit(req, { action: 'create', entityType: 'announcements', entityId: row.id, summary: `Announcement “${input.title}” to ${label} (${unique.length})` });
    res.status(201).json({ id: row.id, recipients: unique.length, label });
  }),
);

/** Withdraw: removes it from members' inboxes (it was in-app only; a push already shown cannot be recalled). */
announcementsRouter.post(
  '/announcements/:id/withdraw',
  route(async (req, res) => {
    assertPermission(req, 'homepage.publish');
    const row = await prisma.announcement.findUniqueOrThrow({ where: { id: req.params.id } });
    if (row.status === 'WITHDRAWN') throw ApiError.conflict('Already withdrawn.');
    const removed = await prisma.notification.deleteMany({ where: { dedupeKey: { startsWith: `announcement:${row.id}:` } } });
    await prisma.announcement.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
    await audit(req, { action: 'delete', entityType: 'announcements', entityId: row.id, summary: `Withdrew announcement “${row.title}” (${removed.count} removed)` });
    res.json({ removed: removed.count });
  }),
);

announcementsRouter.put(
  '/announcements/templates',
  route(async (req, res) => {
    assertPermission(req, 'homepage.edit');
    const templates = z.array(z.object({ name: z.string().trim().min(2).max(60), title: z.string().trim().min(3).max(120), body: z.string().trim().min(3).max(1000), type: z.enum(TYPES) })).max(30).parse(req.body);
    await writeJsonSetting('notification.templates', { items: templates });
    await audit(req, { action: 'update', entityType: 'settings', entityId: 'notification.templates', summary: `Saved ${templates.length} announcement templates` });
    res.json({ ok: true });
  }),
);
