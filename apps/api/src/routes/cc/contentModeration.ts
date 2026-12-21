import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  MODERATION_CATEGORIES,
  MODERATION_LANGUAGES,
  MODERATION_MATCH_TYPES,
  type ModerationCategory,
  type ModerationLanguage,
  type ModerationMatchType,
} from '@enhakkore/shared';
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
import { TERM_AUDIT_ENTITY, createTerm, listTerms, removeTerm, testSentence, updateTerm } from '../../services/moderationTerms';
import { HELD_SURFACES, HOLD_AUDIT_ENTITY, REJECT_REASON_KEYS, approveHold, rejectHold } from '../../services/contentScreening';
import { heldPostForModerators, listHeldPosts } from '../../services/heldPostQueue';
import { removedHolds, snapshotWithoutNote, withoutCopiedNote } from '../../services/auditPrivacy';
import { HELD_POST_REJECT_REASONS } from '@enhakkore/shared';
import { ApiError } from '../../lib/http';

/**
 * Admin → Content Moderation Control Centre: the master switch, the category
 * switches, the flagged-word library, the sentence test box and the history.
 * and the held-posts review queue.
 *
 * Permissions, all checked here on the server:
 *  - reviews.view          see the settings, the word library, the test box
 *                          and the history (moderators)
 *  - reviews.word_filter   change the switch, the categories or the word
 *                          library. A special
 *                          permission: only `*` (Owner, Super Administrator)
 *                          or a role that names it — `reviews.*` does not.
 *  - reviews.edit          approve or reject held posts (moderators)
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
    // Notes copied into older held-post lines are hidden once that post's content has been removed.
    const removed = await removedHolds(page.filter((r) => r.entityType === HOLD_AUDIT_ENTITY).map((r) => r.entityId));
    const hideNote = (r: (typeof page)[number]) => r.entityType === HOLD_AUDIT_ENTITY && !!r.entityId && removed.has(r.entityId);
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
        what: r.entityType === TERM_AUDIT_ENTITY ? 'word' : r.entityType === HOLD_AUDIT_ENTITY ? 'held_post' : r.entityId,
        entityId: r.entityId,
        summary: hideNote(r) ? withoutCopiedNote(r.summary) : r.summary,
        before: hideNote(r) ? snapshotWithoutNote(parse(r.before)) : parse(r.before),
        after: hideNote(r) ? snapshotWithoutNote(parse(r.after)) : parse(r.after),
      })),
      nextBefore: rows.length > q.limit ? page[page.length - 1].createdAt : null,
    });
  }),
);

// ---------------------------------------------------------------------------
// The flagged-word library
// ---------------------------------------------------------------------------

const LANGUAGE_KEYS = MODERATION_LANGUAGES.map((l) => l.key) as [ModerationLanguage, ...ModerationLanguage[]];
const MATCH_KEYS = MODERATION_MATCH_TYPES.map((m) => m.key) as [ModerationMatchType, ...ModerationMatchType[]];
/** Length and content are checked by the word filter itself (clear messages for the form). */
const termText = z.string().max(200, 'Keep it under 100 characters.');

contentModerationRouter.get(
  '/content-moderation/terms',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const q = z
      .object({
        q: z.string().max(100).optional(),
        category: z.enum(CATEGORY_KEYS).optional(),
        language: z.enum(LANGUAGE_KEYS).optional(),
        matchType: z.enum(MATCH_KEYS).optional(),
        status: z.enum(['all', 'enabled', 'disabled']).default('all'),
        sort: z.enum(['az', 'newest', 'updated']).default('az'),
        page: z.coerce.number().int().min(1).max(10_000).default(1),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      })
      .parse(req.query);
    res.json({ ...(await listTerms(q)), canManage: can(req, MANAGE) });
  }),
);

contentModerationRouter.post(
  '/content-moderation/terms',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const input = z
      .object({
        term: termText,
        category: z.enum(CATEGORY_KEYS),
        language: z.enum(LANGUAGE_KEYS).default('BOTH'),
        matchType: z.enum(MATCH_KEYS).default('WORD'),
        enabled: z.boolean().default(true),
        reason: reason.optional(),
      })
      .strict()
      .parse(req.body);
    const { reason: why, ...term } = input;
    res.status(201).json(await createTerm(req, term, why ?? null));
  }),
);

contentModerationRouter.patch(
  '/content-moderation/terms/:id',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const input = z
      .object({
        term: termText.optional(),
        category: z.enum(CATEGORY_KEYS).optional(),
        language: z.enum(LANGUAGE_KEYS).optional(),
        matchType: z.enum(MATCH_KEYS).optional(),
        enabled: z.boolean().optional(),
        reason: reason.optional(),
        /** The version the editor was looking at; a newer one gives 409. */
        updatedAt: z.string().datetime().optional(),
      })
      .strict()
      .refine((v) => ['term', 'category', 'language', 'matchType', 'enabled'].some((k) => v[k as keyof typeof v] !== undefined), 'Nothing to change.')
      .parse(req.body);
    const { reason: why, updatedAt, ...patch } = input;
    const result = await updateTerm(req, String(req.params.id), patch, { reason: why ?? null, expectedUpdatedAt: updatedAt });
    res.json({ ...result.term, changed: result.changed });
  }),
);

contentModerationRouter.delete(
  '/content-moderation/terms/:id',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const input = z.object({ reason: reason.optional() }).strict().parse(req.body ?? {});
    await removeTerm(req, String(req.params.id), input.reason ?? null);
    res.status(204).end();
  }),
);

/**
 * The test box: checks a sentence as a new post would be checked, and can try
 * out a word before adding it. Nothing is saved or logged.
 */
contentModerationRouter.post(
  '/content-moderation/test',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const input = z
      .object({
        text: z.string().trim().min(1, 'Type a sentence to test.').max(5000, 'Keep the test under 5,000 characters.'),
        candidate: z
          .object({ term: termText, matchType: z.enum(MATCH_KEYS).default('WORD'), category: z.enum(CATEGORY_KEYS).default('OTHER') })
          .strict()
          .optional(),
      })
      .strict()
      .parse(req.body);
    res.json(await testSentence(input.text, input.candidate));
  }),
);

/* ------------------------------------------------------------------ */
/* Held posts — the review queue                                       */
/* ------------------------------------------------------------------ */

const DECIDE = 'reviews.edit';

const queueQuery = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'ALL']).default('PENDING'),
  surface: z.enum(HELD_SURFACES).optional(),
  category: z.enum(CATEGORY_KEYS).optional(),
  q: z.string().trim().max(80).optional().transform((v) => v || undefined),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** The queue: waiting posts first come, first served; filters by kind, category and author; counts for the badges. */
contentModerationRouter.get(
  '/content-moderation/holds',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const result = await listHeldPosts(queueQuery.parse(req.query));
    res.json({ ...result, canDecide: can(req, DECIDE), reasons: HELD_POST_REJECT_REASONS });
  }),
);

contentModerationRouter.get(
  '/content-moderation/holds/:id',
  route(async (req, res) => {
    assertPermission(req, 'reviews.view');
    const item = await heldPostForModerators(String(req.params.id));
    if (!item) throw ApiError.notFound('That held post no longer exists.');
    res.json({ ...item, canDecide: can(req, DECIDE), reasons: HELD_POST_REJECT_REASONS });
  }),
);

const note = z.string().trim().max(500).optional().transform((v) => v || null);

/**
 * Approve: the post is published now, under its author, with its usual side
 * effects. Refused (409) if someone else already decided it, or if the author
 * may no longer post there.
 */
contentModerationRouter.post(
  '/content-moderation/holds/:id/approve',
  route(async (req, res) => {
    assertPermission(req, DECIDE);
    const input = z.object({ note }).parse(req.body ?? {});
    const { hold, publishedId } = await approveHold(req, String(req.params.id), input.note);
    res.json({ ...(await heldPostForModerators(hold.id)), publishedId });
  }),
);

/** Reject: nothing is published. A reason from the list is required; the note stays internal. */
contentModerationRouter.post(
  '/content-moderation/holds/:id/reject',
  route(async (req, res) => {
    assertPermission(req, DECIDE);
    const input = z.object({ reason: z.enum(REJECT_REASON_KEYS, { errorMap: () => ({ message: 'Choose a reason.' }) }), note }).parse(req.body ?? {});
    const hold = await rejectHold(req, String(req.params.id), input.reason, input.note);
    res.json(await heldPostForModerators(hold.id));
  }),
);
