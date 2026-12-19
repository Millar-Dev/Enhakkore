import { Router, type Request } from 'express';
import { z } from 'zod';
import { MODERATION_CATEGORIES, type ModerationCategory } from '@enhakkore/shared';
import { route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission, assertRecentAuth, can } from '../../middleware/auth';
import {
  AUDIT_ENTITY,
  changeContentModeration,
  getContentModerationSettings,
  type ChangeStamp,
  type ContentModerationSettings,
} from '../../services/contentModerationSettings';

/**
 * Admin → Content Moderation Control Centre: the master switch, the category
 * switches and their history. (The word library and the held-posts queue are
 * added by later tasks.)
 *
 * Permissions, all checked here on the server:
 *  - reviews.view          see the settings and the history (moderators)
 *  - reviews.word_filter   change the switch or the categories. A special
 *                          permission: only `*` (Owner, Super Administrator)
 *                          or a role that names it — `reviews.*` does not.
 * The master switch also needs a recent sign-in and a written reason.
 */
export const contentModerationRouter = Router();

const MANAGE = 'reviews.word_filter';
const CATEGORY_KEYS = MODERATION_CATEGORIES.map((c) => c.key) as [ModerationCategory, ...ModerationCategory[]];

function presentStamp(s: ChangeStamp | null) {
  return s ? { by: s.byId || s.byName ? { id: s.byId, name: s.byName } : null, at: s.at, reason: s.reason } : null;
}

async function present(req: Request, settings: ContentModerationSettings) {
  const pendingHolds = await prisma.moderationHold.count({ where: { status: 'PENDING' } });
  return {
    enabled: settings.enabled,
    status: settings.enabled ? 'ON' : 'OFF',
    categories: MODERATION_CATEGORIES.map((c) => ({ key: c.key, label: c.label, enabled: settings.categories[c.key] })),
    lastSwitchChange: presentStamp(settings.lastSwitchChange),
    lastCategoryChange: presentStamp(settings.lastCategoryChange),
    version: settings.version,
    pendingHolds,
    canManage: can(req, MANAGE),
    notice: settings.enabled
      ? 'New community and general posts are checked against the enabled words. Clean posts publish at once; posts with a listed word wait for review.'
      : 'New posts are not checked by the word filter and publish normally. Posts already held stay held until someone approves or rejects them. Reporting and existing moderation keep working.',
  };
}

contentModerationRouter.get(
  '/content-moderation/settings',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    res.json(await present(req, await getContentModerationSettings({ fresh: true })));
  }),
);

/** Only the six known categories, each optional; unknown keys are refused. */
const categoryChanges = z
  .object(Object.fromEntries(CATEGORY_KEYS.map((key) => [key, z.boolean().optional()])) as Record<ModerationCategory, z.ZodOptional<z.ZodBoolean>>)
  .strict()
  .refine((v) => Object.values(v).some((on) => typeof on === 'boolean'), 'Choose at least one category.')
  .transform((v) => Object.fromEntries(Object.entries(v).filter(([, on]) => typeof on === 'boolean')) as Partial<Record<ModerationCategory, boolean>>);

const reason = z.string().trim().min(3, 'Give a reason (at least 3 characters).').max(500);
const version = z.number().int().min(0).optional();

contentModerationRouter.put(
  '/content-moderation/switch',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const input = z.object({ enabled: z.boolean(), reason, version }).strict().parse(req.body);
    await assertRecentAuth(req);
    const result = await changeContentModeration(req, { kind: 'switch', enabled: input.enabled, reason: input.reason }, input.version);
    res.json({ ...(await present(req, result.settings)), changed: result.changed });
  }),
);

contentModerationRouter.put(
  '/content-moderation/categories',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const input = z
      .object({
        categories: categoryChanges,
        reason: reason.optional(),
        version,
      })
      .strict()
      .parse(req.body);
    const result = await changeContentModeration(req, { kind: 'categories', categories: input.categories, reason: input.reason ?? null }, input.version);
    res.json({ ...(await present(req, result.settings)), changed: result.changed });
  }),
);

/** Who changed what and when. Staff names only — no email addresses. */
contentModerationRouter.get(
  '/content-moderation/history',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), before: z.string().datetime().optional() }).parse(req.query);
    const rows = await prisma.auditLog.findMany({
      where: { entityType: { startsWith: AUDIT_ENTITY }, ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const actorIds = [...new Set(page.map((r) => r.actorId).filter((id): id is string => !!id))];
    const users = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } }) : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    const parse = (v: string | null) => {
      if (!v) return null;
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    };
    res.json({
      items: page.map((r) => ({
        id: r.id,
        at: r.createdAt,
        by: r.actorId ? { id: r.actorId, name: nameOf.get(r.actorId) ?? 'Former team member' } : { id: null, name: 'System' },
        what: r.entityId,
        summary: r.summary,
        before: parse(r.before),
        after: parse(r.after),
      })),
      nextBefore: rows.length > q.limit ? page[page.length - 1].createdAt : null,
    });
  }),
);
