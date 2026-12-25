import { Router, type Request } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../../lib/http';
import { EVENT_STAYS_CANCELLED } from '../../services/eventGuard';
import { prisma } from '../../lib/prisma';
import { assertPermission, can } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { tellAuthorRecapHidden } from '../../services/recapNotices';
import { OPEN_STATUSES as OPEN_REPORT, assertSuspendableSubject, claimReport, readableDetails, suspendReportedMember, tellReporter, urgentReportIds } from '../../services/reports';
import { notify } from '../../services/notifications';
import { wordChecker } from '../../services/wordHighlights';
import { DELETED_PERSON, deletedAmong } from '../../services/deletedAccounts';
import { auditForReading } from '../../services/auditPrivacy';
import { recapHref } from '../../services/participantPrivacy';

/**
 * Admin → Review queue. One place for everything waiting on the team:
 * listings sent for review by the hosting builder (activities, events, trips),
 * open reports, place reviews, organiser applications and voting campaigns
 * that need an administrator's step. Nothing new is stored: each item is read
 * from the table that already holds it, and each decision is written back
 * there, logged in the audit trail (the moderation history) and told to the
 * host. Every action checks the permission for that kind of content, so a
 * team member cannot do here what they could not do elsewhere. Listings are
 * never deleted: "remove" archives them.
 */
export const moderationRouter = Router();

type Kind = 'ACTIVITY' | 'EVENT' | 'TRIP';
const MODULE: Record<Kind, string> = { ACTIVITY: 'activities', EVENT: 'events', TRIP: 'trips' };
const WORD: Record<Kind, string> = { ACTIVITY: 'activity', EVENT: 'event', TRIP: 'trip' };
const PATH: Record<Kind, string> = { ACTIVITY: '/activities/', EVENT: '/events/', TRIP: '/trips/' };
const LIMIT = 60;
/** Open reports per page of the review queue (Repair 3 correction 1): every open report is on some page. */
export const REPORT_PAGE = 60;

/* ---------------------------------- Read ---------------------------------- */

async function names(ids: (string | null | undefined)[]) {
  const clean = [...new Set(ids.filter((id): id is string => !!id))];
  if (!clean.length) return new Map<string, { id: string; name: string; username: string | null }>();
  const rows = await prisma.user.findMany({ where: { id: { in: clean } }, select: { id: true, name: true, username: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

async function pendingListings(req: Request) {
  const [activities, events, trips] = await Promise.all([
    can(req, 'activities.view')
      ? prisma.activity.findMany({ where: { status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'asc' }, take: LIMIT, select: { id: true, slug: true, title: true, coverImage: true, startsAt: true, updatedAt: true, organiserUserId: true, createdById: true, builderKey: true, price: true, currency: true, capacity: true, visibility: true, city: { select: { name: true } }, country: { select: { name: true } } } })
      : [],
    can(req, 'events.view')
      ? prisma.event.findMany({ where: { status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'asc' }, take: LIMIT, select: { id: true, slug: true, title: true, poster: true, startsAt: true, updatedAt: true, createdById: true, builderKey: true, visibility: true } })
      : [],
    can(req, 'trips.view')
      ? prisma.trip.findMany({ where: { status: 'PENDING_REVIEW' }, orderBy: { updatedAt: 'asc' }, take: LIMIT, select: { id: true, slug: true, title: true, heroImage: true, updatedAt: true, organizer: { select: { userId: true, companyName: true } } } })
      : [],
  ]);
  const people = await names([...activities.map((a) => a.organiserUserId ?? a.createdById), ...events.map((e) => e.createdById), ...trips.map((t) => t.organizer?.userId)]);
  const host = (id: string | null | undefined) => (id ? people.get(id) ?? null : null);
  return [
    ...activities.map((a) => ({ kind: 'ACTIVITY' as const, id: a.id, title: a.title, image: a.coverImage, url: `/activities/${a.slug}`, adminUrl: `/admin/r/activities/${a.id}`, startsAt: a.startsAt, waitingSince: a.updatedAt, host: host(a.organiserUserId ?? a.createdById), builderKey: a.builderKey, where: [a.city?.name, a.country?.name].filter(Boolean).join(', ') || null, paid: (a.price ?? 0) > 0, capacity: a.capacity, visibility: a.visibility })),
    ...events.map((e) => ({ kind: 'EVENT' as const, id: e.id, title: e.title, image: e.poster, url: `/events/${e.slug}`, adminUrl: `/admin/r/events/${e.id}`, startsAt: e.startsAt, waitingSince: e.updatedAt, host: host(e.createdById), builderKey: e.builderKey, where: null, paid: null, capacity: null, visibility: e.visibility })),
    ...trips.map((t) => ({ kind: 'TRIP' as const, id: t.id, title: t.title, image: t.heroImage || null, url: `/trips/${t.slug}`, adminUrl: `/admin/r/trips/${t.id}`, startsAt: null, waitingSince: t.updatedAt, host: host(t.organizer?.userId) ?? (t.organizer ? { id: '', name: t.organizer.companyName, username: null } : null), builderKey: null, where: null, paid: null, capacity: null, visibility: null })),
  ].sort((a, b) => +new Date(a.waitingSince) - +new Date(b.waitingSince));
}

/**
 * Places, stories and communities a report can hide (A-10): the item's own edit right is needed, and hiding
 * moves it to its existing ARCHIVED status (off every public list). The status before is kept in the audit
 * record, so Restore puts back exactly what was there. Hiding is always a staff choice, never automatic.
 */
const CONTENT = {
  PLACE: { module: 'places', word: 'place', url: (row: { slug: string }) => `/explore/${row.slug}`, admin: (row: { id: string }) => `/admin/r/places/${row.id}` },
  STORY: { module: 'stories', word: 'story', url: (row: { slug: string }) => `/stories/${row.slug}`, admin: (row: { id: string }) => `/admin/r/stories/${row.id}` },
  COMMUNITY: { module: 'communities', word: 'community', url: (row: { slug: string }) => `/experiences/communities/${row.slug}`, admin: (row: { id: string }) => `/admin/r/communities/${row.id}` },
} as const;
type ContentKind = keyof typeof CONTENT;
const HIDDEN = 'ARCHIVED';
const MESSAGE_TYPES = ['DIRECT_MESSAGE', 'DIRECT_CONVERSATION', 'MESSAGE'];

/**
 * A-10 (deferred from Repair 3, done in Repair 6): reported activity recaps and recap comments. Staff see what
 * was posted (a preview, so the report can be judged), and those who moderate recaps (reviews.edit plus
 * activities.edit or communities.edit, the same right that lets them hide a recap elsewhere) can hide it from
 * the report and put it back. A recap is hidden with its existing HIDDEN status; a comment is taken down
 * (deletedAt). Nothing is erased, and a comment its author or the recap's author removed is never put back.
 */
const RECAP_TYPES = ['RECAP', 'RECAP_COMMENT'];
const canModerateRecaps = (req: Request) => can(req, 'reviews.edit') && (can(req, 'activities.edit') || can(req, 'communities.edit'));
const HIDDEN_FROM_REPORT = 'Hidden from report';

/** The report's target for a recap or a recap comment: title, status, link, preview and the actions allowed. */
async function recapTargets(req: Request, rows: { targetType: string; targetId: string }[]) {
  const ids = (type: string) => rows.filter((r) => r.targetType === type).map((r) => r.targetId);
  const author = { select: { name: true, username: true, status: true } } as const;
  const activity = { select: { title: true, slug: true, visibility: true } } as const;
  const [recaps, comments] = await Promise.all([
    ids('RECAP').length ? prisma.activityRecap.findMany({ where: { id: { in: ids('RECAP') } }, select: { id: true, status: true, caption: true, media: true, author, activity } }) : [],
    ids('RECAP_COMMENT').length ? prisma.recapComment.findMany({ where: { id: { in: ids('RECAP_COMMENT') } }, select: { id: true, body: true, deletedAt: true, recapId: true, author, recap: { select: { status: true, activity } } } }) : [],
  ]);
  const lastHides = comments.length
    ? await prisma.auditLog.findMany({ where: { entityType: 'recap-comments', entityId: { in: comments.map((c) => c.id) }, action: 'moderation' }, orderBy: { createdAt: 'desc' }, select: { entityId: true, summary: true } })
    : [];
  const latest = new Map<string, string>();
  for (const a of lastHides) if (a.entityId && !latest.has(a.entityId)) latest.set(a.entityId, a.summary);
  // B9: a deleted account is not named in the queue; what it posted is still there to be judged.
  const who = (a: { name: string; username: string | null; status: string }) => (a.status === 'DELETED' ? DELETED_PERSON : a.username ? `@${a.username}` : a.name.split(' ')[0]);
  const media = (raw: string) => { try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter((m) => m && typeof m.url === 'string').slice(0, 10) : []; } catch { return []; } };
  const edit = canModerateRecaps(req);
  const out = new Map<string, Record<string, unknown>>();
  for (const r of recaps) {
    out.set(`RECAP:${r.id}`, { title: `Recap of ${r.activity.title}`, status: r.status, url: recapHref(r.id, r.activity), actionable: false, preview: { author: who(r.author), text: r.caption, media: media(r.media) }, canHide: edit && r.status === 'PUBLISHED', canRestore: edit && r.status === 'HIDDEN' });
  }
  for (const c of comments) {
    const hiddenHere = !!c.deletedAt && (latest.get(c.id) ?? '').startsWith(HIDDEN_FROM_REPORT);
    out.set(`RECAP_COMMENT:${c.id}`, { title: `Comment on a recap of ${c.recap.activity.title}`, status: c.deletedAt ? 'REMOVED' : 'PUBLISHED', url: recapHref(c.recapId, c.recap.activity), actionable: false, preview: { author: who(c.author), text: c.body, media: [] }, canHide: edit && !c.deletedAt, canRestore: edit && hiddenHere && c.recap.status === 'PUBLISHED' });
  }
  return out;
}

async function contentRows(kind: ContentKind, ids: string[]) {
  if (!ids.length) return [] as { id: string; title: string; slug: string; status: string }[];
  const select = { id: true, slug: true, status: true } as const;
  if (kind === 'PLACE') return (await prisma.place.findMany({ where: { id: { in: ids } }, select: { ...select, name: true } })).map((r) => ({ ...r, title: r.name }));
  if (kind === 'STORY') return prisma.story.findMany({ where: { id: { in: ids } }, select: { ...select, title: true } });
  return (await prisma.community.findMany({ where: { id: { in: ids } }, select: { ...select, name: true } })).map((r) => ({ ...r, title: r.name }));
}

/**
 * One page of open reports, urgent ones first (harassment, hate or violence, or a member under 18 involved),
 * then the rest; oldest first within each. Only for reviews.view: everyone else gets no reports and no counts.
 */
async function openReports(req: Request) {
  const pageSize = REPORT_PAGE;
  if (!can(req, 'reviews.view')) return { reports: [], paging: { page: 1, pageSize, pages: 1, total: 0, urgent: 0 } };
  const all = await prisma.report.findMany({ where: { status: { in: OPEN_REPORT } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, reason: true, reporterId: true, targetType: true, targetId: true } });
  const urgent = await urgentReportIds(all);
  const order = [...all.filter((r) => urgent.has(r.id)), ...all.filter((r) => !urgent.has(r.id))].map((r) => r.id);
  const pages = Math.max(1, Math.ceil(order.length / pageSize));
  const asked = Number.parseInt(String(req.query.reportPage ?? '1'), 10);
  const page = Math.min(pages, Math.max(1, Number.isFinite(asked) ? asked : 1));
  const pageIds = order.slice((page - 1) * pageSize, page * pageSize);
  const found = pageIds.length ? await prisma.report.findMany({ where: { id: { in: pageIds }, status: { in: OPEN_REPORT } } }) : [];
  const rows = pageIds.map((id) => found.find((r) => r.id === id)).filter((r): r is (typeof found)[number] => !!r);
  const paging = { page, pageSize, pages, total: order.length, urgent: urgent.size };
  const ids = (type: string) => rows.filter((r) => r.targetType === type).map((r) => r.targetId);
  const [people, activities, events, trips, places, stories, communities] = await Promise.all([
    names([...rows.map((r) => r.reporterId), ...ids('USER')]),
    prisma.activity.findMany({ where: { id: { in: ids('ACTIVITY') } }, select: { id: true, title: true, slug: true, status: true } }),
    prisma.event.findMany({ where: { id: { in: ids('EVENT') } }, select: { id: true, title: true, slug: true, status: true } }),
    prisma.trip.findMany({ where: { id: { in: ids('TRIP') } }, select: { id: true, title: true, slug: true, status: true } }),
    contentRows('PLACE', ids('PLACE')),
    contentRows('STORY', ids('STORY')),
    contentRows('COMMUNITY', ids('COMMUNITY')),
  ]);
  const content: Record<ContentKind, typeof places> = { PLACE: places, STORY: stories, COMMUNITY: communities };
  const recapTargetOf = await recapTargets(req, rows.filter((r) => RECAP_TYPES.includes(r.targetType)));
  const reports = rows.map((r) => {
    const listing = r.targetType === 'ACTIVITY' ? activities.find((a) => a.id === r.targetId) : r.targetType === 'EVENT' ? events.find((e) => e.id === r.targetId) : null;
    const trip = r.targetType === 'TRIP' ? trips.find((t) => t.id === r.targetId) : null;
    const kind = r.targetType in CONTENT ? (r.targetType as ContentKind) : null;
    const item = kind ? content[kind].find((c) => c.id === r.targetId) : null;
    const user = r.targetType === 'USER' ? people.get(r.targetId) ?? null : null;
    let target: Record<string, unknown> | null = null;
    if (listing) target = { title: listing.title, status: listing.status, url: `${PATH[r.targetType as Kind]}${listing.slug}`, actionable: true };
    else if (trip) target = { title: trip.title, status: trip.status, url: `${PATH.TRIP}${trip.slug}`, actionable: false };
    else if (kind && item) {
      const edit = can(req, `${CONTENT[kind].module}.edit`) && can(req, 'reviews.edit');
      target = { title: item.title, status: item.status, url: CONTENT[kind].url(item), adminUrl: CONTENT[kind].admin(item), actionable: false, canHide: edit && item.status !== HIDDEN, canRestore: edit && item.status === HIDDEN };
    } else if (user) target = { title: user.name, status: null, url: `/admin/members?id=${user.id}`, actionable: false, canSuspend: can(req, 'reviews.act_on_reports') || can(req, 'members.edit') };
    else if (RECAP_TYPES.includes(r.targetType)) target = recapTargetOf.get(`${r.targetType}:${r.targetId}`) ?? null;
    else if (MESSAGE_TYPES.includes(r.targetType)) target = { title: r.targetType === 'DIRECT_CONVERSATION' ? 'Private conversation' : 'Chat message', status: null, url: `/admin/messages?report=${r.id}`, actionable: false };
    return {
      id: r.id, reason: r.reason, details: readableDetails(r.details), status: r.status, createdAt: r.createdAt, targetType: r.targetType, targetId: r.targetId,
      // The reporter's name only for those who can act on the report (Repair 3, privacy).
      reporter: r.reporterId && can(req, 'reviews.edit') ? people.get(r.reporterId) ?? null : null,
      target,
      /** The item no longer exists (deleted since the report). */
      missing: !target && r.targetType !== 'USER' && !MESSAGE_TYPES.includes(r.targetType),
      urgent: urgent.has(r.id),
    };
  });
  return { reports, paging };
}

moderationRouter.get(
  '/moderation/queue',
  route(async (req, res) => {
    if (!['activities.view', 'events.view', 'trips.view', 'reviews.view', 'experiences.view', 'voting.view'].some((p) => can(req, p))) assertPermission(req, 'reviews.view');
    const [listings, { reports, paging: reportPaging }, placeReviews, applications, campaigns] = await Promise.all([
      pendingListings(req),
      openReports(req),
      can(req, 'reviews.view')
        ? prisma.placeReview.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: LIMIT, select: { id: true, rating: true, body: true, createdAt: true, place: { select: { name: true, slug: true } }, user: { select: { name: true } } } })
        : [],
      can(req, 'experiences.view')
        ? prisma.organiserApplication.findMany({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'MORE_INFO'] } }, orderBy: { createdAt: 'asc' }, take: LIMIT, select: { id: true, userId: true, legalName: true, city: true, country: true, categories: true, status: true, createdAt: true } }).then(async (rows) => {
            // B9: a deleted applicant is not named in the queue; the application is still there, to be closed.
            const deleted = await deletedAmong(rows.map((row) => row.userId));
            return rows.map(({ userId, ...row }) => ({ ...row, accountDeleted: deleted.has(userId), ...(deleted.has(userId) ? { legalName: DELETED_PERSON } : {}) }));
          })
        : [],
      can(req, 'voting.view') ? votingSteps() : [],
    ]);
    // Matched-word highlights for place reviews (read only: the human review is unchanged).
    const check = await wordChecker();
    const wordFilter = { on: check({}).on };
    res.json({
      listings,
      reports,
      reportPaging,
      placeReviews: placeReviews.map((r) => ({ ...r, wordCheck: check({ body: r.body }) })),
      wordFilter,
      applications: applications.map((a) => ({ ...a, categories: safeList(a.categories) })),
      campaigns,
      counts: { listings: listings.length, reports: reportPaging.total, placeReviews: placeReviews.length, applications: applications.length, campaigns: campaigns.length },
    });
  }),
);

/** Voting campaigns waiting for an administrator: drafts to check and publish, closed campaigns to verify or publish results for. */
async function votingSteps() {
  const rows = await prisma.votingCampaign.findMany({ where: { status: { in: ['DRAFT', 'CLOSED'] } }, orderBy: { updatedAt: 'asc' }, take: LIMIT, select: { id: true, title: true, coverImage: true, status: true, updatedAt: true } });
  if (!rows.length) return [];
  const audits = await prisma.votingAudit.findMany({ where: { campaignId: { in: rows.map((r) => r.id) }, action: { in: ['RESULTS_VERIFIED', 'RESULTS_PUBLISHED'] } }, select: { campaignId: true, action: true } });
  return rows.flatMap((r) => {
    const done = new Set(audits.filter((a) => a.campaignId === r.id).map((a) => a.action));
    if (r.status === 'CLOSED' && done.has('RESULTS_PUBLISHED')) return [];
    const step = r.status === 'DRAFT' ? 'Check and publish' : done.has('RESULTS_VERIFIED') ? 'Publish results' : 'Verify results';
    return [{ id: r.id, title: r.title, image: r.coverImage, status: r.status, step, waitingSince: r.updatedAt, adminUrl: `/admin/voting?id=${r.id}` }];
  });
}

function safeList(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/* --------------------------------- Decide --------------------------------- */

const ACTIONS = ['approve', 'reject', 'changes', 'suspend', 'restore', 'remove'] as const;
type Action = (typeof ACTIONS)[number];

/** Allowed starting states and the resulting state for each decision. */
const RULES: Record<Action, { from: string[]; to: string; permission: 'publish' | 'delete'; note: boolean }> = {
  approve: { from: ['PENDING_REVIEW'], to: 'PUBLISHED', permission: 'publish', note: false },
  reject: { from: ['PENDING_REVIEW'], to: 'REJECTED', permission: 'publish', note: true },
  changes: { from: ['PENDING_REVIEW'], to: 'DRAFT', permission: 'publish', note: true },
  suspend: { from: ['PUBLISHED', 'FULL', 'PAUSED', 'SOLD_OUT'], to: 'SUSPENDED', permission: 'publish', note: true },
  restore: { from: ['SUSPENDED'], to: 'PUBLISHED', permission: 'publish', note: false },
  remove: { from: ['PENDING_REVIEW', 'PUBLISHED', 'FULL', 'PAUSED', 'SOLD_OUT', 'SUSPENDED', 'REJECTED', 'DRAFT'], to: 'ARCHIVED', permission: 'delete', note: true },
};

const MESSAGE: Record<Action, (title: string, word: string) => { title: string; body: string }> = {
  approve: (t, w) => ({ title: `Your ${w} is live`, body: `${t} was approved and is now listed.` }),
  reject: (t, w) => ({ title: `Your ${w} was not approved`, body: `${t} was not approved.` }),
  changes: (t, w) => ({ title: `Changes needed on your ${w}`, body: `${t} needs a few changes before it can go live. It is back in your drafts.` }),
  suspend: (t, w) => ({ title: `Your ${w} was suspended`, body: `${t} is hidden while the team looks into it.` }),
  restore: (t, w) => ({ title: `Your ${w} is back`, body: `${t} is listed again.` }),
  remove: (t, w) => ({ title: `Your ${w} was removed`, body: `${t} was removed by the Enhakkore team.` }),
};

const decideSchema = z.object({ action: z.enum(ACTIONS), note: z.string().trim().max(2000).nullish() });

async function loadListing(kind: Kind, id: string) {
  if (kind === 'ACTIVITY') {
    const a = await prisma.activity.findUnique({ where: { id }, select: { id: true, title: true, slug: true, status: true, publishedAt: true, organiserUserId: true, createdById: true } });
    return a ? { ...a, owner: a.organiserUserId ?? a.createdById } : null;
  }
  if (kind === 'EVENT') {
    const e = await prisma.event.findUnique({ where: { id }, select: { id: true, title: true, slug: true, status: true, publishedAt: true, createdById: true, cancelledAt: true } });
    return e ? { ...e, owner: e.createdById } : null;
  }
  const t = await prisma.trip.findUnique({ where: { id }, select: { id: true, title: true, slug: true, status: true, publishedAt: true, organizer: { select: { userId: true } } } });
  return t ? { ...t, owner: t.organizer?.userId ?? null } : null;
}

/** Applies one decision to one listing. Exported for the report flow below. */
async function decide(req: Request, kind: Kind, id: string, action: Action, note: string | null) {
  const rule = RULES[action];
  assertPermission(req, `${MODULE[kind]}.${rule.permission}`);
  if (rule.note && !note) throw ApiError.unprocessable(action === 'changes' ? 'Say what needs to change. The host sees this note.' : 'Add a short reason. It is kept in the moderation history and shown to the host.');
  const listing = await loadListing(kind, id);
  if (!listing) throw ApiError.notFound(`That ${WORD[kind]} was not found.`);
  if (!rule.from.includes(listing.status)) throw ApiError.conflict(`This ${WORD[kind]} is ${listing.status.toLowerCase().replace(/_/g, ' ')} and cannot be ${action === 'changes' ? 'sent back for changes' : `${action}d`}. Refresh the queue.`, 'wrong_state');
  if ('cancelledAt' in listing && listing.cancelledAt && rule.to !== 'ARCHIVED') throw ApiError.unprocessable(EVENT_STAYS_CANCELLED, 'event_cancelled');
  const data: Record<string, unknown> = { status: rule.to };
  if (rule.to === 'PUBLISHED' && !listing.publishedAt) data.publishedAt = new Date();
  if (note) data.reviewNotes = note;
  else if (action === 'approve') data.reviewNotes = null;
  // Only change it if nobody else decided first.
  const where = { id: listing.id, status: listing.status };
  const changed =
    kind === 'ACTIVITY' ? await prisma.activity.updateMany({ where, data })
    : kind === 'EVENT' ? await prisma.event.updateMany({ where: { ...where, ...('cancelledAt' in listing ? { cancelledAt: listing.cancelledAt } : {}) }, data })
    : await prisma.trip.updateMany({ where, data });
  if (!changed.count) throw ApiError.conflict('Someone else decided this a moment ago. Refresh the queue.', 'wrong_state');
  await audit(req, {
    action: 'moderation',
    entityType: kind,
    entityId: listing.id,
    summary: `${listing.title}: ${action}${note ? ` — ${note}` : ''}`.slice(0, 500),
    before: { status: listing.status },
    after: { status: rule.to, note },
  });
  if (listing.owner) {
    const m = MESSAGE[action](listing.title, WORD[kind]);
    await notify({ userId: listing.owner, type: kind === 'TRIP' ? 'TRIP_STATUS' : 'HOSTED_ACTIVITY', title: m.title, body: note ? `${m.body} Note from the team: ${note}` : m.body, link: action === 'changes' || action === 'remove' || action === 'reject' ? '/host' : `${PATH[kind]}${listing.slug}`, entityId: listing.id }).catch(() => null);
  }
  return { id: listing.id, kind, status: rule.to };
}

moderationRouter.post(
  '/moderation/listings/:kind/:id',
  route(async (req, res) => {
    const kind = String(req.params.kind).toUpperCase() as Kind;
    if (!(kind in MODULE)) throw ApiError.badRequest('Unknown kind of listing.');
    const input = decideSchema.parse(req.body);
    res.json(await decide(req, kind, req.params.id, input.action, input.note || null));
  }),
);

/** Close a report, optionally acting on the listing it is about in the same step. */
moderationRouter.post(
  '/moderation/reports/:id',
  route(async (req, res) => {
    assertPermission(req, 'reviews.edit');
    const input = z.object({
      status: z.enum(['REVIEWING', 'RESOLVED', 'DISMISSED']),
      note: z.string().trim().max(2000).optional().or(z.literal('')),
      listingAction: z.enum(['suspend', 'remove']).optional(),
      /** A-8: suspend the member a report about a member is about (reviews.act_on_reports or members.edit). */
      memberAction: z.literal('suspend').optional(),
    }).parse(req.body);
    const report = await prisma.report.findUnique({ where: { id: req.params.id } });
    if (!report) throw ApiError.notFound('That report was not found.');
    if (['RESOLVED', 'DISMISSED'].includes(report.status)) throw ApiError.conflict('This report was already closed.', 'wrong_state');
    if (input.status !== 'REVIEWING' && !input.note) throw ApiError.unprocessable('Say what was done. It is kept in the moderation history.');
    let member: { id: string; name: string } | null = null;
    if (input.memberAction) {
      if (!can(req, 'reviews.act_on_reports')) assertPermission(req, 'members.edit');
      if (report.targetType !== 'USER') throw ApiError.badRequest('Only a report about a member can suspend that member.');
      if (input.status !== 'RESOLVED') throw ApiError.badRequest('A member is suspended only when the report is resolved.');
      if ((input.note ?? '').length < 10) throw ApiError.unprocessable('Give the reason for the suspension (at least a sentence).');
      member = await assertSuspendableSubject(req.auth!.id, report.targetId);
    }
    if (input.listingAction && report.targetType !== 'ACTIVITY' && report.targetType !== 'EVENT') throw ApiError.badRequest('Only activities and events can be suspended or removed from a report.');
    // Only one action applies: whoever moves the open report first.
    if (!(await claimReport(report.id, { status: input.status, resolution: input.note || report.resolution, handledById: req.auth!.id }))) throw ApiError.conflict('This report was already closed.', 'wrong_state');
    let listing: { status: string } | null = null;
    try {
      if (input.listingAction) listing = await decide(req, report.targetType as Kind, report.targetId, input.listingAction, input.note || null);
      if (member) await suspendReportedMember(req, member, input.note!, report.id);
    } catch (error) {
      await prisma.report.update({ where: { id: report.id }, data: { status: report.status, resolution: report.resolution, handledById: report.handledById } });
      throw error;
    }
    await audit(req, { action: 'moderation', entityType: 'REPORT', entityId: report.id, summary: `Report on ${report.targetType.toLowerCase()} (${report.reason}): ${input.status.toLowerCase()}${input.listingAction ? ` + ${input.listingAction}` : ''}${member ? ' + member suspended' : ''}${input.note ? ` — ${input.note}` : ''}`.slice(0, 500), before: { status: report.status }, after: { status: input.status } });
    if (input.status !== 'REVIEWING') await tellReporter(report);
    res.json({ id: report.id, status: input.status, listing, memberSuspended: !!member });
  }),
);

/**
 * A-10: hide a reported place, story or community, or restore it. Needs reviews.edit and the item's own edit
 * right, and a note. Hide works only from an open report; restore puts back the status recorded when it was
 * hidden from a report. Each change applies once (conditional update) and is audited. The report stays as it
 * is: closing it is a separate step.
 */
moderationRouter.post(
  '/moderation/reports/:id/content',
  route(async (req, res) => {
    assertPermission(req, 'reviews.edit');
    const input = z.object({ action: z.enum(['hide', 'restore']), note: z.string().trim().min(3, 'Say why. It is kept in the moderation history.').max(1000) }).parse(req.body);
    const report = await prisma.report.findUnique({ where: { id: req.params.id } });
    if (!report) throw ApiError.notFound('That report was not found.');
    if (RECAP_TYPES.includes(report.targetType)) return void res.json(await recapContent(req, report, input));
    if (!(report.targetType in CONTENT)) throw ApiError.badRequest('Only places, stories, communities, activity recaps and recap comments can be hidden from a report.');
    const kind = report.targetType as ContentKind;
    const spec = CONTENT[kind];
    assertPermission(req, `${spec.module}.edit`);
    const [item] = await contentRows(kind, [report.targetId]);
    if (!item) throw ApiError.notFound(`That ${spec.word} no longer exists.`);
    let from: string;
    let to: string;
    if (input.action === 'hide') {
      if (!OPEN_REPORT.includes(report.status)) throw ApiError.conflict('This report is closed. Open the item itself to change it.', 'wrong_state');
      if (item.status === HIDDEN) throw ApiError.conflict(`This ${spec.word} is already hidden.`, 'wrong_state');
      from = item.status;
      to = HIDDEN;
    } else {
      if (item.status !== HIDDEN) throw ApiError.conflict(`This ${spec.word} is not hidden.`, 'wrong_state');
      const hid = await prisma.auditLog.findFirst({ where: { entityType: spec.module, entityId: item.id, action: 'moderation', summary: { startsWith: 'Hidden from report' } }, orderBy: { createdAt: 'desc' } });
      const was = hid?.before ? (JSON.parse(hid.before) as { status?: string }).status : undefined;
      if (!was || was === HIDDEN) throw ApiError.conflict(`This ${spec.word} was not hidden from a report. Change it from its own page.`, 'wrong_state');
      from = HIDDEN;
      to = was;
    }
    const where = { id: item.id, status: from };
    const changed =
      kind === 'PLACE' ? await prisma.place.updateMany({ where, data: { status: to } })
      : kind === 'STORY' ? await prisma.story.updateMany({ where, data: { status: to } })
      : await prisma.community.updateMany({ where, data: { status: to } });
    if (!changed.count) throw ApiError.conflict('Someone else changed this a moment ago. Refresh the queue.', 'wrong_state');
    await audit(req, {
      action: 'moderation',
      entityType: spec.module,
      entityId: item.id,
      summary: `${input.action === 'hide' ? 'Hidden from report' : 'Restored after report'} ${report.id}: ${item.title} — ${input.note}`.slice(0, 500),
      before: { status: from },
      after: { status: to, reportId: report.id },
    });
    res.json({ id: item.id, kind, status: to });
  }),
);

/** Hide or put back a reported recap or recap comment (A-10). Same rules as above: once each, audited. */
async function recapContent(req: Request, report: { id: string; status: string; targetType: string; targetId: string }, input: { action: 'hide' | 'restore'; note: string }) {
  if (!can(req, 'activities.edit') && !can(req, 'communities.edit')) assertPermission(req, 'activities.edit');
  const record = (entityType: string, id: string, title: string, before: Record<string, unknown>, after: Record<string, unknown>) =>
    audit(req, {
      action: 'moderation',
      entityType,
      entityId: id,
      summary: `${input.action === 'hide' ? HIDDEN_FROM_REPORT : 'Restored after report'} ${report.id}: ${title} — ${input.note}`.slice(0, 500),
      before,
      after: { ...after, reportId: report.id },
    });
  if (input.action === 'hide' && !OPEN_REPORT.includes(report.status)) throw ApiError.conflict('This report is closed. Open the item itself to change it.', 'wrong_state');
  if (report.targetType === 'RECAP') {
    const recap = await prisma.activityRecap.findUnique({ where: { id: report.targetId }, select: { id: true, status: true, activity: { select: { title: true } } } });
    if (!recap) throw ApiError.notFound('That recap no longer exists.');
    if (recap.status === 'REMOVED') throw ApiError.conflict('Its author removed this recap.', 'wrong_state');
    const [from, to] = input.action === 'hide' ? ['PUBLISHED', 'HIDDEN'] : ['HIDDEN', 'PUBLISHED'];
    if (recap.status !== from) throw ApiError.conflict(input.action === 'hide' ? 'This recap is already hidden.' : 'This recap is not hidden.', 'wrong_state');
    const changed = await prisma.activityRecap.updateMany({ where: { id: recap.id, status: from }, data: { status: to } });
    if (!changed.count) throw ApiError.conflict('Someone else changed this a moment ago. Refresh the queue.', 'wrong_state');
    await record('activity-recaps', recap.id, `Recap of ${recap.activity.title}`, { status: from }, { status: to });
    if (to === 'HIDDEN') await tellAuthorRecapHidden(recap.id);
    return { id: recap.id, kind: 'RECAP', status: to };
  }
  const comment = await prisma.recapComment.findUnique({ where: { id: report.targetId }, select: { id: true, deletedAt: true, recap: { select: { status: true, activity: { select: { title: true } } } } } });
  if (!comment) throw ApiError.notFound('That comment no longer exists.');
  const title = `Comment on a recap of ${comment.recap.activity.title}`;
  if (input.action === 'hide') {
    if (comment.deletedAt) throw ApiError.conflict('This comment is already removed.', 'wrong_state');
    const changed = await prisma.recapComment.updateMany({ where: { id: comment.id, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!changed.count) throw ApiError.conflict('Someone else changed this a moment ago. Refresh the queue.', 'wrong_state');
    await record('recap-comments', comment.id, title, { status: 'PUBLISHED' }, { status: 'REMOVED' });
    return { id: comment.id, kind: 'RECAP_COMMENT', status: 'REMOVED' };
  }
  if (!comment.deletedAt) throw ApiError.conflict('This comment is not removed.', 'wrong_state');
  // Only a comment taken down from a report comes back; one its author or the recap's author removed stays removed.
  const last = await prisma.auditLog.findFirst({ where: { entityType: 'recap-comments', entityId: comment.id, action: 'moderation' }, orderBy: { createdAt: 'desc' }, select: { summary: true } });
  if (!last?.summary.startsWith(HIDDEN_FROM_REPORT)) throw ApiError.conflict('This comment was not taken down from a report, so it cannot be put back here.', 'wrong_state');
  if (comment.recap.status !== 'PUBLISHED') throw ApiError.conflict('The recap this comment is on is not published.', 'wrong_state');
  const changed = await prisma.recapComment.updateMany({ where: { id: comment.id, deletedAt: comment.deletedAt }, data: { deletedAt: null } });
  if (!changed.count) throw ApiError.conflict('Someone else changed this a moment ago. Refresh the queue.', 'wrong_state');
  await record('recap-comments', comment.id, title, { status: 'REMOVED' }, { status: 'PUBLISHED' });
  return { id: comment.id, kind: 'RECAP_COMMENT', status: 'PUBLISHED' };
}

/* --------------------------------- History -------------------------------- */

moderationRouter.get(
  '/moderation/history',
  route(async (req, res) => {
    if (!['activities.view', 'events.view', 'trips.view', 'reviews.view', 'experiences.view'].some((p) => can(req, p))) assertPermission(req, 'reviews.view');
    const kind = typeof req.query.kind === 'string' ? req.query.kind.toUpperCase() : '';
    const entityId = typeof req.query.id === 'string' ? req.query.id : undefined;
    const rows = await prisma.auditLog.findMany({
      where: {
        OR: [{ action: 'moderation' }, { action: 'organiser_application.review' }],
        ...(kind ? { entityType: kind === 'APPLICATION' ? 'OrganiserApplication' : kind } : {}),
        ...(entityId ? { entityId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, actorId: true, actorName: true, entityType: true, entityId: true, summary: true, createdAt: true },
    });
    // B12: the same reading filter as the audit log (deleted actors and applicants are not named).
    const read = await auditForReading(rows.map((row) => ({ ...row, ip: null, before: null, after: null })));
    res.json({ items: read.map(({ actorId: _a, ip: _i, before: _b, after: _f, ...r }) => ({ ...r, actorName: r.actorName?.replace(/\s*\([^)]*@[^)]*\)\s*$/, '') ?? 'System', entityType: r.entityType === 'OrganiserApplication' ? 'APPLICATION' : r.entityType })) });
  }),
);
