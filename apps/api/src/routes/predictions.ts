import { Router, type Request } from 'express';
import { z } from 'zod';
import { DEFAULT_TIMEZONE, PREDICTION_MARKETS, accumulatorOutcome, combinedOdds, dayStartIn, marketSpec, nextDayStartIn, selectionLabel, zonedDate } from '@enhakkore/shared';
import { ApiError, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { pickedDay } from '../lib/localDays';
import { useMemberZone } from '../lib/memberZone';
import { can, optionalAuth, requireAuth, requirePermission, type AuthUser } from '../middleware/auth';
import { audit } from '../services/audit';
import { matchDetail, type Fixture } from '../services/liveSports';
import * as sdb from '../services/sportsDb';
import { uploadedFile } from '../services/safety';
import { assertAdult, audienceCounts, audienceList, canPublishPredictions, expireSlips, predictionsAccess, setPredictionsAccess, fixtureSearchAvailable, isPredictionsOwner, predictionsChatSettings, predictionsCommunity, proposeResults, recordAudience, recordView, refreshOutcome, remindSlips, setPredictionsChatSettings, upsertManualMatch, upsertMatch } from '../services/predictions';
import type { Prisma } from '@prisma/client';

/**
 * Sports Predictions & Scores.
 *  - Public: the predictions feed, match pages, bet slips, Live Odds & Tips,
 *    the Predictions Community (adults only).
 *  - Community: the Owner and Predictions Community admins publish tips and
 *    update odds (old odds are kept in the history).
 *  - Control centre (/cc/predictions): upload bet slips with booking codes,
 *    create predictions from real fixtures, verify and settle results (with
 *    full history and second-person review for changes), analytics.
 * Nothing is invented: fixtures come from the data provider, codes and odds
 * are typed in by the team, results are proposed from real data and settled
 * by a person.
 */
export const predictionsPublic = Router();
export const predictionsMember = Router();
export const predictionsAdmin = Router();
predictionsMember.use(requireAuth);
predictionsAdmin.use(requireAuth);

const FINAL = ['WON', 'LOST', 'VOID'];
const isOwner = (auth?: AuthUser) => auth?.role === 'ADMIN';

/* ------------------------------ Shapes ------------------------------ */

const postInclude = {
  selections: { orderBy: { sortOrder: 'asc' as const }, include: { match: true, oddsHistory: { orderBy: { createdAt: 'desc' as const }, take: 20 } } },
} satisfies Prisma.PredictionPostInclude;
type PostRow = Prisma.PredictionPostGetPayload<{ include: typeof postInclude }>;
type MatchRow = NonNullable<PostRow['selections'][number]['match']>;

const matchOut = (m: MatchRow) => ({
  id: m.id, eventId: m.eventId, source: m.source, sport: m.sport,
  league: { id: m.leagueId, name: m.leagueName, logo: m.leagueLogo, round: m.round },
  home: { id: m.homeId, name: m.homeName, logo: m.homeLogo }, away: { id: m.awayId, name: m.awayName, logo: m.awayLogo },
  kickoffAt: m.kickoffAt.toISOString(), venue: m.venue, status: m.status, score: { home: m.homeScore, away: m.awayScore },
});

function selectionOut(s: PostRow['selections'][number], staff = false) {
  return {
    id: s.id, market: s.market, marketLabel: marketSpec(s.market)?.label ?? s.market, pick: s.pick, line: s.line, scope: s.scope,
    playerName: s.playerName, label: s.label, odds: s.odds, bookmaker: s.bookmaker, oddsCheckedAt: s.oddsCheckedAt?.toISOString() ?? null,
    analysis: s.analysis, imageUrl: s.imageUrl, matchText: s.matchText, status: s.status, settledAt: s.settledAt?.toISOString() ?? null,
    match: s.match ? matchOut(s.match) : null,
    oddsHistory: s.oddsHistory.map((o) => ({ odds: o.odds, bookmaker: o.bookmaker, checkedAt: o.checkedAt.toISOString() })),
    ...(staff ? { proposedStatus: s.proposedStatus, proposedValue: s.proposedValue, proposedSource: s.proposedSource, proposedAt: s.proposedAt?.toISOString() ?? null, settledByName: s.settledByName, evidence: s.evidence, playerId: s.playerId, sortOrder: s.sortOrder } : {}),
  };
}

type LifeRow = { kind: string; status: string; validUntil: Date | null; awaitingSince: Date | null; verifiedAt: Date | null; outcome: string };
/**
 * Where a bet slip is: DRAFT, ACTIVE (live in the feed), AWAITING (expired or
 * all results in, waiting for an admin to verify), SETTLED (verified). Only a
 * verified slip has a public result.
 */
export function slipLifecycle(p: LifeRow, now = new Date()) {
  if (p.kind !== 'SLIP') return null;
  if (p.status === 'DRAFT') return 'DRAFT';
  if (p.verifiedAt) return 'SETTLED';
  if (p.awaitingSince || (p.validUntil && p.validUntil <= now) || FINAL.includes(p.outcome)) return 'AWAITING';
  return 'ACTIVE';
}
const awaitingWhere = (now: Date): Prisma.PredictionPostWhereInput => ({ kind: 'SLIP', status: 'PUBLISHED', verifiedAt: null, OR: [{ awaitingSince: { not: null } }, { validUntil: { lte: now } }, { outcome: { in: FINAL } }] });

function postOut(p: PostRow, staff = false) {
  const lifecycle = slipLifecycle(p);
  // Until a slip is verified the public sees its legs as pending: results come from the team's check, not before.
  const hide = p.kind === 'SLIP' && !p.verifiedAt && !staff;
  const sels = p.selections.map((s) => (hide && s.status !== 'PENDING' ? { ...selectionOut(s, staff), status: 'PENDING', settledAt: null } : selectionOut(s, staff)));
  // An unverified slip shows no result to the public, whatever the legs say.
  const outcome = p.kind === 'SLIP' && !p.verifiedAt && !staff && FINAL.includes(p.outcome) ? 'PENDING' : p.outcome;
  const done = p.selections.filter((s) => s.status !== 'PENDING' && s.status !== 'POSTPONED').length;
  const expired = p.validUntil ? p.validUntil.getTime() < Date.now() : false;
  return {
    id: p.id, kind: p.kind, title: p.title, description: p.description, imageUrl: p.imageUrl, sport: p.sport,
    codes: {
      betpawa: p.betpawaCode, sportybet: p.sportybetCode,
      checkedAt: p.codesCheckedAt?.toISOString() ?? null,
      // A code is shown as expired when the team found it expired or its validity date has passed; "valid" only when someone checked it.
      validity: expired ? 'EXPIRED' : p.codesValidity,
    },
    stake: p.stake, totalOdds: p.totalOdds ?? combinedOdds(p.selections.map((s) => ({ odds: s.odds, status: s.status }))), currency: p.currency,
    validFrom: p.validFrom?.toISOString() ?? null, validUntil: p.validUntil?.toISOString() ?? null, expired,
    status: p.status, outcome, settledAt: p.kind === 'SLIP' && !p.verifiedAt && !staff ? null : p.settledAt?.toISOString() ?? null,
    lifecycle, awaitingSince: p.awaitingSince?.toISOString() ?? null, verifiedAt: p.verifiedAt?.toISOString() ?? null, expiryTimeZone: p.expiryTimeZone, voidRule: p.voidRule,
    publishedAt: p.publishedAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString(),
    progress: hide ? { settled: 0, total: p.selections.length, won: 0, lost: 0, void: 0 } : { settled: done, total: p.selections.length, won: p.selections.filter((s) => s.status === 'WON').length, lost: p.selections.filter((s) => s.status === 'LOST').length, void: p.selections.filter((s) => s.status === 'VOID').length },
    selections: sels,
    ...(staff ? { createdById: p.createdById, createdByName: p.createdByName, verifiedByName: p.verifiedByName, settlementNote: p.settlementNote, reminderMinutes: p.reminderMinutes, reminderSentAt: p.reminderSentAt?.toISOString() ?? null, actualOutcome: p.outcome } : {}),
  };
}

/* ------------------------------ Validation ------------------------------ */

const clean = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const code = z.string().trim().max(24).regex(/^[A-Za-z0-9-]*$/, 'Booking codes are letters and numbers only.').optional().nullable();
const image = z.string().trim().url().max(600).optional().nullable();
const isoDate = z.string().trim().datetime({ offset: true }).optional().nullable();

const selectionInput = z.object({
  eventId: z.string().trim().regex(/^\d{1,12}$/).optional().nullable(),
  /** A match typed in by hand when it is not picked from the data provider. */
  manual: z.object({ home: z.string().trim().min(1).max(80), away: z.string().trim().min(1).max(80), league: z.string().trim().max(80).optional().nullable(), kickoffAt: z.string().trim().datetime({ offset: true }) }).optional().nullable(),
  matchText: z.string().trim().max(160).optional().nullable(),
  market: z.enum(PREDICTION_MARKETS.map((m) => m.key) as [string, ...string[]]),
  pick: z.enum(['HOME', 'DRAW', 'AWAY', 'HOME_DRAW', 'AWAY_DRAW', 'HOME_AWAY', 'OVER', 'UNDER', 'YES', 'NO', 'ANYTIME', 'FIRST', 'LAST', 'CUSTOM']),
  line: z.number().min(-20).max(500).optional().nullable(),
  scope: z.enum(['MATCH', 'HOME', 'AWAY']).default('MATCH'),
  playerId: z.string().trim().max(20).optional().nullable(),
  playerName: z.string().trim().max(80).optional().nullable(),
  label: z.string().trim().max(120).optional().nullable(),
  odds: z.number().min(1.01).max(10000).optional().nullable(),
  bookmaker: z.string().trim().max(60).optional().nullable(),
  oddsCheckedAt: isoDate,
  analysis: z.string().trim().max(3000).optional().nullable(),
  imageUrl: image,
});
type SelectionInput = z.infer<typeof selectionInput>;

function checkImages(req: Request, urls: (string | null | undefined)[]) {
  for (const u of urls) if (u && !uploadedFile(u, req.get('host'))) throw ApiError.badRequest('Images must be uploaded through Enhakkore.');
}

/** Turns typed selections into rows, picking each fixture from the data provider. */
async function buildSelections(req: Request, list: SelectionInput[], requireFixture: boolean) {
  const out: Prisma.PredictionSelectionCreateWithoutPostInput[] = [];
  const matches = new Map<string, Awaited<ReturnType<typeof upsertMatch>>>();
  for (const [i, s] of list.entries()) {
    const spec = marketSpec(s.market)!;
    if (!spec.picks.includes(s.pick as never)) throw ApiError.badRequest(`“${s.pick}” is not a pick for ${spec.label}.`);
    if ((s.pick === 'OVER' || s.pick === 'UNDER') && s.line == null) throw ApiError.badRequest(`Give the line for ${spec.label} (for example 2.5).`);
    if ((s.pick === 'OVER' || s.pick === 'UNDER') && s.line != null && s.line < 0) throw ApiError.badRequest(`The line for ${spec.label} cannot be below 0.`);
    if (s.market === 'HANDICAP' && (s.line == null || s.line === 0 || !Number.isInteger(s.line))) throw ApiError.badRequest('Give the handicap as a whole number of goals, for example -1 or +2.');
    if (s.market === 'PLAYER_SCORE' && !clean(s.playerName)) throw ApiError.badRequest('Choose the player for “Player to Score”.');
    if (s.market === 'OTHER' && !clean(s.label)) throw ApiError.badRequest('Name the selection for “Other market”.');
    if (s.scope !== 'MATCH' && !spec.teamScope) throw ApiError.badRequest(`${spec.label} is for the whole match.`);
    if (requireFixture && !s.eventId && !s.manual) throw ApiError.badRequest('Pick the fixture or type the two teams for every selection.');
    if (!s.eventId && !s.manual && !clean(s.matchText)) throw ApiError.badRequest('Pick the fixture, or type the match.');
    let match = null;
    if (s.eventId) {
      match = matches.get(s.eventId) ?? (await upsertMatch(s.eventId));
      matches.set(s.eventId, match);
    } else if (s.manual) {
      const key = `m:${s.manual.home}|${s.manual.away}|${s.manual.kickoffAt}`.toLowerCase();
      match = matches.get(key) ?? (await upsertManualMatch(s.manual));
      matches.set(key, match);
    }
    const label = clean(s.label) ?? selectionLabel({ market: s.market, pick: s.pick, line: s.line, scope: s.scope, playerName: s.playerName, home: match?.homeName, away: match?.awayName });
    if (!label) throw ApiError.badRequest('Name the selection.');
    checkImages(req, [s.imageUrl]);
    const checked = s.oddsCheckedAt ? new Date(s.oddsCheckedAt) : s.odds != null ? new Date() : null;
    out.push({
      market: s.market, pick: s.pick, line: s.line ?? null, scope: s.scope, playerId: clean(s.playerId), playerName: clean(s.playerName), label,
      odds: s.odds ?? null, bookmaker: clean(s.bookmaker), oddsCheckedAt: checked, analysis: clean(s.analysis), imageUrl: clean(s.imageUrl),
      matchText: match ? null : clean(s.matchText), sortOrder: i,
      ...(match ? { match: { connect: { id: match.id } } } : {}),
      ...(s.odds != null ? { oddsHistory: { create: { odds: s.odds, bookmaker: clean(s.bookmaker), checkedAt: checked!, actorId: req.auth!.id } } } : {}),
    });
  }
  return out;
}


/* ------------------------------ Public ------------------------------ */

/** The predictions team or a Predictions Community admin: sees who viewed and copied slips. */
async function seesAudience(req: Request) {
  if (!req.auth) return false;
  return can(req, 'predictions.view') || (await canPublishPredictions(req));
}

/** Whether an age limit is on (read before the limit is applied, so the page can explain it). */
predictionsPublic.get('/predictions/access', route(async (_req, res) => { res.json(await predictionsAccess()); }));

predictionsPublic.use('/predictions', optionalAuth, (req, _res, next) => { void assertAdult(req).then(() => next(), next); });


/** Published, non-tip selections grouped under their match; slips stay whole. */
predictionsPublic.get(
  '/predictions/feed',
  route(async (req, res) => {
    const tab = String(req.query.tab ?? 'today');
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const market = String(req.query.market ?? '');
    const league = String(req.query.league ?? '');
    const now = new Date();
    const posts = await prisma.predictionPost.findMany({
      where: { status: 'PUBLISHED', kind: { in: ['SLIP', 'PREDICTION'] } },
      include: postInclude,
      orderBy: { publishedAt: 'desc' },
      take: 400,
    });
    const text = (p: PostRow) => `${p.title} ${p.description ?? ''} ${p.selections.map((s) => `${s.label} ${s.matchText ?? ''} ${s.match ? `${s.match.homeName} ${s.match.awayName} ${s.match.leagueName}` : ''}`).join(' ')}`.toLowerCase();
    const okPost = (p: PostRow) => (!q || text(p).includes(q)) && (!market || p.selections.some((s) => s.market === market)) && (!league || p.selections.some((s) => s.match?.leagueName === league));

    // Matches: every published PREDICTION selection, grouped by fixture.
    const byMatch = new Map<string, { match: MatchRow; selections: ReturnType<typeof selectionOut>[]; posts: Set<string> }>();
    for (const p of posts.filter((x) => x.kind === 'PREDICTION' && okPost(x))) {
      for (const s of p.selections) {
        if (!s.match || (market && s.market !== market) || (league && s.match.leagueName !== league)) continue;
        const g = byMatch.get(s.match.id) ?? { match: s.match, selections: [], posts: new Set<string>() };
        g.selections.push({ ...selectionOut(s), postId: p.id, postTitle: p.title } as ReturnType<typeof selectionOut>);
        g.posts.add(p.id);
        byMatch.set(s.match.id, g);
      }
    }
    const started = (m: MatchRow) => m.kickoffAt <= now;
    const isLive = (m: MatchRow) => m.status === 'LIVE' || (started(m) && m.status === 'NS' && now.getTime() - m.kickoffAt.getTime() < 150 * 60_000);
    let groups = [...byMatch.values()];
    // "Today" is the member's local day (saved zone → X-Time-Zone → Dar es Salaam).
    const zone = tab === 'today' ? await useMemberZone(req, res) : DEFAULT_TIMEZONE;
    const localDay = (d: Date) => zonedDate(d, zone);
    const today = localDay(now);
    if (tab === 'today') groups = groups.filter((g) => localDay(g.match.kickoffAt) === today);
    else if (tab === 'upcoming') groups = groups.filter((g) => !started(g.match));
    else if (tab === 'all') groups = groups.filter((g) => !started(g.match) || (isLive(g.match) && g.selections.some((s) => s.status === 'PENDING')));
    else if (tab === 'live') groups = groups.filter((g) => isLive(g.match) && g.selections.some((s) => s.status === 'PENDING'));
    else if (tab === 'results') groups = groups.filter((g) => g.selections.some((s) => FINAL.includes(s.status)));
    else if (tab === 'slips') groups = [];
    groups.sort((a, b) => (tab === 'results' ? b.match.kickoffAt.getTime() - a.match.kickoffAt.getTime() : a.match.kickoffAt.getTime() - b.match.kickoffAt.getTime()));

    let slips = posts.filter((p) => p.kind === 'SLIP' && okPost(p));
    if (tab === 'today') slips = slips.filter((p) => p.publishedAt && localDay(p.publishedAt) === today);
    else if (tab === 'upcoming' || tab === 'all') slips = slips.filter((p) => slipLifecycle(p, now) === 'ACTIVE');
    else if (tab === 'live') slips = slips.filter((p) => slipLifecycle(p, now) === 'ACTIVE' && p.selections.some((s) => s.match && isLive(s.match)));
    else if (tab === 'results') slips = slips.filter((p) => !!p.verifiedAt && FINAL.includes(p.outcome));

    // History: every settled slip and prediction, newest first, Won / Lost filter.
    const result = String(req.query.result ?? '').toUpperCase();
    const history = tab === 'results'
      ? posts.filter((p) => FINAL.includes(p.outcome) && (p.kind !== 'SLIP' || !!p.verifiedAt) && okPost(p) && (!result || p.outcome === result)).sort((a, b) => (b.settledAt ?? b.publishedAt ?? b.createdAt).getTime() - (a.settledAt ?? a.publishedAt ?? a.createdAt).getTime()).slice(0, 100)
      : [];
    const settledPosts = posts.filter((p) => FINAL.includes(p.outcome) && (p.kind !== 'SLIP' || !!p.verifiedAt));
    const slipRecord = { won: settledPosts.filter((p) => p.outcome === 'WON').length, lost: settledPosts.filter((p) => p.outcome === 'LOST').length };
    const staff = await seesAudience(req);
    const counts = staff ? await audienceCounts(slips.slice(0, 40).map((p) => p.id)) : null;

    // The record: settled official selections (void not counted in accuracy).
    const all = posts.filter((p) => p.kind !== 'SLIP' || !!p.verifiedAt || !FINAL.includes(p.outcome)).flatMap((p) => (p.selections.length ? p.selections.map((s) => s.status) : FINAL.includes(p.outcome) ? [p.outcome] : []));
    const won = all.filter((s) => s === 'WON').length; const lost = all.filter((s) => s === 'LOST').length;
    const leagues = [...new Set(posts.flatMap((p) => p.selections.map((s) => s.match?.leagueName).filter((x): x is string => !!x)))].sort();
    res.json({
      tab,
      matches: groups.slice(0, 60).map((g) => ({ match: matchOut(g.match), selections: g.selections, posts: [...g.posts] })),
      slips: slips.slice(0, 40).map((p) => ({ ...postOut(p), ...(counts ? { audience: counts.get(p.id) ?? { views: 0, viewers: 0, copies: 0, copiers: 0 } } : {}) })),
      history: history.map((p) => postOut(p)),
      slipRecord,
      staff,
      record: { won, lost, void: all.filter((s) => s === 'VOID').length, pending: all.filter((s) => s === 'PENDING' || s === 'POSTPONED' || s === 'UNDER_REVIEW').length, accuracy: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : null },
      leagues,
    });
  }),
);

/** One match: every official selection on it, and the live score when the data provider has it. */
predictionsPublic.get(
  '/predictions/match/:id',
  route(async (req, res) => {
    const m = await prisma.predictionMatch.findUnique({ where: { id: String(req.params.id) } });
    if (!m) throw ApiError.notFound('That match has no predictions.');
    const sels = await prisma.predictionSelection.findMany({
      where: { matchId: m.id, post: { status: 'PUBLISHED', kind: { in: ['PREDICTION', 'SLIP'] } } },
      include: { match: true, oddsHistory: { orderBy: { createdAt: 'desc' }, take: 20 }, post: { select: { id: true, kind: true, title: true, description: true, imageUrl: true, publishedAt: true, outcome: true } } },
      orderBy: [{ createdAt: 'asc' }, { sortOrder: 'asc' }],
    });
    if (!sels.length) throw ApiError.notFound('That match has no published predictions.');
    let live: unknown = null;
    if (m.source === 'THESPORTSDB') {
      try {
        const d = await matchDetail(Number(m.eventId));
        if (d) live = { fixture: d.fixture, events: d.events, statistics: d.statistics };
      } catch { live = null; }
    }
    res.json({
      match: matchOut(m),
      live,
      selections: sels.map((s) => ({ ...selectionOut(s), post: { id: s.post.id, kind: s.post.kind, title: s.post.title } })),
      posts: [...new Map(sels.map((s) => [s.post.id, { id: s.post.id, kind: s.post.kind, title: s.post.title, description: s.post.description, imageUrl: s.post.imageUrl, publishedAt: s.post.publishedAt?.toISOString() ?? null, outcome: s.post.outcome }])).values()],
    });
  }),
);

/** One bet slip, prediction or tip, with its result history. */
predictionsPublic.get(
  '/predictions/post/:id',
  route(async (req, res) => {
    const p = await prisma.predictionPost.findFirst({ where: { id: String(req.params.id), status: 'PUBLISHED' }, include: postInclude });
    if (!p) throw ApiError.notFound('That prediction is not available.');
    const history = await prisma.predictionSettlement.findMany({ where: { postId: p.id, kind: { in: ['SETTLE', 'APPROVE', 'VERIFY'] } }, orderBy: { createdAt: 'asc' }, select: { selectionId: true, kind: true, fromStatus: true, toStatus: true, createdAt: true, source: true } });
    res.json({ ...postOut(p), history: history.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })) });
  }),
);

/**
 * Bet Slips: Active (live), Awaiting verification (expired, result not yet
 * confirmed), or History (verified: Won / Lost / Void, with a date range).
 * Nothing is ever deleted from History.
 */
predictionsPublic.get(
  '/predictions/slips',
  route(async (req, res) => {
    const state = String(req.query.state ?? 'active');
    const now = new Date();
    const day = (v: unknown, field: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? pickedDay(String(v), field) : null);
    const from = day(req.query.from, 'from'); const to = day(req.query.to, 'to');
    const result = String(req.query.result ?? '').toUpperCase();
    let where: Prisma.PredictionPostWhereInput;
    if (state === 'history') {
      const at: Prisma.DateTimeFilter = {};
      // Picked days are the member's days: [start of from, start of the day after to).
      const zone = from || to ? await useMemberZone(req, res) : DEFAULT_TIMEZONE;
      if (from) at.gte = dayStartIn(from, zone);
      if (to) at.lt = nextDayStartIn(to, zone);
      where = { kind: 'SLIP', status: 'PUBLISHED', verifiedAt: { not: null }, outcome: FINAL.includes(result) ? result : { in: FINAL }, ...(from || to ? { publishedAt: at } : {}) };
    } else if (state === 'awaiting') where = awaitingWhere(now);
    else where = { kind: 'SLIP', status: 'PUBLISHED', verifiedAt: null, awaitingSince: null, outcome: { notIn: FINAL }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] };
    const rows = await prisma.predictionPost.findMany({ where, include: postInclude, orderBy: state === 'history' ? { verifiedAt: 'desc' } : state === 'awaiting' ? { validUntil: 'desc' } : { publishedAt: 'desc' }, take: 100 });
    const verified = await prisma.predictionPost.groupBy({ by: ['outcome'], where: { kind: 'SLIP', status: 'PUBLISHED', verifiedAt: { not: null } }, _count: true });
    const n = (o: string) => verified.find((v) => v.outcome === o)?._count ?? 0;
    res.json({ state, slips: rows.map((p) => postOut(p)), record: { won: n('WON'), lost: n('LOST'), void: n('VOID') } });
  }),
);

/** Live Odds & Tips: active first; expired ones are kept and marked, never shown as current. */
predictionsPublic.get(
  '/predictions/tips',
  route(async (req, res) => {
    const posts = await prisma.predictionPost.findMany({ where: { status: 'PUBLISHED', kind: 'TIP' }, include: postInclude, orderBy: { publishedAt: 'desc' }, take: 80 });
    const now = Date.now();
    const out = posts.map((p) => postOut(p));
    res.json({ active: out.filter((p) => !p.validUntil || new Date(p.validUntil).getTime() > now), expired: out.filter((p) => p.validUntil && new Date(p.validUntil).getTime() <= now).slice(0, 30) });
  }),
);

/** The Predictions Community: where to talk, who may publish tips. */
predictionsPublic.get(
  '/predictions/community',
  route(async (req, res) => {
    const c = await predictionsCommunity(true);
    if (!c) return res.json({ community: null, canPublishTips: false });
    const [members, joined] = await Promise.all([
      prisma.communityMember.count({ where: { communityId: c.id, status: 'ACTIVE' } }),
      req.auth ? prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId: req.auth.id } }, select: { status: true, role: true } }) : null,
    ]);
    // The member count is for the team; members see a simple group chat.
    const staff = !!req.auth && (can(req, 'predictions.view') || (await canPublishPredictions(req)));
    const owner = !!req.auth && (await isPredictionsOwner(req.auth.id, req.auth.role));
    res.json({
      community: { ...c, members: staff ? members : 0 },
      joined: joined?.status === 'ACTIVE',
      role: joined?.status === 'ACTIVE' ? joined.role : null,
      canPublishTips: await canPublishPredictions(req),
      staff,
      owner,
      groupsAllowed: (await predictionsChatSettings()).groupsAllowed,
    });
  }),
);

/** Counts a view (privacy-conscious; refreshes do not inflate counts). */
predictionsPublic.post(
  '/predictions/view',
  route(async (req, res) => {
    const input = z.object({ subjectType: z.enum(['POST', 'MATCH', 'TIPS', 'FEED']), id: z.string().trim().min(1).max(40), kind: z.enum(['SLIP', 'PREDICTION', 'TIP', 'FEED']) }).parse(req.body);
    if (input.subjectType === 'POST' && !(await prisma.predictionPost.findFirst({ where: { id: input.id, status: 'PUBLISHED' }, select: { id: true } }))) throw ApiError.notFound();
    if (input.subjectType === 'MATCH' && !(await prisma.predictionMatch.findUnique({ where: { id: input.id }, select: { id: true } }))) throw ApiError.notFound();
    res.json({ counted: await recordView(req, input.subjectType, input.id, input.kind) });
  }),
);

/** A slip was opened or its code copied (named for signed-in people, for the admins and the owner). */
predictionsPublic.post(
  '/predictions/audience',
  route(async (req, res) => {
    const input = z.object({ postId: z.string().trim().min(1).max(40), action: z.enum(['VIEW', 'COPY']), bookmaker: z.enum(['betpawa', 'sportybet']).optional() }).parse(req.body);
    if (!(await prisma.predictionPost.findFirst({ where: { id: input.postId, status: 'PUBLISHED' }, select: { id: true } }))) throw ApiError.notFound();
    res.json({ counted: await recordAudience(req, input.postId, input.action, input.action === 'COPY' ? input.bookmaker ?? '' : '') });
  }),
);

/** Who viewed and who copied a slip: the predictions admins and the owner only. */
predictionsPublic.get(
  '/predictions/post/:id/audience',
  route(async (req, res) => {
    if (!(await seesAudience(req))) throw req.auth ? ApiError.forbidden('Only the predictions admins can see who viewed a slip.') : ApiError.unauthorized();
    const id = String(req.params.id);
    const counts = (await audienceCounts([id])).get(id) ?? { views: 0, viewers: 0, copies: 0, copiers: 0 };
    res.json({ ...counts, ...(await audienceList(id)) });
  }),
);

/** The owner turns groups in the predictions chat on or off (off by default). */
predictionsMember.put(
  '/predictions/chat-settings',
  route(async (req, res) => {
    if (!(await isPredictionsOwner(req.auth!.id, req.auth!.role))) throw ApiError.forbidden('Only the owner can change the predictions chat settings.');
    const { groupsAllowed } = z.object({ groupsAllowed: z.boolean() }).parse(req.body);
    const saved = await setPredictionsChatSettings({ groupsAllowed });
    await audit(req, { action: 'settings', entityType: 'PredictionsChat', entityId: 'chat', summary: `Groups in the predictions chat ${groupsAllowed ? 'allowed' : 'turned off'}` });
    res.json(saved);
  }),
);

/* ------------------------------ Community tips ------------------------------ */

const tipInput = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().max(2000).optional().nullable(),
  imageUrl: image,
  expiresAt: z.string().trim().datetime({ offset: true }),
  selection: selectionInput,
});

async function assertTipPublisher(req: Request) {
  if (!(await canPublishPredictions(req))) throw ApiError.forbidden('Only the Owner and the Predictions Community admins can publish official tips.');
}

predictionsMember.post(
  '/predictions/tips',
  route(async (req, res) => {
    await assertTipPublisher(req);
    const input = tipInput.parse(req.body);
    const expires = new Date(input.expiresAt);
    if (expires.getTime() <= Date.now()) throw ApiError.badRequest('The expiry time must be in the future.');
    if (input.selection.odds != null && !clean(input.selection.bookmaker)) throw ApiError.badRequest('Say where the odds come from (bookmaker or source).');
    checkImages(req, [input.imageUrl]);
    const selections = await buildSelections(req, [input.selection], false);
    const post = await prisma.predictionPost.create({
      data: { kind: 'TIP', title: input.title, description: clean(input.description), imageUrl: clean(input.imageUrl), validUntil: expires, status: 'PUBLISHED', publishedAt: new Date(), createdById: req.auth!.id, createdByName: req.auth!.name, selections: { create: selections } },
      include: postInclude,
    });
    await audit(req, { action: 'create', entityType: 'PredictionTip', entityId: post.id, summary: `Published tip “${post.title}”` });
    res.status(201).json(postOut(post));
  }),
);

/** New odds for a tip: the old value stays in the history with its time. */
predictionsMember.post(
  '/predictions/tips/:id/odds',
  route(async (req, res) => {
    await assertTipPublisher(req);
    const input = z.object({ odds: z.number().min(1.01).max(10000), bookmaker: z.string().trim().max(60).optional().nullable(), checkedAt: isoDate }).parse(req.body);
    const post = await prisma.predictionPost.findFirst({ where: { id: String(req.params.id), kind: 'TIP' }, include: { selections: true } });
    if (!post) throw ApiError.notFound();
    if (post.validUntil && post.validUntil.getTime() <= Date.now()) throw ApiError.conflict('This tip has expired; its odds can no longer be updated.');
    const sel = post.selections[0];
    if (!sel) throw ApiError.notFound();
    const checkedAt = input.checkedAt ? new Date(input.checkedAt) : new Date();
    await prisma.$transaction([
      prisma.predictionOdds.create({ data: { selectionId: sel.id, odds: input.odds, bookmaker: clean(input.bookmaker) ?? sel.bookmaker, checkedAt, actorId: req.auth!.id } }),
      prisma.predictionSelection.update({ where: { id: sel.id }, data: { odds: input.odds, bookmaker: clean(input.bookmaker) ?? sel.bookmaker, oddsCheckedAt: checkedAt } }),
    ]);
    await audit(req, { action: 'update', entityType: 'PredictionTip', entityId: post.id, summary: `Odds ${sel.odds ?? '—'} → ${input.odds}`, before: { odds: sel.odds, checkedAt: sel.oddsCheckedAt }, after: { odds: input.odds, checkedAt } });
    const fresh = await prisma.predictionPost.findUniqueOrThrow({ where: { id: post.id }, include: postInclude });
    res.json(postOut(fresh));
  }),
);

predictionsMember.post(
  '/predictions/tips/:id/hide',
  route(async (req, res) => {
    await assertTipPublisher(req);
    const post = await prisma.predictionPost.findFirst({ where: { id: String(req.params.id), kind: 'TIP' } });
    if (!post) throw ApiError.notFound();
    await prisma.predictionPost.update({ where: { id: post.id }, data: { status: 'HIDDEN' } });
    await audit(req, { action: 'status', entityType: 'PredictionTip', entityId: post.id, summary: `Hid tip “${post.title}”` });
    res.json({ ok: true });
  }),
);

/* ------------------------------ Control centre ------------------------------ */

predictionsAdmin.use('/predictions', requirePermission('predictions.view'));

predictionsAdmin.get(
  '/predictions/overview',
  route(async (_req, res) => {
    const [posts, waiting, proposed, review, requests, timeUp] = await Promise.all([
      prisma.predictionPost.groupBy({ by: ['kind', 'status'], _count: true }),
      prisma.predictionSelection.count({ where: { status: 'PENDING', post: { status: 'PUBLISHED' } } }),
      prisma.predictionSelection.count({ where: { status: { in: ['PENDING', 'POSTPONED'] }, proposedStatus: { not: null } } }),
      prisma.predictionSelection.count({ where: { status: 'UNDER_REVIEW' } }),
      prisma.predictionSettlement.count({ where: { kind: 'CHANGE_REQUEST', state: 'WAITING' } }),
      prisma.predictionPost.count({ where: awaitingWhere(new Date()) }),
    ]);
    const c = await predictionsCommunity(true);
    const members = c ? await prisma.communityMember.count({ where: { communityId: c.id, status: 'ACTIVE' } }) : 0;
    const since = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const viewSum = async (from?: string) => {
      const rows = await prisma.predictionView.findMany({ where: from ? { day: { gte: from } } : {}, select: { views: true, visitor: true } });
      return { views: rows.reduce((a, r) => a + r.views, 0), viewers: new Set(rows.map((r) => r.visitor)).size };
    };
    const [today, week, allTime] = await Promise.all([viewSum(since(0)), viewSum(since(6)), viewSum()]);
    res.json({ community: c ? { ...c, members } : null, views: { today, week, allTime }, posts: posts.map((p) => ({ kind: p.kind, status: p.status, count: p._count })), pendingSelections: waiting, proposals: proposed, underReview: review, changeRequests: requests, timeUp, fixtureSearch: fixtureSearchAvailable() });
  }),
);

predictionsAdmin.get('/predictions/markets', route(async (_req, res) => res.json({ items: PREDICTION_MARKETS, fixtureSearch: fixtureSearchAvailable() })));

const pickerGuard = () => {
  if (!fixtureSearchAvailable()) throw ApiError.conflict('Picking fixtures needs the sports data connection (TheSportsDB key).');
};
const providerCall = async <T>(fn: () => Promise<T>) => {
  try { return await fn(); } catch (e) { throw ApiError.conflict(e instanceof Error ? `The sports data service did not answer: ${e.message}` : 'The sports data service did not answer.'); }
};
predictionsAdmin.get('/predictions/competitions', route(async (req, res) => { pickerGuard(); res.json({ items: await providerCall(() => sdb.soccerCompetitions(String(req.query.q ?? ''))) }); }));
predictionsAdmin.get(
  '/predictions/fixtures',
  route(async (req, res) => {
    pickerGuard();
    const league = Number(req.query.league);
    const q = String(req.query.q ?? '').trim();
    const date = String(req.query.date ?? '');
    let items: Fixture[] = [];
    if (Number.isInteger(league) && league > 0) items = await providerCall(() => sdb.upcomingInLeague(league));
    else if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      // The admin's own local day (saved zone → X-Time-Zone → Dar es Salaam), built from UTC-day lists.
      const day = pickedDay(date, 'date')!;
      const zone = await useMemberZone(req, res);
      items = (await providerCall(() => sdb.fixturesOn(day, undefined, true, zone))).filter((f) => !f.finished);
    }
    else if (q) items = await providerCall(() => sdb.upcomingForTeam(q));
    if (q && (league || date)) items = items.filter((f) => `${f.home.name} ${f.away.name}`.toLowerCase().includes(q.toLowerCase()));
    res.json({ items: items.slice(0, 60) });
  }),
);
predictionsAdmin.get('/predictions/players', route(async (req, res) => { pickerGuard(); const id = Number(req.query.team); if (!Number.isInteger(id) || id <= 0) throw ApiError.badRequest('Choose a team.'); res.json({ items: await providerCall(() => sdb.squadOf(id)) }); }));

predictionsAdmin.get(
  '/predictions/posts',
  route(async (req, res) => {
    const kind = String(req.query.kind ?? '');
    const status = String(req.query.status ?? '');
    const q = String(req.query.q ?? '').trim();
    const posts = await prisma.predictionPost.findMany({
      where: { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' } }, { selections: { some: { OR: [{ label: { contains: q, mode: 'insensitive' } }, { match: { OR: [{ homeName: { contains: q, mode: 'insensitive' } }, { awayName: { contains: q, mode: 'insensitive' } }] } }] } } }] } : {}) } as Prisma.PredictionPostWhereInput,
      include: postInclude, orderBy: { createdAt: 'desc' }, take: 100,
    }).catch(async () => prisma.predictionPost.findMany({ where: { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(q ? { title: { contains: q } } : {}) }, include: postInclude, orderBy: { createdAt: 'desc' }, take: 100 }));
    const counts = await audienceCounts(posts.map((p) => p.id));
    res.json({ items: posts.map((p) => ({ ...postOut(p, true), audience: counts.get(p.id) ?? { views: 0, viewers: 0, copies: 0, copiers: 0 } })) });
  }),
);

predictionsAdmin.get(
  '/predictions/posts/:id',
  route(async (req, res) => {
    const p = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) }, include: postInclude });
    if (!p) throw ApiError.notFound();
    const history = await prisma.predictionSettlement.findMany({ where: { postId: p.id }, orderBy: { createdAt: 'desc' } });
    const counts = (await audienceCounts([p.id])).get(p.id) ?? { views: 0, viewers: 0, copies: 0, copiers: 0 };
    res.json({ ...postOut(p, true), history, audience: { ...counts, ...(await audienceList(p.id)) } });
  }),
);

const statusInput = z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT');
const slipInput = z.object({
  title: z.string().trim().min(3).max(140),
  imageUrl: image,
  bookmakers: z.array(z.enum(['BETPAWA', 'SPORTYBET'])).default([]),
  betpawaCode: code,
  sportybetCode: code,
  description: z.string().trim().max(3000).optional().nullable(),
  stake: z.number().min(0).max(1e9).optional().nullable(),
  totalOdds: z.number().min(1).max(1e7).optional().nullable(),
  currency: z.string().trim().max(5).optional().nullable(),
  validFrom: isoDate,
  validUntil: isoDate,
  /** The zone the publisher chose the expiry in (validUntil itself is UTC). */
  expiryTimeZone: z.string().trim().max(60).optional().nullable(),
  /** Remind the publisher this many minutes before expiry. */
  reminderMinutes: z.number().int().min(5).max(7 * 24 * 60).optional().nullable(),
  /** Bookmaker-ready: at least one booking code is required. */
  requireCode: z.boolean().optional(),
  status: statusInput,
  selections: z.array(selectionInput).max(60).default([]),
});
const validZone = (z: string | null | undefined) => {
  const v = clean(z);
  if (!v) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: v }); return v; } catch { throw ApiError.badRequest('That time zone is not known.'); }
};

/** Option 1: a bet slip made on BetPawa or SportyBet — the screenshot and its booking codes. */
predictionsAdmin.post(
  '/predictions/slips',
  requirePermission('predictions.create'),
  route(async (req, res) => {
    const input = slipInput.parse(req.body);
    checkImages(req, [input.imageUrl]);
    if (!clean(input.imageUrl) && !input.selections.length) throw ApiError.badRequest('Upload the slip image or add the matches on the slip.');
    if (input.validFrom && input.validUntil && new Date(input.validUntil) < new Date(input.validFrom)) throw ApiError.badRequest('“Valid until” must be after “Valid from”.');
    const betpawa = input.bookmakers.includes('BETPAWA') ? clean(input.betpawaCode)?.toUpperCase() ?? null : null;
    const sporty = input.bookmakers.includes('SPORTYBET') ? clean(input.sportybetCode)?.toUpperCase() ?? null : null;
    if (input.bookmakers.includes('BETPAWA') && !betpawa) throw ApiError.badRequest('Type the BetPawa booking code exactly as BetPawa gave it.');
    if (input.bookmakers.includes('SPORTYBET') && !sporty) throw ApiError.badRequest('Type the SportyBet booking code exactly as SportyBet gave it.');
    if (input.requireCode && !betpawa && !sporty) throw ApiError.badRequest('A bookmaker-ready slip needs at least one booking code (SportyBet or BetPawa).');
    if (input.status === 'PUBLISHED') { if (!can(req, 'predictions.publish')) throw ApiError.forbidden('Publishing needs the predictions.publish permission; save it as a draft.'); }
    if (input.status === 'PUBLISHED' && input.validUntil && new Date(input.validUntil).getTime() <= Date.now()) throw ApiError.badRequest('The expiry is already past. Choose a later date and time.');
    if (input.selections.some((s) => s.odds == null) && input.selections.length && !clean(input.imageUrl) && input.requireCode !== undefined) throw ApiError.badRequest('Enter the odds for every selection.');
    const expiryTimeZone = validZone(input.expiryTimeZone);
    if (input.reminderMinutes && !input.validUntil) throw ApiError.badRequest('Set the expiry to get a reminder before it.');
    const selections = await buildSelections(req, input.selections, false);
    const post = await prisma.predictionPost.create({
      data: {
        kind: 'SLIP', title: input.title, imageUrl: clean(input.imageUrl), description: clean(input.description), betpawaCode: betpawa, sportybetCode: sporty,
        stake: input.stake ?? null, totalOdds: input.totalOdds ?? null, currency: clean(input.currency)?.toUpperCase() ?? null, validFrom: input.validFrom ? new Date(input.validFrom) : null, validUntil: input.validUntil ? new Date(input.validUntil) : null,
        expiryTimeZone, reminderMinutes: input.reminderMinutes ?? null,
        status: input.status, publishedAt: input.status === 'PUBLISHED' ? new Date() : null, createdById: req.auth!.id, createdByName: req.auth!.name,
        selections: { create: selections },
      },
      include: postInclude,
    });
    await audit(req, { action: 'create', entityType: 'PredictionSlip', entityId: post.id, summary: `${input.status === 'PUBLISHED' ? 'Published' : 'Drafted'} bet slip “${post.title}”`, after: { betpawa, sportybet: sporty, selections: selections.length } });
    res.status(201).json(postOut(post, true));
  }),
);

const predictionInput = z.object({
  title: z.string().trim().max(140).optional().nullable(),
  description: z.string().trim().max(3000).optional().nullable(),
  imageUrl: image,
  status: statusInput,
  selections: z.array(selectionInput).min(1, 'Add at least one selection.').max(40),
});

/** Option 2: predictions built from real fixtures (one or several markets per match). */
predictionsAdmin.post(
  '/predictions/predictions',
  requirePermission('predictions.create'),
  route(async (req, res) => {
    const input = predictionInput.parse(req.body);
    checkImages(req, [input.imageUrl]);
    if (input.status === 'PUBLISHED') { if (!can(req, 'predictions.publish')) throw ApiError.forbidden('Publishing needs the predictions.publish permission; save it as a draft.'); }
    const selections = await buildSelections(req, input.selections, true);
    const firstId = (selections[0]?.match as { connect?: { id: string } } | undefined)?.connect?.id;
    const first = firstId ? await prisma.predictionMatch.findUnique({ where: { id: firstId } }) : null;
    const title = clean(input.title) ?? (first ? `${first.homeName} vs ${first.awayName}` : 'Prediction');
    const post = await prisma.predictionPost.create({
      data: { kind: 'PREDICTION', title, description: clean(input.description), imageUrl: clean(input.imageUrl), status: input.status, publishedAt: input.status === 'PUBLISHED' ? new Date() : null, createdById: req.auth!.id, createdByName: req.auth!.name, selections: { create: selections } },
      include: postInclude,
    });
    await audit(req, { action: 'create', entityType: 'Prediction', entityId: post.id, summary: `${input.status === 'PUBLISHED' ? 'Published' : 'Drafted'} prediction “${post.title}” (${selections.length} selection${selections.length === 1 ? '' : 's'})` });
    res.status(201).json(postOut(post, true));
  }),
);

/** Edits a post. Selections can be added; existing ones change only while pending (odds changes keep their history). */
predictionsAdmin.patch(
  '/predictions/posts/:id',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const input = z.object({
      title: z.string().trim().min(3).max(140).optional(),
      description: z.string().trim().max(3000).optional().nullable(),
      imageUrl: image,
      betpawaCode: code,
      sportybetCode: code,
      stake: z.number().min(0).max(1e9).optional().nullable(),
      totalOdds: z.number().min(1).max(1e7).optional().nullable(),
      validFrom: isoDate,
      validUntil: isoDate,
      expiryTimeZone: z.string().trim().max(60).optional().nullable(),
      reminderMinutes: z.number().int().min(5).max(7 * 24 * 60).optional().nullable(),
      addSelections: z.array(selectionInput).max(40).optional(),
      odds: z.array(z.object({ selectionId: z.string(), odds: z.number().min(1.01).max(10000), bookmaker: z.string().trim().max(60).optional().nullable(), checkedAt: isoDate })).max(60).optional(),
      removeSelections: z.array(z.string()).max(60).optional(),
    }).parse(req.body);
    const post = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) }, include: { selections: true } });
    if (!post) throw ApiError.notFound();
    checkImages(req, [input.imageUrl]);
    const data: Prisma.PredictionPostUpdateInput = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = clean(input.description);
    if (input.imageUrl !== undefined) { if (post.kind === 'SLIP' && !input.imageUrl) throw ApiError.badRequest('A bet slip keeps its screenshot.'); data.imageUrl = clean(input.imageUrl); }
    if (input.betpawaCode !== undefined) data.betpawaCode = clean(input.betpawaCode)?.toUpperCase() ?? null;
    if (input.sportybetCode !== undefined) data.sportybetCode = clean(input.sportybetCode)?.toUpperCase() ?? null;
    if ((input.betpawaCode !== undefined || input.sportybetCode !== undefined) && (post.betpawaCode !== data.betpawaCode || post.sportybetCode !== data.sportybetCode)) { data.codesValidity = 'UNKNOWN'; data.codesCheckedAt = null; }
    if (input.stake !== undefined) data.stake = input.stake;
    if (input.totalOdds !== undefined) data.totalOdds = input.totalOdds;
    if (input.validFrom !== undefined) data.validFrom = input.validFrom ? new Date(input.validFrom) : null;
    if (input.validUntil !== undefined) {
      data.validUntil = input.validUntil ? new Date(input.validUntil) : null;
      data.reminderSentAt = null;
      // A new expiry in the future puts an unverified slip back in the active list.
      if (post.kind === 'SLIP' && !post.verifiedAt && (!data.validUntil || (data.validUntil as Date) > new Date())) data.awaitingSince = null;
    }
    if (input.expiryTimeZone !== undefined) data.expiryTimeZone = validZone(input.expiryTimeZone);
    if (input.reminderMinutes !== undefined) { data.reminderMinutes = input.reminderMinutes; data.reminderSentAt = null; }
    const ops: Prisma.PrismaPromise<unknown>[] = [prisma.predictionPost.update({ where: { id: post.id }, data })];
    for (const o of input.odds ?? []) {
      const sel = post.selections.find((s) => s.id === o.selectionId);
      if (!sel) throw ApiError.badRequest('That selection is not on this post.');
      if (sel.status !== 'PENDING') throw ApiError.conflict('Odds of a settled selection cannot change.');
      const checkedAt = o.checkedAt ? new Date(o.checkedAt) : new Date();
      ops.push(prisma.predictionOdds.create({ data: { selectionId: sel.id, odds: o.odds, bookmaker: clean(o.bookmaker) ?? sel.bookmaker, checkedAt, actorId: req.auth!.id } }));
      ops.push(prisma.predictionSelection.update({ where: { id: sel.id }, data: { odds: o.odds, bookmaker: clean(o.bookmaker) ?? sel.bookmaker, oddsCheckedAt: checkedAt } }));
    }
    for (const id of input.removeSelections ?? []) {
      const sel = post.selections.find((s) => s.id === id);
      if (!sel) continue;
      if (sel.status !== 'PENDING' || post.status === 'PUBLISHED') throw ApiError.conflict('Published or settled selections are kept for the record; hide the post instead.');
      ops.push(prisma.predictionSelection.delete({ where: { id } }));
    }
    await prisma.$transaction(ops);
    if (input.addSelections?.length) {
      const rows = await buildSelections(req, input.addSelections, post.kind === 'PREDICTION');
      for (const [i, r] of rows.entries()) await prisma.predictionSelection.create({ data: { ...r, sortOrder: post.selections.length + i, post: { connect: { id: post.id } } } });
      await refreshOutcome(post.id);
    }
    await audit(req, { action: 'update', entityType: 'PredictionPost', entityId: post.id, summary: `Edited “${post.title}”`, before: { betpawa: post.betpawaCode, sportybet: post.sportybetCode, validUntil: post.validUntil }, after: { ...data, odds: input.odds, added: input.addSelections?.length ?? 0 } });
    const fresh = await prisma.predictionPost.findUniqueOrThrow({ where: { id: post.id }, include: postInclude });
    res.json(postOut(fresh, true));
  }),
);

predictionsAdmin.post(
  '/predictions/posts/:id/status',
  requirePermission('predictions.publish'),
  route(async (req, res) => {
    const { status } = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'HIDDEN', 'ARCHIVED']) }).parse(req.body);
    const post = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) } });
    if (!post) throw ApiError.notFound();
    await prisma.predictionPost.update({ where: { id: post.id }, data: { status, publishedAt: status === 'PUBLISHED' ? post.publishedAt ?? new Date() : post.publishedAt } });
    await audit(req, { action: 'status', entityType: 'PredictionPost', entityId: post.id, summary: `“${post.title}”: ${post.status} → ${status}` });
    res.json({ ok: true, status });
  }),
);

/** The team checked the booking codes on the bookmaker just now. Only a person can say this. */
predictionsAdmin.post(
  '/predictions/posts/:id/codes-check',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const { validity } = z.object({ validity: z.enum(['VALID', 'EXPIRED']) }).parse(req.body);
    const post = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) } });
    if (!post || post.kind !== 'SLIP') throw ApiError.notFound();
    const at = new Date();
    await prisma.predictionPost.update({ where: { id: post.id }, data: { codesValidity: validity, codesCheckedAt: at } });
    await audit(req, { action: 'update', entityType: 'PredictionSlip', entityId: post.id, summary: `Booking codes checked on the bookmaker: ${validity.toLowerCase()}` });
    res.json({ validity, checkedAt: at.toISOString() });
  }),
);

/* ------------------------------ Verification ------------------------------ */

predictionsAdmin.get(
  '/predictions/verification',
  route(async (req, res) => {
    const filter = String(req.query.filter ?? 'proposed');
    const now = new Date();
    // Slips whose time is up and whose result is still open: the team checks them (won or lost).
    const timeUp: Prisma.PredictionPostWhereInput = { kind: 'SLIP', status: 'PUBLISHED', validUntil: { lt: now }, outcome: { in: ['PENDING', 'POSTPONED', 'UNDER_REVIEW'] } };
    const where: Prisma.PredictionSelectionWhereInput =
      filter === 'expired' ? { status: { in: ['PENDING', 'POSTPONED', 'UNDER_REVIEW'] }, post: timeUp }
        : filter === 'proposed' ? { status: { in: ['PENDING', 'POSTPONED'] }, proposedStatus: { not: null } }
        : filter === 'pending' ? { status: { in: ['PENDING', 'POSTPONED'] } }
          : filter === 'review' ? { status: 'UNDER_REVIEW' }
            : filter === 'settled' ? { status: { in: FINAL } }
              : {};
    const rows = await prisma.predictionSelection.findMany({
      where: filter === 'expired' ? where : { ...where, post: { status: { not: 'ARCHIVED' } } },
      include: { match: true, oddsHistory: { orderBy: { createdAt: 'desc' }, take: 5 }, post: { select: { id: true, kind: true, title: true, status: true, outcome: true, imageUrl: true } }, settlements: { orderBy: { createdAt: 'desc' }, take: 20 } },
      orderBy: [{ proposedAt: 'desc' }, { createdAt: 'desc' }],
      take: 150,
    });
    // Slips published without structured selections are settled as a whole.
    const slipFields = { id: true, title: true, imageUrl: true, outcome: true, publishedAt: true, validUntil: true, betpawaCode: true, sportybetCode: true } as const;
    const wholeSlips = filter === 'expired'
      ? await prisma.predictionPost.findMany({ where: timeUp, orderBy: { validUntil: 'asc' }, take: 50, select: slipFields })
      : filter === 'pending' || filter === 'all' ? await prisma.predictionPost.findMany({ where: { kind: 'SLIP', status: 'PUBLISHED', outcome: { in: ['PENDING', 'UNDER_REVIEW'] }, selections: { none: {} } }, orderBy: { publishedAt: 'desc' }, take: 50, select: slipFields }) : [];
    const requests = await prisma.predictionSettlement.findMany({ where: { kind: 'CHANGE_REQUEST', state: 'WAITING' }, orderBy: { createdAt: 'desc' }, include: { selection: { select: { label: true, status: true } }, post: { select: { title: true } } } });
    res.json({
      items: rows.map((s) => ({ ...selectionOut(s, true), post: s.post, history: s.settlements })),
      wholeSlips,
      requests: requests.map((r) => ({ ...r, mine: r.actorId === req.auth!.id })),
    });
  }),
);

predictionsAdmin.post(
  '/predictions/check-results',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const { postId } = z.object({ postId: z.string().optional() }).parse(req.body ?? {});
    res.json(await proposeResults({ postId, force: !!postId }));
  }),
);

const settleInput = z.object({
  status: z.enum(['WON', 'LOST', 'VOID', 'POSTPONED', 'UNDER_REVIEW']),
  evidence: z.string().trim().max(1000).optional().nullable(),
  source: z.string().trim().max(200).optional().nullable(),
  acceptProposal: z.boolean().optional(),
});

/** Applies a result to one selection (or a whole slip with no selections) and records it. */
async function applyResult(req: Request, target: { postId: string; selectionId: string | null }, from: string, to: string, evidence: string | null, source: string | null, kind: 'SETTLE' | 'APPROVE' | 'DISPUTE') {
  const now = new Date();
  const ops: Prisma.PrismaPromise<unknown>[] = [
    prisma.predictionSettlement.create({ data: { postId: target.postId, selectionId: target.selectionId, kind, fromStatus: from, toStatus: to, actorId: req.auth!.id, actorName: req.auth!.name, evidence, source } }),
  ];
  if (target.selectionId) {
    ops.push(prisma.predictionSelection.update({ where: { id: target.selectionId }, data: { status: to, settledAt: FINAL.includes(to) ? now : null, settledById: req.auth!.id, settledByName: req.auth!.name, evidence, ...(kind === 'DISPUTE' ? {} : { proposedStatus: null, proposedValue: null, proposedSource: null, proposedAt: null }) } }));
  } else {
    // A whole-slip result is the verification: who confirmed it, and when.
    ops.push(prisma.predictionPost.update({ where: { id: target.postId }, data: { outcome: to, settledAt: FINAL.includes(to) ? now : null, ...(FINAL.includes(to) ? { verifiedAt: now, verifiedById: req.auth!.id, verifiedByName: req.auth!.name } : { verifiedAt: null, verifiedById: null, verifiedByName: null }) } }));
  }
  await prisma.$transaction(ops);
  if (target.selectionId) {
    // A leg of a verified slip changed: the slip goes back for a new verification (its history stays).
    const reopened = await prisma.predictionPost.updateMany({ where: { id: target.postId, kind: 'SLIP', verifiedAt: { not: null } }, data: { verifiedAt: null, verifiedById: null, verifiedByName: null, awaitingSince: now } });
    if (reopened.count) await prisma.predictionSettlement.create({ data: { postId: target.postId, kind: 'REOPEN', fromStatus: 'VERIFIED', toStatus: 'AWAITING_VERIFICATION', actorId: req.auth!.id, actorName: req.auth!.name, evidence: 'A selection result changed after verification; the slip needs a new verification.' } });
    await refreshOutcome(target.postId);
  }
  await audit(req, { action: 'status', entityType: target.selectionId ? 'PredictionSelection' : 'PredictionSlip', entityId: target.selectionId ?? target.postId, summary: `Result ${from} → ${to}${evidence ? ` (${evidence.slice(0, 120)})` : ''}`, before: { status: from }, after: { status: to, evidence, source } });
}

/**
 * Settles. A selection not yet settled is settled straight away; a settled
 * result is never overwritten silently: the owner may change it (with a
 * reason), anyone else files a change request for the owner or a second admin.
 */
async function settle(req: Request, target: { postId: string; selectionId: string | null }, current: string, input: z.infer<typeof settleInput>, proposal?: { status: string | null; value: string | null; source: string | null }) {
  if (current === input.status) throw ApiError.conflict('It already has that result.');
  const evidence = clean(input.evidence) ?? (input.acceptProposal ? proposal?.value ?? null : null);
  const source = clean(input.source) ?? (input.acceptProposal ? proposal?.source ?? null : null);
  if (input.acceptProposal && (!proposal?.status || proposal.status !== input.status)) throw ApiError.conflict('The proposal changed; reload and check it again.');
  if (!evidence && input.status !== 'UNDER_REVIEW') throw ApiError.badRequest('Give the evidence: the final score or statistic, or where you checked it.');
  if (FINAL.includes(current)) {
    if (!clean(input.evidence)) throw ApiError.badRequest('Say why the settled result should change.');
    if (!isOwner(req.auth)) {
      const open = await prisma.predictionSettlement.findFirst({ where: { kind: 'CHANGE_REQUEST', state: 'WAITING', postId: target.postId, selectionId: target.selectionId } });
      if (open) throw ApiError.conflict('A change to this result is already waiting for review.');
      await prisma.predictionSettlement.create({ data: { postId: target.postId, selectionId: target.selectionId, kind: 'CHANGE_REQUEST', state: 'WAITING', fromStatus: current, toStatus: input.status, actorId: req.auth!.id, actorName: req.auth!.name, evidence, source } });
      await audit(req, { action: 'status', entityType: 'PredictionSelection', entityId: target.selectionId ?? target.postId, summary: `Asked to change a settled result ${current} → ${input.status}` });
      return { waitingForReview: true };
    }
  }
  await applyResult(req, target, current, input.status, evidence, source, input.status === 'UNDER_REVIEW' ? 'DISPUTE' : 'SETTLE');
  return { waitingForReview: false };
}

predictionsAdmin.post(
  '/predictions/selections/:id/settle',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const input = settleInput.parse(req.body);
    const sel = await prisma.predictionSelection.findUnique({ where: { id: String(req.params.id) } });
    if (!sel) throw ApiError.notFound();
    const r = await settle(req, { postId: sel.postId, selectionId: sel.id }, sel.status, input, { status: sel.proposedStatus, value: sel.proposedValue, source: sel.proposedSource });
    const post = await prisma.predictionPost.findUniqueOrThrow({ where: { id: sel.postId }, include: postInclude });
    res.json({ ...r, post: postOut(post, true) });
  }),
);

/** Disputes a proposal or a result: it goes Under review, with the reason recorded. */
predictionsAdmin.post(
  '/predictions/selections/:id/dispute',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const { evidence } = z.object({ evidence: z.string().trim().min(3).max(1000) }).parse(req.body);
    const sel = await prisma.predictionSelection.findUnique({ where: { id: String(req.params.id) } });
    if (!sel) throw ApiError.notFound();
    if (FINAL.includes(sel.status)) {
      const r = await settle(req, { postId: sel.postId, selectionId: sel.id }, sel.status, { status: 'UNDER_REVIEW', evidence });
      return res.json(r);
    }
    await applyResult(req, { postId: sel.postId, selectionId: sel.id }, sel.status, 'UNDER_REVIEW', evidence, null, 'DISPUTE');
    res.json({ waitingForReview: false });
  }),
);

/**
 * An admin marks a whole slip Won or Lost (it goes to the Won or Lost slips in
 * History). For a slip with matches, this stands over the automatic results.
 */
predictionsAdmin.post(
  '/predictions/posts/:id/settle',
  requirePermission('predictions.edit'),
  route(async (req, res) => {
    const input = settleInput.parse(req.body);
    const post = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) } });
    if (!post) throw ApiError.notFound();
    if (post.kind === 'TIP') throw ApiError.conflict('Tips are settled by their selection.');
    if (post.kind === 'SLIP' && FINAL.includes(input.status) && !can(req, 'predictions.publish')) throw ApiError.forbidden('Confirming a bet slip result needs the predictions.publish permission.');
    if (!FINAL.includes(post.outcome) && !clean(input.evidence)) input.evidence = `Marked ${input.status.toLowerCase().replace('_', ' ')} by ${req.auth!.name}`;
    res.json(await settle(req, { postId: post.id, selectionId: null }, post.outcome, input));
  }),
);

/** The owner, or a second admin (not the one who asked), decides a change request. */
predictionsAdmin.post(
  '/predictions/requests/:id/:decision',
  requirePermission('predictions.publish'),
  route(async (req, res) => {
    const decision = String(req.params.decision);
    if (decision !== 'approve' && decision !== 'reject') throw ApiError.notFound();
    const r = await prisma.predictionSettlement.findUnique({ where: { id: String(req.params.id) } });
    if (!r || r.kind !== 'CHANGE_REQUEST') throw ApiError.notFound();
    if (r.state !== 'WAITING') throw ApiError.conflict('This request was already decided.');
    if (r.actorId === req.auth!.id && !isOwner(req.auth)) throw ApiError.forbidden('A second admin (or the owner) must review a change you asked for.');
    const { note } = z.object({ note: z.string().trim().max(1000).optional().nullable() }).parse(req.body ?? {});
    const current = r.selectionId ? (await prisma.predictionSelection.findUnique({ where: { id: r.selectionId } }))?.status : (await prisma.predictionPost.findUnique({ where: { id: r.postId } }))?.outcome;
    if (!current) throw ApiError.notFound();
    await prisma.predictionSettlement.update({ where: { id: r.id }, data: { state: decision === 'approve' ? 'APPROVED' : 'REJECTED', reviewedById: req.auth!.id, reviewedName: req.auth!.name, reviewedAt: new Date() } });
    if (decision === 'approve') {
      if (current !== r.fromStatus) throw ApiError.conflict('The result changed since this request was made.');
      await applyResult(req, { postId: r.postId, selectionId: r.selectionId }, current, r.toStatus!, [r.evidence, note ? `Approved: ${note}` : null].filter(Boolean).join(' — ') || null, r.source, 'APPROVE');
    } else {
      await prisma.predictionSettlement.create({ data: { postId: r.postId, selectionId: r.selectionId, kind: 'REJECT', fromStatus: current, toStatus: current, actorId: req.auth!.id, actorName: req.auth!.name, evidence: clean(note) } });
      await audit(req, { action: 'status', entityType: 'PredictionSelection', entityId: r.selectionId ?? r.postId, summary: `Rejected a change ${r.fromStatus} → ${r.toStatus}` });
    }
    res.json({ ok: true });
  }),
);

/* ------------------------------ Access (age limit) ------------------------------ */

/** Admins set who may see Predictions: open to everyone (default) or an age limit. */
predictionsAdmin.put(
  '/predictions/access',
  requirePermission('predictions.publish'),
  route(async (req, res) => {
    const input = z.object({ ageGate: z.boolean(), minAge: z.number().int().min(13).max(25).default(18) }).parse(req.body);
    const before = await predictionsAccess();
    const saved = await setPredictionsAccess(input);
    await audit(req, { action: 'settings', entityType: 'PredictionsAccess', entityId: 'access', summary: input.ageGate ? `Predictions age limit on (${input.minAge}+)` : 'Predictions open to everyone (no age limit)', before, after: saved });
    res.json(saved);
  }),
);
predictionsAdmin.get('/predictions/access', route(async (_req, res) => { res.json(await predictionsAccess()); }));

/* ------------------------------ Bet Slip Settlement ------------------------------ */

const settlementInclude = { ...postInclude, settlements: { orderBy: { createdAt: 'desc' as const }, take: 60 } } satisfies Prisma.PredictionPostInclude;

/** Slips waiting for verification (with every leg, its data and history), and the ones verified lately. */
predictionsAdmin.get(
  '/predictions/settlement',
  route(async (_req, res) => {
    await expireSlips().catch(() => 0);
    const now = new Date();
    const [awaiting, verified, active] = await Promise.all([
      prisma.predictionPost.findMany({ where: awaitingWhere(now), include: settlementInclude, orderBy: [{ validUntil: 'asc' }, { publishedAt: 'asc' }], take: 100 }),
      prisma.predictionPost.findMany({ where: { kind: 'SLIP', verifiedAt: { not: null } }, include: settlementInclude, orderBy: { verifiedAt: 'desc' }, take: 30 }),
      prisma.predictionPost.count({ where: { kind: 'SLIP', status: 'PUBLISHED', verifiedAt: null, awaitingSince: null, outcome: { notIn: FINAL }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] } }),
    ]);
    const out = (p: (typeof awaiting)[number]) => ({
      ...postOut(p, true),
      suggested: { REMOVE_LEG: slipResult(p.selections.map((s) => s.status), 'REMOVE_LEG'), SLIP_VOID: slipResult(p.selections.map((s) => s.status), 'SLIP_VOID') },
      history: p.settlements.map((h) => ({ id: h.id, selectionId: h.selectionId, kind: h.kind, state: h.state, fromStatus: h.fromStatus, toStatus: h.toStatus, actorName: h.actorName, evidence: h.evidence, source: h.source, createdAt: h.createdAt.toISOString() })),
    });
    res.json({ awaiting: awaiting.map(out), verified: verified.map(out), active });
  }),
);

/** What the slip's result is, from its legs and the void rule (null when it cannot be decided yet). */
export function slipResult(legs: string[], rule: 'REMOVE_LEG' | 'SLIP_VOID' | 'MANUAL'): 'WON' | 'LOST' | 'VOID' | null {
  if (!legs.length || legs.some((s) => !FINAL.includes(s))) return null;
  if (legs.includes('LOST')) return 'LOST';
  if (legs.every((s) => s === 'VOID')) return 'VOID';
  if (legs.includes('VOID')) return rule === 'REMOVE_LEG' ? 'WON' : rule === 'SLIP_VOID' ? 'VOID' : null;
  return 'WON';
}

const confirmInput = z.object({
  voidRule: z.enum(['REMOVE_LEG', 'SLIP_VOID', 'MANUAL']).default('REMOVE_LEG'),
  status: z.enum(['WON', 'LOST', 'VOID']).optional(),
  note: z.string().trim().max(1000).optional().nullable(),
});

/**
 * An authorised admin confirms a slip's final result once every leg is
 * reviewed. Lost leg → Lost; all won → Won; void legs follow the chosen rule
 * (recorded). A verified result changes only through the owner or a change
 * request, with its history kept.
 */
predictionsAdmin.post(
  '/predictions/slips/:id/confirm',
  requirePermission('predictions.publish'),
  route(async (req, res) => {
    const input = confirmInput.parse(req.body ?? {});
    const post = await prisma.predictionPost.findUnique({ where: { id: String(req.params.id) }, include: { selections: { select: { status: true } } } });
    if (!post || post.kind !== 'SLIP') throw ApiError.notFound();
    if (post.status !== 'PUBLISHED') throw ApiError.conflict('Only a published slip can be verified.');
    const legs = post.selections.map((s) => s.status);
    const open = legs.filter((s) => !FINAL.includes(s)).length;
    if (open) throw ApiError.conflict(`${open} ${open === 1 ? 'selection is' : 'selections are'} not reviewed yet (pending, postponed or under review). Mark every selection first.`);
    const computed = legs.length ? slipResult(legs, input.voidRule) : null;
    const status = input.status ?? computed;
    if (!status) throw ApiError.badRequest(legs.length ? 'Choose the result: the void rule is “decide manually”.' : 'Choose the result for this slip.');
    const note = clean(input.note);
    if (computed && status !== computed && !note) throw ApiError.badRequest(`The selections give ${computed}. Write a note to confirm a different result.`);
    if (post.verifiedAt) {
      // A correction: never silent.
      const r = await settle(req, { postId: post.id, selectionId: null }, post.outcome, { status, evidence: note ?? undefined });
      return res.json(r);
    }
    const now = new Date();
    const from = post.outcome;
    const done = await prisma.$transaction(async (tx) => {
      const u = await tx.predictionPost.updateMany({ where: { id: post.id, verifiedAt: null }, data: { outcome: status, settledAt: now, verifiedAt: now, verifiedById: req.auth!.id, verifiedByName: req.auth!.name, voidRule: legs.includes('VOID') ? input.voidRule : null, settlementNote: note, awaitingSince: post.awaitingSince ?? now } });
      if (!u.count) return false;
      await tx.predictionSettlement.create({ data: { postId: post.id, kind: 'VERIFY', fromStatus: from === 'PENDING' ? 'AWAITING_VERIFICATION' : from, toStatus: status, actorId: req.auth!.id, actorName: req.auth!.name, evidence: note, source: legs.includes('VOID') ? `Void rule: ${input.voidRule}` : null } });
      return true;
    });
    if (!done) throw ApiError.conflict('Someone verified this slip a moment ago. Reload it.');
    await audit(req, { action: 'status', entityType: 'PredictionSlip', entityId: post.id, summary: `Verified bet slip “${post.title}”: ${status}`, before: { outcome: from }, after: { outcome: status, voidRule: input.voidRule, note } });
    const fresh = await prisma.predictionPost.findUniqueOrThrow({ where: { id: post.id }, include: postInclude });
    res.json({ waitingForReview: false, post: postOut(fresh, true) });
  }),
);

/** Runs the expiry check now (it also runs every minute on the server). */
predictionsAdmin.post(
  '/predictions/run-expiry',
  requirePermission('predictions.edit'),
  route(async (_req, res) => {
    const expired = await expireSlips();
    const reminded = await remindSlips();
    res.json({ expired, reminded });
  }),
);

/* ------------------------------ Analytics ------------------------------ */

predictionsAdmin.get(
  '/predictions/analytics',
  route(async (req, res) => {
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to ?? '')) ? String(req.query.to) : new Date().toISOString().slice(0, 10);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from ?? '')) ? String(req.query.from) : new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const kind = String(req.query.kind ?? '');
    const publisher = String(req.query.publisher ?? '');
    const q = String(req.query.q ?? '').trim().toLowerCase();

    const posts = await prisma.predictionPost.findMany({ where: { status: { not: 'DRAFT' } }, include: { selections: { include: { match: true } } } });
    const postById = new Map(posts.map((p) => [p.id, p]));
    const matchText = (m: MatchRow | null) => (m ? `${m.homeName} ${m.awayName} ${m.leagueName}`.toLowerCase() : '');
    const postOk = (p: (typeof posts)[number]) => (!kind || p.kind === kind) && (!publisher || p.createdById === publisher) && (!q || `${p.title} ${p.selections.map((s) => matchText(s.match)).join(' ')}`.toLowerCase().includes(q));
    const matchPosts = new Map<string, Set<string>>();
    for (const p of posts) for (const s of p.selections) if (s.matchId) matchPosts.set(s.matchId, (matchPosts.get(s.matchId) ?? new Set()).add(p.id));
    const matches = new Map((await prisma.predictionMatch.findMany({ where: { id: { in: [...matchPosts.keys()] } } })).map((m) => [m.id, m]));

    const views = await prisma.predictionView.findMany({ where: { day: { gte: from, lte: to } }, select: { subjectType: true, subjectId: true, contentKind: true, visitor: true, day: true, views: true } });
    const keep = views.filter((v) => {
      if (v.subjectType === 'POST') { const p = postById.get(v.subjectId); return !!p && postOk(p); }
      if (v.subjectType === 'MATCH') { const ids = [...(matchPosts.get(v.subjectId) ?? [])]; return (!kind || kind === 'PREDICTION' || kind === 'SLIP') && ids.some((id) => postOk(postById.get(id)!)); }
      return !publisher && !q && (!kind || (kind === 'TIP' && v.subjectType === 'TIPS'));
    });
    const sum = (rows: typeof keep) => rows.reduce((a, v) => a + v.views, 0);
    const uniq = (rows: typeof keep) => new Set(rows.map((v) => v.visitor)).size;
    const rank = (rows: typeof keep, label: (id: string, type: string) => string | null) => {
      const by = new Map<string, { id: string; type: string; views: number; visitors: Set<string> }>();
      for (const v of rows) { const k = `${v.subjectType}:${v.subjectId}`; const g = by.get(k) ?? { id: v.subjectId, type: v.subjectType, views: 0, visitors: new Set<string>() }; g.views += v.views; g.visitors.add(v.visitor); by.set(k, g); }
      return [...by.values()].map((g) => ({ id: g.id, type: g.type, title: label(g.id, g.type) ?? '—', views: g.views, uniqueViewers: g.visitors.size })).sort((a, b) => b.views - a.views).slice(0, 10);
    };
    const titleOf = (id: string, type: string) => (type === 'POST' ? postById.get(id)?.title ?? null : type === 'MATCH' ? (matches.get(id) ? `${matches.get(id)!.homeName} vs ${matches.get(id)!.awayName}` : null) : null);
    const days: { day: string; views: number; uniqueViewers: number }[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) {
      const key = d.toISOString().slice(0, 10);
      const rows = keep.filter((v) => v.day === key);
      days.push({ day: key, views: sum(rows), uniqueViewers: uniq(rows) });
    }
    const weekOf = (day: string) => { const d = new Date(`${day}T00:00:00Z`); const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000); return monday.toISOString().slice(0, 10); };
    const weeks = [...new Set(days.map((d) => weekOf(d.day)))].map((w) => { const rows = keep.filter((v) => weekOf(v.day) === w); return { week: w, views: sum(rows), uniqueViewers: uniq(rows) }; });

    const inRange = posts.filter((p) => postOk(p) && p.publishedAt && p.publishedAt.toISOString().slice(0, 10) >= from && p.publishedAt.toISOString().slice(0, 10) <= to);
    const statuses = inRange.flatMap((p) => (p.selections.length ? p.selections.map((s) => s.status) : [p.outcome]));
    const count = (s: string) => statuses.filter((x) => x === s).length;
    const won = count('WON'); const lost = count('LOST');
    const publishers = [...new Map(posts.map((p) => [p.createdById, p.createdByName ?? 'Team member'])).entries()].map(([id, name]) => ({ id, name }));
    res.json({
      range: { from, to },
      totals: {
        pageViews: sum(keep), uniqueViewers: uniq(keep),
        slipViews: sum(keep.filter((v) => v.contentKind === 'SLIP')), slipViewers: uniq(keep.filter((v) => v.contentKind === 'SLIP')),
        predictionViews: sum(keep.filter((v) => v.contentKind === 'PREDICTION')), predictionViewers: uniq(keep.filter((v) => v.contentKind === 'PREDICTION')),
        tipViews: sum(keep.filter((v) => v.contentKind === 'TIP')), tipViewers: uniq(keep.filter((v) => v.contentKind === 'TIP')),
      },
      mostViewedPredictions: rank(keep.filter((v) => v.contentKind === 'PREDICTION'), titleOf),
      mostViewedSlips: rank(keep.filter((v) => v.contentKind === 'SLIP'), titleOf),
      daily: days, weekly: weeks,
      published: { total: inRange.length, slips: inRange.filter((p) => p.kind === 'SLIP').length, predictions: inRange.filter((p) => p.kind === 'PREDICTION').length, tips: inRange.filter((p) => p.kind === 'TIP').length },
      results: { won, lost, void: count('VOID'), pending: count('PENDING') + count('POSTPONED'), underReview: count('UNDER_REVIEW'), accuracy: won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : null },
      publishers,
      note: 'Page views count a visitor again only after 30 minutes; unique viewers count each visitor once in the range. Visitors are anonymous salted hashes.',
    });
  }),
);

// Re-exported for tests.
export { accumulatorOutcome };
