import { createHash } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { env } from '../env';
import { ApiError, route } from '../lib/http';
import { uniqueSlug } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { requireConfirmedEmail } from '../services/emailGate';
import { textContains } from '../lib/search';
import { actionLimiter } from '../middleware/rateLimits';
import { assertPermission, requireAuth, requirePermission } from '../middleware/auth';
import { audit } from '../services/audit';

/* ==========================================================================
   Voting (Explore → Events → Voting)
   --------------------------------------------------------------------------
   Campaigns are created only by authorised staff (permission voting.*).
   Every vote is checked on the server: signed in, campaign open, candidate
   active, member eligible, and the campaign's rule turned into a "slot key"
   that is unique per campaign — so the same allowed vote can never be stored
   twice, even when two requests arrive together. Counts are always computed
   from stored, counted votes; nothing sent by a browser is trusted. Votes are
   never deleted or edited: an authorised admin can only void one, with a
   reason, and every such change is written to the campaign's audit trail.
   Results follow the campaign's visibility setting, and published results
   come from the snapshot taken when an admin verified the count.
   ========================================================================== */

export const votingRouter = Router();
export const votingAdmin = Router();

const PHASES = ['UPCOMING', 'OPEN', 'PAUSED', 'CLOSED'] as const;
type Phase = (typeof PHASES)[number];
const PUBLIC_STATUSES = ['PUBLISHED', 'PAUSED', 'CLOSED'];

interface CampaignRow {
  status: string;
  opensAt: Date;
  closesAt: Date;
}
export function phaseOf(c: CampaignRow, now = new Date()): Phase {
  if (c.status === 'CLOSED' || c.status === 'ARCHIVED' || now >= c.closesAt) return 'CLOSED';
  if (c.status === 'PAUSED') return 'PAUSED';
  if (now < c.opensAt) return 'UPCOMING';
  return 'OPEN';
}

const RULE_TEXT: Record<string, (allowance: number, daily: boolean) => string> = {
  ONE_PER_ACCOUNT: () => 'One vote per account for the whole campaign.',
  ONE_PER_CANDIDATE: () => 'One vote for each candidate you support.',
  ALLOWANCE: (n, daily) => `Up to ${n} vote${n === 1 ? '' : 's'} ${daily ? 'each day' : 'in total'}, for any candidates.`,
};
const ruleText = (c: { voteRule: string; allowance: number; allowanceDaily: boolean }) => (RULE_TEXT[c.voteRule] ?? RULE_TEXT.ONE_PER_ACCOUNT)(c.allowance, c.allowanceDaily);

const DISCLAIMER = 'Votes are counted by Enhakkore under the organiser’s published rules. Results are not an official or legally binding election result unless the organiser’s authority says so.';

/** A hashed request fingerprint for fraud review — never the address itself. */
function fingerprint(req: Request): string {
  const basis = `${req.ip ?? ''}|${req.get('user-agent') ?? ''}`;
  return createHash('sha256').update(`${env.jwtSecret}:voting:${basis}`).digest('hex').slice(0, 32);
}

const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** Counted votes per candidate, straight from the vote records. */
async function liveCounts(campaignId: string) {
  const rows = await prisma.vote.groupBy({ by: ['candidateId'], where: { campaignId, status: 'COUNTED' }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.candidateId, r._count._all]));
}

interface Snapshot { counts: Record<string, number>; total: number; digest: string; at: string }
async function snapshotOf(campaignId: string): Promise<Snapshot> {
  const votes = await prisma.vote.findMany({ where: { campaignId, status: 'COUNTED' }, select: { id: true, candidateId: true }, orderBy: { id: 'asc' } });
  const counts: Record<string, number> = {};
  for (const v of votes) counts[v.candidateId] = (counts[v.candidateId] ?? 0) + 1;
  const digest = createHash('sha256').update(votes.map((v) => `${v.id}:${v.candidateId}`).join('\n')).digest('hex');
  return { counts, total: votes.length, digest, at: new Date().toISOString() };
}
async function latest(campaignId: string, action: string) {
  const row = await prisma.votingAudit.findFirst({ where: { campaignId, action }, orderBy: { createdAt: 'desc' } });
  return row ? (JSON.parse(row.detail) as Snapshot & { by?: string }) : null;
}
async function log(campaignId: string, actorId: string | null, action: string, detail: unknown = {}) {
  await prisma.votingAudit.create({ data: { campaignId, actorId, action, detail: JSON.stringify(detail) } });
}

/**
 * What the public may see of the results right now:
 * - published results (from the verified snapshot) whenever they exist;
 * - LIVE: provisional totals while voting runs;
 * - HIDDEN_UNTIL_CLOSE: provisional totals once voting has closed;
 * - AFTER_VERIFICATION: nothing until published.
 */
async function publicResults(c: { id: string; resultsVisibility: string; resultsPublishedAt: Date | null; status: string; opensAt: Date; closesAt: Date }) {
  if (c.resultsPublishedAt) {
    const snap = await latest(c.id, 'RESULTS_PUBLISHED');
    if (snap) return { state: 'FINAL' as const, counts: snap.counts, total: snap.total, publishedAt: c.resultsPublishedAt.toISOString() };
  }
  const phase = phaseOf(c);
  const show = c.resultsVisibility === 'LIVE' ? phase !== 'UPCOMING' : c.resultsVisibility === 'HIDDEN_UNTIL_CLOSE' ? phase === 'CLOSED' : false;
  if (!show) return { state: 'HIDDEN' as const, reason: c.resultsVisibility === 'AFTER_VERIFICATION' ? 'Results are shown once the count has been verified and published.' : 'Results are shown when voting closes.' };
  const counts = Object.fromEntries(await liveCounts(c.id));
  return { state: 'PROVISIONAL' as const, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

/* ------------------------------- Public reads ------------------------------- */

const cardSelect = {
  id: true, slug: true, title: true, summary: true, coverImage: true, organiserName: true, category: true, status: true, opensAt: true, closesAt: true, featured: true,
  country: { select: { code: true, name: true } },
  _count: { select: { candidates: { where: { status: 'ACTIVE' } } } },
} as const;

function card(c: { id: string; slug: string; title: string; summary: string | null; coverImage: string | null; organiserName: string; category: string; status: string; opensAt: Date; closesAt: Date; featured: boolean; country: { code: string; name: string } | null; _count: { candidates: number } }) {
  return {
    id: c.id, slug: c.slug, title: c.title, summary: c.summary, coverImage: c.coverImage, organiserName: c.organiserName, category: c.category, featured: c.featured,
    country: c.country, opensAt: c.opensAt.toISOString(), closesAt: c.closesAt.toISOString(), phase: phaseOf(c), candidates: c._count.candidates,
  };
}

votingRouter.get(
  '/',
  route(async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 80);
    const country = String(req.query.country ?? '').trim().toUpperCase();
    const category = String(req.query.category ?? '').trim();
    const now = new Date();
    const where = {
      status: { in: PUBLIC_STATUSES },
      ...(category ? { category } : {}),
      AND: [
        // A country shows its own campaigns plus worldwide ones (no country set).
        ...(/^[A-Z]{2}$/.test(country) ? [{ OR: [{ country: { code: country } }, { countryId: null }] }] : []),
        ...(q ? [{ OR: [{ title: textContains(q) }, { organiserName: textContains(q) }, { candidates: { some: { status: 'ACTIVE', OR: [{ name: textContains(q) }, { number: q }] } } }] }] : []),
      ],
    };
    const rows = await prisma.votingCampaign.findMany({ where, select: cardSelect, orderBy: [{ featured: 'desc' }, { closesAt: 'asc' }], take: 120 });
    const items = rows.map(card);
    const soon = now.getTime() + 3 * 86_400_000;
    const categories = await prisma.votingCampaign.groupBy({ by: ['category'], where: { status: { in: PUBLIC_STATUSES } }, _count: { _all: true } });
    res.json({
      featured: items.filter((c) => c.featured && c.phase !== 'CLOSED').slice(0, 6),
      open: items.filter((c) => c.phase === 'OPEN' || c.phase === 'PAUSED'),
      closingSoon: items.filter((c) => c.phase === 'OPEN' && new Date(c.closesAt).getTime() <= soon),
      upcoming: items.filter((c) => c.phase === 'UPCOMING'),
      completed: items.filter((c) => c.phase === 'CLOSED').sort((a, b) => b.closesAt.localeCompare(a.closesAt)),
      categories: categories.map((c) => ({ key: c.category, count: c._count._all })).sort((a, b) => a.key.localeCompare(b.key)),
      total: items.length,
    });
  }),
);

async function viewerState(c: { id: string; voteRule: string; allowance: number; allowanceDaily: boolean; eligibleCountryId: string | null; minAge: number | null }, userId: string | undefined) {
  if (!userId) return null;
  const [user, mine] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { status: true, country: true, dateOfBirth: true } }),
    prisma.vote.findMany({ where: { campaignId: c.id, userId }, select: { candidateId: true, createdAt: true, status: true } }),
  ]);
  const problem = user ? await eligibilityProblem(c, user) : 'Sign in to vote.';
  const today = utcDay();
  const used = c.voteRule === 'ALLOWANCE' && c.allowanceDaily ? mine.filter((v) => utcDay(v.createdAt) === today).length : mine.length;
  const remaining = c.voteRule === 'ONE_PER_ACCOUNT' ? Math.max(0, 1 - mine.length) : c.voteRule === 'ALLOWANCE' ? Math.max(0, c.allowance - used) : null;
  return { eligible: !problem, problem, votedFor: [...new Set(mine.map((v) => v.candidateId))], votesCast: mine.length, remaining };
}

async function eligibilityProblem(c: { eligibleCountryId: string | null; minAge: number | null }, user: { status: string; country: string | null; dateOfBirth: Date | null }): Promise<string | null> {
  if (user.status !== 'ACTIVE') return 'Your account cannot vote right now.';
  if (c.eligibleCountryId) {
    const country = await prisma.country.findUnique({ where: { id: c.eligibleCountryId }, select: { name: true, code: true } });
    if (country && user.country !== country.name && user.country !== country.code) return `Only members in ${country.name} can vote in this campaign. Your profile country decides this.`;
  }
  if (c.minAge) {
    if (!user.dateOfBirth) return `Add your date of birth to your profile — voters must be ${c.minAge} or older.`;
    const age = (Date.now() - user.dateOfBirth.getTime()) / (365.25 * 86_400_000);
    if (age < c.minAge) return `Voters must be ${c.minAge} or older.`;
  }
  return null;
}

votingRouter.get(
  '/:slug',
  route(async (req, res) => {
    const c = await prisma.votingCampaign.findUnique({
      where: { slug: String(req.params.slug) },
      include: {
        country: { select: { code: true, name: true } },
        candidates: { where: { status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { number: 'asc' }], select: { id: true, number: true, name: true, photo: true, bio: true, category: true, details: true } },
      },
    });
    if (!c || !PUBLIC_STATUSES.includes(c.status)) throw ApiError.notFound('This campaign is not available.');
    const eligibleCountry = c.eligibleCountryId ? await prisma.country.findUnique({ where: { id: c.eligibleCountryId }, select: { name: true } }) : null;
    const [results, viewer] = await Promise.all([publicResults(c), viewerState(c, req.auth?.id)]);
    res.json({
      campaign: {
        id: c.id, slug: c.slug, title: c.title, summary: c.summary, description: c.description, rules: c.rules, coverImage: c.coverImage, organiserName: c.organiserName,
        category: c.category, country: c.country, opensAt: c.opensAt.toISOString(), closesAt: c.closesAt.toISOString(), phase: phaseOf(c),
        voteRule: c.voteRule, allowance: c.allowance, allowanceDaily: c.allowanceDaily, ruleText: ruleText(c),
        eligibility: [eligibleCountry ? `Members in ${eligibleCountry.name}` : 'Members in any country', c.minAge ? `${c.minAge} or older` : null, 'A signed-in Enhakkore account'].filter(Boolean),
        resultsVisibility: c.resultsVisibility, disclaimer: DISCLAIMER,
      },
      candidates: c.candidates.map((x) => ({ ...x, details: safeJson(x.details) })),
      results,
      viewer,
    });
  }),
);

function safeJson(raw: string): Record<string, string> {
  try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}

/* ---------------------------------- Voting ---------------------------------- */

const voteLimiter = actionLimiter(60_000, 20, 'Too many votes in a short time. Wait a minute and try again.');

votingRouter.post(
  '/:slug/vote',
  requireAuth,
  requireConfirmedEmail,
  voteLimiter,
  route(async (req, res) => {
    const { candidateId } = z.object({ candidateId: z.string().min(1).max(40) }).parse(req.body);
    const userId = req.auth!.id;
    const c = await prisma.votingCampaign.findUnique({ where: { slug: String(req.params.slug) } });
    if (!c || !PUBLIC_STATUSES.includes(c.status)) throw ApiError.notFound('This campaign is not available.');
    const phase = phaseOf(c);
    if (phase === 'UPCOMING') throw ApiError.conflict(`Voting opens on ${c.opensAt.toUTCString()}.`, 'not_open');
    if (phase === 'PAUSED') throw ApiError.conflict('Voting is paused by the organiser. Try again later.', 'paused');
    if (phase === 'CLOSED') throw ApiError.conflict('Voting has closed.', 'closed');
    const candidate = await prisma.votingCandidate.findFirst({ where: { id: candidateId, campaignId: c.id, status: 'ACTIVE' }, select: { id: true, name: true, number: true } });
    if (!candidate) throw ApiError.badRequest('This candidate is not in the running.');
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, country: true, dateOfBirth: true } });
    const problem = user ? await eligibilityProblem(c, user) : 'Sign in to vote.';
    if (problem) throw ApiError.forbidden(problem);

    const ipHash = fingerprint(req);
    const store = (slotKey: string) => prisma.vote.create({ data: { campaignId: c.id, candidateId: candidate.id, userId, slotKey, ipHash }, select: { id: true, createdAt: true } });
    const taken = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

    let vote: { id: string; createdAt: Date } | null = null;
    if (c.voteRule === 'ALLOWANCE') {
      const prefix = c.allowanceDaily ? `u:${userId}:d:${utcDay()}` : `u:${userId}`;
      // Try the free slots in order; a slot already taken (even by a request a moment ago) is skipped.
      const used = new Set((await prisma.vote.findMany({ where: { campaignId: c.id, userId, slotKey: { startsWith: `${prefix}:n:` } }, select: { slotKey: true } })).map((v) => v.slotKey));
      for (let n = 0; n < c.allowance && !vote; n += 1) {
        const key = `${prefix}:n:${n}`;
        if (used.has(key)) continue;
        try { vote = await store(key); } catch (e) { if (!taken(e)) throw e; }
      }
      if (!vote) throw ApiError.conflict(c.allowanceDaily ? 'You have used all your votes for today.' : 'You have used all your votes in this campaign.', 'no_votes_left');
    } else {
      const key = c.voteRule === 'ONE_PER_CANDIDATE' ? `u:${userId}:c:${candidate.id}` : `u:${userId}`;
      const already = () => ApiError.conflict(c.voteRule === 'ONE_PER_CANDIDATE' ? 'You have already voted for this candidate.' : 'You have already voted in this campaign.', 'already_voted');
      if (await prisma.vote.findUnique({ where: { campaignId_slotKey: { campaignId: c.id, slotKey: key } }, select: { id: true } })) throw already();
      try { vote = await store(key); } catch (e) {
        if (!taken(e)) throw e;
        throw ApiError.conflict(c.voteRule === 'ONE_PER_CANDIDATE' ? 'You have already voted for this candidate.' : 'You have already voted in this campaign.', 'already_voted');
      }
    }
    const viewer = await viewerState(c, userId);
    res.status(201).json({ ok: true, voteId: vote.id, candidate: { id: candidate.id, name: candidate.name, number: candidate.number }, at: vote.createdAt.toISOString(), message: 'Your vote has been successfully submitted.', viewer });
  }),
);

/* ================================ Administration ================================ */

const campaignInput = z.object({
  title: z.string().trim().min(4).max(160),
  summary: z.string().trim().max(300).optional().default(''),
  description: z.string().trim().min(20).max(8000),
  rules: z.string().trim().min(10).max(8000),
  coverImage: z.string().trim().max(500).optional().default(''),
  organiserName: z.string().trim().min(2).max(160),
  countryId: z.string().max(40).optional().default(''),
  category: z.string().trim().min(2).max(60).default('Awards'),
  opensAt: z.coerce.date(),
  closesAt: z.coerce.date(),
  voteRule: z.enum(['ONE_PER_ACCOUNT', 'ONE_PER_CANDIDATE', 'ALLOWANCE']),
  allowance: z.coerce.number().int().min(1).max(100).default(1),
  allowanceDaily: z.boolean().default(false),
  eligibleCountryId: z.string().max(40).optional().default(''),
  minAge: z.coerce.number().int().min(13).max(100).nullable().optional(),
  resultsVisibility: z.enum(['HIDDEN_UNTIL_CLOSE', 'LIVE', 'AFTER_VERIFICATION']),
  featured: z.boolean().default(false),
});
const RULE_FIELDS = ['voteRule', 'allowance', 'allowanceDaily', 'eligibleCountryId', 'minAge'] as const;

const candidateInput = z.object({
  number: z.string().trim().min(1).max(12),
  name: z.string().trim().min(2).max(120),
  photo: z.string().trim().max(500).optional().default(''),
  bio: z.string().trim().max(2000).optional().default(''),
  category: z.string().trim().max(80).optional().default(''),
  details: z.record(z.string().max(60), z.string().max(300)).optional().default({}),
  sortOrder: z.coerce.number().int().min(0).max(10000).default(100),
});

async function campaignOr404(id: string) {
  const c = await prisma.votingCampaign.findUnique({ where: { id } });
  if (!c) throw ApiError.notFound('Campaign not found.');
  return c;
}

votingAdmin.get(
  '/voting',
  requirePermission('voting.view'),
  route(async (_req, res) => {
    const rows = await prisma.votingCampaign.findMany({ orderBy: [{ createdAt: 'desc' }], include: { country: { select: { name: true, code: true } }, _count: { select: { candidates: true, votes: true } } } });
    res.json({ items: rows.map((c) => ({ id: c.id, slug: c.slug, title: c.title, coverImage: c.coverImage, organiserName: c.organiserName, category: c.category, status: c.status, phase: phaseOf(c), opensAt: c.opensAt, closesAt: c.closesAt, country: c.country, candidates: c._count.candidates, votes: c._count.votes, verifiedAt: c.verifiedAt, resultsPublishedAt: c.resultsPublishedAt, featured: c.featured })) });
  }),
);

votingAdmin.get(
  '/voting/:id',
  requirePermission('voting.view'),
  route(async (req, res) => {
    const c = await prisma.votingCampaign.findUnique({ where: { id: String(req.params.id) }, include: { candidates: { orderBy: [{ sortOrder: 'asc' }, { number: 'asc' }] } } });
    if (!c) throw ApiError.notFound('Campaign not found.');
    const [counts, voided, voters, verified, published, auditRows] = await Promise.all([
      liveCounts(c.id),
      prisma.vote.count({ where: { campaignId: c.id, status: 'VOIDED' } }),
      prisma.vote.groupBy({ by: ['userId'], where: { campaignId: c.id } }).then((r) => r.length),
      latest(c.id, 'RESULTS_VERIFIED'),
      latest(c.id, 'RESULTS_PUBLISHED'),
      prisma.votingAudit.findMany({ where: { campaignId: c.id }, orderBy: { createdAt: 'desc' }, take: 80 }),
    ]);
    const actorIds = [...new Set(auditRows.map((a) => a.actorId).filter(Boolean))] as string[];
    const actors = new Map((await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const current = verified ? await snapshotOf(c.id) : null;
    res.json({
      campaign: { ...c, phase: phaseOf(c), candidates: undefined },
      candidates: c.candidates.map((x) => ({ ...x, details: safeJson(x.details), votes: counts.get(x.id) ?? 0 })),
      totals: { counted: [...counts.values()].reduce((a, b) => a + b, 0), voided, voters },
      verified, published,
      changedSinceVerified: !!(verified && current && current.digest !== verified.digest),
      audit: auditRows.map((a) => ({ id: a.id, action: a.action, at: a.createdAt, by: a.actorId ? actors.get(a.actorId) ?? 'Staff' : 'System', detail: safeJsonAny(a.detail) })),
    });
  }),
);
function safeJsonAny(raw: string): unknown { try { return JSON.parse(raw); } catch { return {}; } }

votingAdmin.post(
  '/voting',
  requirePermission('voting.create'),
  route(async (req, res) => {
    const input = campaignInput.parse(req.body);
    if (input.closesAt <= input.opensAt) throw ApiError.unprocessable('The closing time must be after the opening time.');
    if (input.voteRule !== 'ALLOWANCE') { input.allowance = 1; input.allowanceDaily = false; }
    const c = await prisma.votingCampaign.create({
      data: { ...input, slug: uniqueSlug(input.title), summary: input.summary || null, coverImage: input.coverImage || null, countryId: input.countryId || null, eligibleCountryId: input.eligibleCountryId || null, minAge: input.minAge ?? null, status: 'DRAFT', createdById: req.auth!.id },
    });
    await log(c.id, req.auth!.id, 'CAMPAIGN_CREATED', { title: c.title });
    await audit(req, { action: 'voting.create', entityType: 'VotingCampaign', entityId: c.id, summary: `Created voting campaign “${c.title}”` });
    res.status(201).json({ id: c.id, slug: c.slug });
  }),
);

votingAdmin.patch(
  '/voting/:id',
  requirePermission('voting.edit'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    if (c.status === 'ARCHIVED') throw ApiError.conflict('Archived campaigns cannot be edited.');
    const input = campaignInput.parse(req.body);
    if (input.closesAt <= input.opensAt) throw ApiError.unprocessable('The closing time must be after the opening time.');
    if (input.voteRule !== 'ALLOWANCE') { input.allowance = 1; input.allowanceDaily = false; }
    const next = { ...input, summary: input.summary || null, coverImage: input.coverImage || null, countryId: input.countryId || null, eligibleCountryId: input.eligibleCountryId || null, minAge: input.minAge ?? null };
    const votes = await prisma.vote.count({ where: { campaignId: c.id } });
    if (votes > 0) {
      const changed = RULE_FIELDS.filter((k) => (next[k] ?? null) !== (c[k] ?? null));
      if (changed.length) throw ApiError.conflict('Voting rules and eligibility cannot change after votes have been cast.', 'rules_locked');
      if (next.opensAt.getTime() !== c.opensAt.getTime() && next.opensAt > new Date()) throw ApiError.conflict('The opening time cannot move into the future after votes have been cast.');
    }
    if (c.resultsPublishedAt && next.closesAt.getTime() !== c.closesAt.getTime()) throw ApiError.conflict('Results are published — the closing time is final.');
    const before = Object.fromEntries(Object.keys(next).map((k) => [k, (c as Record<string, unknown>)[k]]));
    await prisma.votingCampaign.update({ where: { id: c.id }, data: next });
    const diff = Object.fromEntries(Object.entries(next).filter(([k, v]) => String(before[k] ?? '') !== String(v ?? '')).map(([k, v]) => [k, { from: before[k], to: v }]));
    await log(c.id, req.auth!.id, 'CAMPAIGN_EDITED', diff);
    res.json({ ok: true });
  }),
);

const TRANSITIONS: Record<string, { from: string[]; to: string; permission: string }> = {
  publish: { from: ['DRAFT'], to: 'PUBLISHED', permission: 'voting.publish' },
  pause: { from: ['PUBLISHED'], to: 'PAUSED', permission: 'voting.edit' },
  resume: { from: ['PAUSED'], to: 'PUBLISHED', permission: 'voting.edit' },
  close: { from: ['PUBLISHED', 'PAUSED'], to: 'CLOSED', permission: 'voting.edit' },
  archive: { from: ['DRAFT', 'CLOSED'], to: 'ARCHIVED', permission: 'voting.delete' },
};

votingAdmin.post(
  '/voting/:id/status',
  requirePermission('voting.view'),
  route(async (req, res) => {
    const { action, reason } = z.object({ action: z.enum(['publish', 'pause', 'resume', 'close', 'archive']), reason: z.string().trim().max(500).optional().default('') }).parse(req.body);
    const t = TRANSITIONS[action];
    assertPermission(req, t.permission);
    const c = await campaignOr404(String(req.params.id));
    if (!t.from.includes(c.status)) throw ApiError.conflict(`A ${c.status.toLowerCase()} campaign cannot be ${action === 'close' ? 'closed' : `${action}d`}.`);
    if (action === 'publish') {
      const active = await prisma.votingCandidate.count({ where: { campaignId: c.id, status: 'ACTIVE' } });
      if (active < 2) throw ApiError.unprocessable('Add at least two candidates before publishing.');
      if (c.closesAt <= new Date()) throw ApiError.unprocessable('The closing time has passed. Change it before publishing.');
    }
    const data: { status: string; closesAt?: Date } = { status: t.to };
    // Closing early ends voting now; the original closing time is kept in the audit trail.
    if (action === 'close' && c.closesAt > new Date()) data.closesAt = new Date();
    await prisma.votingCampaign.update({ where: { id: c.id }, data });
    await log(c.id, req.auth!.id, `STATUS_${t.to}`, { from: c.status, to: t.to, reason: reason || undefined, ...(data.closesAt ? { originalClosesAt: c.closesAt.toISOString() } : {}) });
    await audit(req, { action: `voting.${action}`, entityType: 'VotingCampaign', entityId: c.id, summary: `${action} voting campaign “${c.title}”` });
    res.json({ ok: true, status: t.to });
  }),
);

votingAdmin.post(
  '/voting/:id/candidates',
  requirePermission('voting.edit'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    if (phaseOf(c) === 'CLOSED') throw ApiError.conflict('Voting has closed — candidates cannot be added.');
    const input = candidateInput.parse(req.body);
    const clash = await prisma.votingCandidate.findFirst({ where: { campaignId: c.id, number: input.number } });
    if (clash) throw ApiError.conflict(`Number ${input.number} is already used by ${clash.name}.`);
    const row = await prisma.votingCandidate.create({ data: { ...input, campaignId: c.id, photo: input.photo || null, bio: input.bio || null, category: input.category || null, details: JSON.stringify(input.details) } });
    await log(c.id, req.auth!.id, 'CANDIDATE_ADDED', { candidateId: row.id, number: row.number, name: row.name });
    res.status(201).json({ id: row.id });
  }),
);

votingAdmin.patch(
  '/voting/:id/candidates/:candidateId',
  requirePermission('voting.edit'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    const cand = await prisma.votingCandidate.findFirst({ where: { id: String(req.params.candidateId), campaignId: c.id } });
    if (!cand) throw ApiError.notFound('Candidate not found.');
    const input = candidateInput.parse(req.body);
    if (input.number !== cand.number) {
      const votes = await prisma.vote.count({ where: { candidateId: cand.id } });
      if (votes) throw ApiError.conflict('The candidate number cannot change after votes have been cast.');
      const clash = await prisma.votingCandidate.findFirst({ where: { campaignId: c.id, number: input.number, id: { not: cand.id } } });
      if (clash) throw ApiError.conflict(`Number ${input.number} is already used by ${clash.name}.`);
    }
    await prisma.votingCandidate.update({ where: { id: cand.id }, data: { ...input, photo: input.photo || null, bio: input.bio || null, category: input.category || null, details: JSON.stringify(input.details) } });
    await log(c.id, req.auth!.id, 'CANDIDATE_EDITED', { candidateId: cand.id, number: input.number, name: input.name });
    res.json({ ok: true });
  }),
);

/** Withdraw keeps the candidate and their votes on record; only a candidate with no votes can be removed. */
votingAdmin.post(
  '/voting/:id/candidates/:candidateId/:action',
  requirePermission('voting.edit'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    const cand = await prisma.votingCandidate.findFirst({ where: { id: String(req.params.candidateId), campaignId: c.id } });
    if (!cand) throw ApiError.notFound('Candidate not found.');
    const { reason } = z.object({ reason: z.string().trim().max(500).optional().default('') }).parse(req.body ?? {});
    const action = String(req.params.action);
    if (!['withdraw', 'restore', 'remove'].includes(action)) throw ApiError.notFound('Unknown action.');
    if (action === 'remove') {
      const votes = await prisma.vote.count({ where: { candidateId: cand.id } });
      if (votes) throw ApiError.conflict('This candidate has votes — withdraw them instead. Votes are never deleted.');
      await prisma.votingCandidate.delete({ where: { id: cand.id } });
    } else {
      if (c.resultsPublishedAt) throw ApiError.conflict('Results are published — candidates can no longer change.');
      await prisma.votingCandidate.update({ where: { id: cand.id }, data: { status: action === 'withdraw' ? 'WITHDRAWN' : 'ACTIVE' } });
    }
    await log(c.id, req.auth!.id, { withdraw: 'CANDIDATE_WITHDRAWN', restore: 'CANDIDATE_RESTORED', remove: 'CANDIDATE_REMOVED' }[action]!, { candidateId: cand.id, number: cand.number, name: cand.name, reason: reason || undefined });
    res.json({ ok: true });
  }),
);

/**
 * Patterns worth a closer look. Nothing is voided automatically: an admin
 * reviews and decides, and every void is recorded with a reason.
 */
votingAdmin.get(
  '/voting/:id/suspicious',
  requirePermission('voting.view'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    const sharedDevice = await prisma.vote.groupBy({ by: ['ipHash'], where: { campaignId: c.id, status: 'COUNTED', ipHash: { not: null } }, _count: { _all: true }, having: { ipHash: { _count: { gt: 5 } } }, orderBy: { _count: { ipHash: 'desc' } }, take: 20 });
    const groups = await Promise.all(sharedDevice.map(async (g) => {
      const votes = await prisma.vote.findMany({ where: { campaignId: c.id, ipHash: g.ipHash, status: 'COUNTED' }, select: { id: true, userId: true, candidateId: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 200 });
      const accounts = new Set(votes.map((v) => v.userId)).size;
      return { kind: 'SHARED_DEVICE', fingerprint: g.ipHash!.slice(0, 8), votes: g._count._all, accounts, voteIds: votes.map((v) => v.id), first: votes[0]?.createdAt, last: votes[votes.length - 1]?.createdAt };
    }));
    // New accounts that voted within a day of signing up.
    const firstVotes = await prisma.vote.groupBy({ by: ['userId'], where: { campaignId: c.id, status: 'COUNTED' }, _min: { createdAt: true } });
    const joined = new Map((await prisma.user.findMany({ where: { id: { in: firstVotes.map((v) => v.userId) } }, select: { id: true, createdAt: true } })).map((u) => [u.id, u.createdAt]));
    const fresh = firstVotes.filter((v) => { const j = joined.get(v.userId); return j && v._min.createdAt && v._min.createdAt.getTime() - j.getTime() < 86_400_000; });
    res.json({ groups: groups.filter((g) => g.accounts > 1 || g.votes > 20), newAccountVoters: fresh.length, note: 'Shared networks (schools, offices, mobile carriers) can look like one device. Review before voiding.' });
  }),
);

votingAdmin.post(
  '/voting/:id/votes/void',
  requirePermission('voting.edit'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    if (c.resultsPublishedAt) throw ApiError.conflict('Results are published — votes can no longer be changed.');
    const { voteIds, reason } = z.object({ voteIds: z.array(z.string().min(1)).min(1).max(500), reason: z.string().trim().min(10, 'Give a clear reason (at least 10 characters).').max(500) }).parse(req.body);
    const now = new Date();
    const result = await prisma.vote.updateMany({ where: { id: { in: voteIds }, campaignId: c.id, status: 'COUNTED' }, data: { status: 'VOIDED', voidReason: reason, voidedById: req.auth!.id, voidedAt: now } });
    await log(c.id, req.auth!.id, 'VOTES_VOIDED', { count: result.count, voteIds, reason });
    await audit(req, { action: 'voting.void', entityType: 'VotingCampaign', entityId: c.id, summary: `Voided ${result.count} vote(s) in “${c.title}”: ${reason}`, sensitive: true });
    res.json({ voided: result.count });
  }),
);

votingAdmin.post(
  '/voting/:id/verify',
  requirePermission('voting.publish'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    if (phaseOf(c) !== 'CLOSED') throw ApiError.conflict('Close voting before verifying the count.');
    if (c.resultsPublishedAt) throw ApiError.conflict('Results are already published.');
    const snap = await snapshotOf(c.id);
    await prisma.votingCampaign.update({ where: { id: c.id }, data: { verifiedAt: new Date(), verifiedById: req.auth!.id, ...(c.status !== 'CLOSED' ? { status: 'CLOSED' } : {}) } });
    await log(c.id, req.auth!.id, 'RESULTS_VERIFIED', { ...snap, by: req.auth!.id });
    await audit(req, { action: 'voting.verify', entityType: 'VotingCampaign', entityId: c.id, summary: `Verified the count of “${c.title}” (${snap.total} votes)` });
    res.json({ ok: true, snapshot: snap });
  }),
);

votingAdmin.post(
  '/voting/:id/publish-results',
  requirePermission('voting.publish'),
  route(async (req, res) => {
    const c = await campaignOr404(String(req.params.id));
    if (!c.verifiedAt) throw ApiError.conflict('Verify the count before publishing results.');
    if (c.resultsPublishedAt) throw ApiError.conflict('Results are already published.');
    const verified = await latest(c.id, 'RESULTS_VERIFIED');
    const current = await snapshotOf(c.id);
    if (!verified || verified.digest !== current.digest) throw ApiError.conflict('Votes changed after verification. Verify the count again before publishing.', 'changed_since_verified');
    await prisma.votingCampaign.update({ where: { id: c.id }, data: { resultsPublishedAt: new Date() } });
    await log(c.id, req.auth!.id, 'RESULTS_PUBLISHED', verified);
    await audit(req, { action: 'voting.results', entityType: 'VotingCampaign', entityId: c.id, summary: `Published final results of “${c.title}”` });
    res.json({ ok: true });
  }),
);
