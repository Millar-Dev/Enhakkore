import { notify } from './notifications';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { accumulatorOutcome, marketSpec, slugify } from '@enhakkore/shared';
import { env } from '../env';
import { ApiError } from '../lib/http';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { can } from '../middleware/auth';
import { matchDetail, sportsConnected } from './liveSports';
import * as sdb from './sportsDb';
import { paidSportsDbKey } from './worldClubs';
import { scheduler } from './quietScheduler';
import { ownerAccount } from './owner';
import { readJsonSetting, writeJsonSetting } from '../lib/json';

/**
 * Sports predictions: who may publish, the worldwide Predictions Community,
 * the accumulator result, the automatic result check (which only ever
 * proposes — a person settles), and privacy-conscious view counting.
 */

export const PREDICTIONS_COMMUNITY_KEY = 'GLOBAL:PREDICTIONS';
const TIP_ROLES = ['OWNER', 'ADMIN'];

/* ------------------------------ Community ------------------------------ */

/** The one worldwide Predictions Community, made on first use (owned by the Enhakkore account, starting empty). */
export async function predictionsCommunity(create = true) {
  const found = await prisma.community.findUnique({ where: { defaultKey: PREDICTIONS_COMMUNITY_KEY }, select: { id: true, slug: true, name: true } });
  if (found || !create) return found;
  const anyAdmin = await prisma.user.findFirst({ where: { role: 'ADMIN', status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  const owner = await ownerAccount(anyAdmin?.id).catch(() => null);
  if (!owner) return null;
  let slug = slugify('Predictions Community');
  if (await prisma.community.findUnique({ where: { slug }, select: { id: true } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
  const made = await prisma.community.create({
    data: {
      slug, name: 'Predictions Community', defaultKey: PREDICTIONS_COMMUNITY_KEY, kind: 'COMMUNITY', official: true, scope: 'GLOBAL',
      summary: 'Football predictions, bet slips, tips and results, worldwide. Official Enhakkore predictions are kept apart from members’ opinions. 18+.',
      description: 'The worldwide Predictions Community. Official predictions, bet slips and Live Odds & Tips come from the Enhakkore team and the community admins; members discuss in the community chat. Predictions are never guaranteed. 18+ only.',
      tags: JSON.stringify(['predictions', 'football', 'betting tips', 'bet slips']),
      status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true, accessType: 'FREE', createdById: owner,
      members: { create: { userId: owner, role: 'OWNER', status: 'ACTIVE' } },
    },
    select: { id: true, slug: true, name: true },
  });
  const subject = { subjectType: 'COMMUNITY', subjectId: made.id };
  if (!(await prisma.conversation.findUnique({ where: { subjectType_subjectId: subject } }))) {
    await prisma.conversation.create({ data: { ...subject, title: made.name, kind: 'GROUP', members: { create: { userId: owner } } } }).catch(() => undefined);
  }
  return made;
}

const CHAT_KEY = 'predictions.chat';
/** Groups inside the predictions chat stay off until the owner turns them on. */
export async function predictionsChatSettings() {
  return { groupsAllowed: false, ...(await readJsonSetting<{ groupsAllowed?: boolean }>(CHAT_KEY, {})) } as { groupsAllowed: boolean };
}
export async function setPredictionsChatSettings(next: { groupsAllowed: boolean }) {
  await writeJsonSetting(CHAT_KEY, next);
  return next;
}

/** The owner of the predictions chat: the Super Admin, or the community's Owner. */
export async function isPredictionsOwner(userId: string, platformRole?: string | null) {
  if (platformRole === 'ADMIN') return true;
  const c = await predictionsCommunity(false);
  if (!c) return false;
  const m = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId } }, select: { role: true, status: true } });
  return m?.status === 'ACTIVE' && m.role === 'OWNER';
}

/** An Owner or Admin of the Predictions Community (may publish Live Odds & Tips). */
export async function isTipAdmin(userId: string) {
  const c = await predictionsCommunity(false);
  if (!c) return false;
  const m = await prisma.communityMember.findUnique({ where: { communityId_userId: { communityId: c.id, userId } }, select: { role: true, status: true } });
  return !!m && m.status === 'ACTIVE' && TIP_ROLES.includes(m.role);
}

/** The predictions team (by permission) or a Predictions Community admin. Checked on the server. */
export async function canPublishPredictions(req: Request) {
  if (!req.auth) return false;
  if (can(req, 'predictions.create')) return true;
  return isTipAdmin(req.auth.id);
}

/** Predictions are for adults: a signed-in member whose date of birth says under 18 is refused. */
const ACCESS_KEY = 'predictions.access';
export interface PredictionsAccess { ageGate: boolean; minAge: number }
/** Who may see Predictions: open to everyone unless an admin turns on the age limit. */
export async function predictionsAccess(): Promise<PredictionsAccess> {
  return { ageGate: false, minAge: 18, ...(await readJsonSetting<Partial<PredictionsAccess>>(ACCESS_KEY, {})) };
}
export async function setPredictionsAccess(next: PredictionsAccess) {
  await writeJsonSetting(ACCESS_KEY, next);
  return next;
}

/** Applies the admin's age limit, when it is on, to signed-in members with a date of birth. */
export async function assertAdult(req: Request) {
  if (!req.auth) return;
  const access = await predictionsAccess();
  if (!access.ageGate) return;
  const u = await prisma.user.findUnique({ where: { id: req.auth.id }, select: { dateOfBirth: true } });
  if (!u?.dateOfBirth) return;
  const age = (Date.now() - u.dateOfBirth.getTime()) / (365.25 * 86_400_000);
  if (age < access.minAge) throw ApiError.forbidden(`Predictions and betting content are for people aged ${access.minAge}+ only.`);
}

/* ------------------------------ Fixtures ------------------------------ */

export function fixtureSearchAvailable() {
  return !!paidSportsDbKey() && process.env.SPORTS_PROVIDER !== 'api-football';
}

/** A match typed in by the team (no data provider): kept once per teams and kick-off, so posts on it group together. */
export async function upsertManualMatch(m: { home: string; away: string; league?: string | null; kickoffAt: string }) {
  const home = m.home.trim();
  const away = m.away.trim();
  if (!home || !away) throw ApiError.badRequest('Type both teams.');
  if (home.toLowerCase() === away.toLowerCase()) throw ApiError.badRequest('The two teams must be different.');
  const kick = new Date(m.kickoffAt);
  if (Number.isNaN(kick.getTime())) throw ApiError.badRequest('Give the kick-off date and time.');
  // The data provider knows the match: follow it from there (crests, live score, automatic result).
  const found = await providerEventFor(home, away, kick);
  if (found) return upsertMatch(String(found));
  const eventId = `${slugify(home)}~${slugify(away)}~${kick.toISOString().slice(0, 16)}`.slice(0, 190);
  const league = m.league?.trim() || 'Other matches';
  return prisma.predictionMatch.upsert({
    where: { source_eventId: { source: 'MANUAL', eventId } },
    create: { source: 'MANUAL', eventId, leagueName: league, homeName: home, awayName: away, kickoffAt: kick },
    update: m.league?.trim() ? { leagueName: league } : {},
  });
}

/** The provider's event id for a typed match, or null (never waits more than 8 seconds). */
async function providerEventFor(home: string, away: string, kick: Date) {
  if (!fixtureSearchAvailable()) return null;
  try {
    return await Promise.race([sdb.findEvent(home, away, kick), new Promise<null>((r) => setTimeout(() => r(null), 8_000).unref())]);
  } catch { return null; }
}

/**
 * Typed matches whose kick-off is near: look them up at the data provider and,
 * when found, move their selections onto the real fixture so they are settled
 * automatically like any other.
 */
export async function linkManualMatches() {
  if (!fixtureSearchAvailable()) return 0;
  const soon = new Date(Date.now() + 2 * 86_400_000);
  const stale = new Date(Date.now() - 3 * 3_600_000);
  const rows = await prisma.predictionMatch.findMany({
    where: { source: 'MANUAL', kickoffAt: { lte: soon, gte: new Date(Date.now() - 10 * 86_400_000) }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: stale } }], selections: { some: { status: { in: ['PENDING', 'POSTPONED'] } } } },
    take: 25,
  });
  let linked = 0;
  for (const m of rows) {
    const id = await providerEventFor(m.homeName, m.awayName, m.kickoffAt);
    if (!id) { await prisma.predictionMatch.update({ where: { id: m.id }, data: { lastCheckedAt: new Date() } }); continue; }
    const real = await upsertMatch(String(id)).catch(() => null);
    if (!real) continue;
    await prisma.predictionSelection.updateMany({ where: { matchId: m.id }, data: { matchId: real.id } });
    await prisma.predictionMatch.delete({ where: { id: m.id } }).catch(() => undefined);
    linked += 1;
  }
  return linked;
}

/** Saves (or refreshes) a real fixture from the data provider. Nothing is typed in by hand. */
export async function upsertMatch(eventId: string) {
  if (!/^\d{1,12}$/.test(eventId)) throw ApiError.badRequest('That fixture id is not valid.');
  if (!fixtureSearchAvailable()) throw ApiError.conflict('Picking fixtures needs the sports data connection (TheSportsDB key).');
  const snap = await sdb.eventSnapshot(Number(eventId)).catch((e: unknown) => {
    throw ApiError.conflict(e instanceof Error ? `The sports data service did not answer: ${e.message}` : 'The sports data service did not answer.');
  });
  if (!snap) throw ApiError.notFound('That fixture was not found at the sports data provider.');
  const f = snap.fixture;
  const sport = /soccer/i.test(snap.sport) ? 'football' : snap.sport.toLowerCase().replace(/ /g, '-');
  const data = {
    sport, leagueId: f.league.id ? String(f.league.id) : null, leagueName: f.league.name || 'Football', leagueLogo: f.league.logo || null, round: f.league.round, season: snap.season,
    homeId: f.home.id ? String(f.home.id) : null, homeName: f.home.name, homeLogo: f.home.logo || null,
    awayId: f.away.id ? String(f.away.id) : null, awayName: f.away.name, awayLogo: f.away.logo || null,
    kickoffAt: new Date(f.date), venue: f.venue, status: matchStatus(f), homeScore: intOrNull(f.score.home), awayScore: intOrNull(f.score.away), lastCheckedAt: new Date(),
  };
  return prisma.predictionMatch.upsert({ where: { source_eventId: { source: 'THESPORTSDB', eventId } }, create: { source: 'THESPORTSDB', eventId, ...data }, update: data });
}

const intOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null);
type DetailFixture = { finished: boolean; live: boolean; status: string; score: { home: unknown; away: unknown } };
function matchStatus(f: DetailFixture) {
  if (f.finished) return 'FT';
  if (f.live) return 'LIVE';
  if (/^(PST|POSTPONED)$/i.test(f.status)) return 'POSTPONED';
  if (/^(CANC|CANCELLED|ABD|ABANDONED|AWD|WO)$/i.test(f.status)) return 'CANCELLED';
  return 'NS';
}

/* ------------------------------ Results ------------------------------ */

/** Works out and stores a post's overall result from its required selections. */
export async function refreshOutcome(postId: string) {
  const post = await prisma.predictionPost.findUnique({ where: { id: postId }, include: { selections: { select: { status: true } } } });
  if (!post || !post.selections.length) return post?.outcome ?? 'PENDING';
  // An admin marked the whole slip Won or Lost: that stands.
  const manual = await prisma.predictionSettlement.findFirst({ where: { postId, selectionId: null, kind: { in: ['SETTLE', 'APPROVE', 'VERIFY'] }, createdAt: { gte: (await prisma.predictionSettlement.findFirst({ where: { postId, kind: 'REOPEN' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt ?? new Date(0) } }, select: { id: true } });
  if (manual) return post.outcome;
  const outcome = accumulatorOutcome(post.selections.map((s) => s.status));
  if (outcome !== post.outcome) {
    const settled = ['WON', 'LOST', 'VOID'].includes(outcome);
    await prisma.predictionPost.update({ where: { id: postId }, data: { outcome, settledAt: settled ? new Date() : null } });
  }
  return outcome;
}

type Detail = NonNullable<Awaited<ReturnType<typeof matchDetail>>>;
interface Sel { market: string; pick: string; line: number | null; scope: string; playerName: string | null }
export interface Proposal { status: 'WON' | 'LOST' | 'VOID' | 'POSTPONED'; value: string; source: string }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
function samePlayer(a: string, b: string) {
  const x = norm(a); const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const lastX = x.split(' ').pop()!; const lastY = y.split(' ').pop()!;
  return lastX.length > 2 && lastX === lastY && (x.includes(y.split(' ')[0]!) || y.includes(x.split(' ')[0]!) || x.split(' ').length === 1 || y.split(' ').length === 1);
}

function overUnder(total: number, pick: string, line: number): Proposal['status'] {
  if (total === line) return 'VOID';
  return (pick === 'OVER' ? total > line : total < line) ? 'WON' : 'LOST';
}

/** One statistic for the match, a team, or both, when the provider sent it. */
function statTotal(d: Detail, names: string[], scope: string) {
  const stats = (d as { statistics?: { items: { type: string; value: unknown }[] }[] }).statistics ?? [];
  if (stats.length !== 2) return null;
  const pick = (side: 0 | 1) => {
    const items = stats[side]!.items.filter((it) => names.includes(it.type.toLowerCase().trim()));
    if (!items.length) return null;
    return items.reduce((acc, it) => acc + (parseFloat(String(it.value ?? 0)) || 0), 0);
  };
  const h = pick(0); const a = pick(1);
  if (h === null || a === null) return null;
  return scope === 'HOME' ? h : scope === 'AWAY' ? a : h + a;
}

/**
 * What the real result says about one selection, or null when the provider
 * does not supply what is needed (the selection then waits for a person).
 */
export function evaluate(sel: Sel, d: Detail): Proposal | null {
  const f = d.fixture as DetailFixture & { home: { id: number }; away: { id: number } };
  const src = 'TheSportsDB';
  if (matchStatus(f) === 'POSTPONED' || matchStatus(f) === 'CANCELLED') return { status: 'POSTPONED', value: `Match ${f.status.toLowerCase()}`, source: src };
  if (!f.finished) return null;
  const h = typeof f.score.home === 'number' ? f.score.home : null;
  const a = typeof f.score.away === 'number' ? f.score.away : null;
  if (h === null || a === null) return null;
  const score = `Final score ${h}–${a}`;
  const spec = marketSpec(sel.market);
  switch (sel.market) {
    case 'MATCH_RESULT': {
      const r = h > a ? 'HOME' : h < a ? 'AWAY' : 'DRAW';
      return { status: r === sel.pick ? 'WON' : 'LOST', value: score, source: src };
    }
    case 'DOUBLE_CHANCE': {
      const r = h > a ? 'HOME' : h < a ? 'AWAY' : 'DRAW';
      const ok = sel.pick === 'HOME_DRAW' ? r !== 'AWAY' : sel.pick === 'AWAY_DRAW' ? r !== 'HOME' : r !== 'DRAW';
      return { status: ok ? 'WON' : 'LOST', value: score, source: src };
    }
    case 'DRAW_NO_BET': {
      if (h === a) return { status: 'VOID', value: `${score}: a draw, stake returned`, source: src };
      return { status: (h > a ? 'HOME' : 'AWAY') === sel.pick ? 'WON' : 'LOST', value: score, source: src };
    }
    case 'HANDICAP': {
      if (sel.line == null) return null;
      const adj = h + sel.line - a;
      const r = adj > 0 ? 'HOME' : adj < 0 ? 'AWAY' : 'DRAW';
      return { status: r === sel.pick ? 'WON' : 'LOST', value: `${score} (with handicap ${sel.line > 0 ? '+' : ''}${sel.line}: ${h + sel.line}–${a})`, source: src };
    }
    case 'BTTS': {
      const both = h > 0 && a > 0;
      return { status: both === (sel.pick === 'YES') ? 'WON' : 'LOST', value: score, source: src };
    }
    case 'GOALS': {
      if (sel.line == null || (sel.pick !== 'OVER' && sel.pick !== 'UNDER')) return null;
      const total = sel.scope === 'HOME' ? h : sel.scope === 'AWAY' ? a : h + a;
      return { status: overUnder(total, sel.pick, sel.line), value: `${score} (${total} goal${total === 1 ? '' : 's'}${sel.scope === 'MATCH' ? '' : ' for the team'})`, source: src };
    }
    case 'PLAYER_SCORE': {
      if (!sel.playerName) return null;
      const goals = d.events.filter((e) => e.type === 'Goal' && !/missed/i.test(e.detail));
      if (h + a === 0) return { status: 'LOST', value: `${score}: no goals`, source: src };
      // The timeline must account for every goal, or a scorer could be missing.
      if (goals.length < h + a) return null;
      const byPlayer = goals.filter((g) => g.player && !/own/i.test(g.detail) && samePlayer(g.player, sel.playerName!));
      const ordered = [...goals].sort((x, y) => (x.minute ?? 0) - (y.minute ?? 0) || (x.extra ?? 0) - (y.extra ?? 0));
      const first = ordered[0]; const last = ordered[ordered.length - 1];
      const scorers = ordered.map((g) => `${g.player ?? '?'} ${g.minute}′${/own/i.test(g.detail) ? ' (og)' : ''}`).join(', ');
      const hit = sel.pick === 'FIRST' ? !!first && byPlayer.includes(first) : sel.pick === 'LAST' ? !!last && byPlayer.includes(last) : byPlayer.length > 0;
      return { status: hit ? 'WON' : 'LOST', value: `Goals: ${scorers}`, source: `${src} match timeline` };
    }
    default: {
      if (!spec?.stat || sel.line == null || (sel.pick !== 'OVER' && sel.pick !== 'UNDER')) return null;
      const total = statTotal(d, spec.stat, sel.scope);
      if (total === null) return null;
      return { status: overUnder(total, sel.pick, sel.line), value: `${spec.label}: ${total}${sel.scope === 'MATCH' ? ' in the match' : ' for the team'}`, source: `${src} match statistics` };
    }
  }
}

const AUTO = 'Automatic result check';

/**
 * Checks finished fixtures and settles their pending selections from the real
 * result: a won pick is marked Won, a lost one Lost (void lines and postponed
 * matches too). Every result is recorded with its evidence and source; a
 * selection the data cannot decide (a statistic the provider does not send)
 * waits for a person. An admin can still dispute or change any result.
 */
export async function proposeResults(opts: { postId?: string; force?: boolean } = {}) {
  if (!sportsConnected()) return { checked: 0, settled: 0, proposed: 0, unavailable: 0, note: 'The sports data service is not connected.' };
  await linkManualMatches().catch(() => 0);
  const since = new Date(Date.now() - (opts.force ? 0 : 105) * 60_000);
  const rows = await prisma.predictionSelection.findMany({
    where: { status: { in: ['PENDING', 'POSTPONED'] }, match: { source: 'THESPORTSDB', kickoffAt: { lte: since } }, ...(opts.postId ? { postId: opts.postId } : {}), post: { status: { in: ['PUBLISHED', 'HIDDEN'] } } },
    include: { match: true },
    take: 300,
  });
  const byMatch = new Map<string, typeof rows>();
  for (const r of rows) byMatch.set(r.match!.eventId, [...(byMatch.get(r.match!.eventId) ?? []), r]);
  let settled = 0; let unavailable = 0;
  const touched = new Set<string>();
  for (const [eventId, sels] of byMatch) {
    let d: Detail | null = null;
    try { d = await matchDetail(Number(eventId)); } catch { d = null; }
    if (!d) { unavailable += sels.length; continue; }
    const f = d.fixture as DetailFixture;
    await prisma.predictionMatch.update({ where: { id: sels[0]!.matchId! }, data: { status: matchStatus(f), homeScore: intOrNull(f.score.home), awayScore: intOrNull(f.score.away), lastCheckedAt: new Date() } }).catch(() => undefined);
    for (const s of sels) {
      const p = evaluate(s, d);
      if (!p) { unavailable += 1; continue; }
      if (s.status === p.status) continue;
      const final = p.status !== 'POSTPONED';
      await prisma.$transaction([
        prisma.predictionSelection.update({ where: { id: s.id }, data: { status: p.status, settledAt: final ? new Date() : null, settledById: null, settledByName: AUTO, evidence: p.value, proposedStatus: null, proposedValue: null, proposedSource: p.source, proposedAt: new Date() } }),
        prisma.predictionSettlement.create({ data: { postId: s.postId, selectionId: s.id, kind: 'SETTLE', fromStatus: s.status, toStatus: p.status, evidence: p.value, source: p.source, actorName: AUTO } }),
      ]);
      touched.add(s.postId);
      if (final) settled += 1;
    }
  }
  for (const id of touched) await refreshOutcome(id);
  return { checked: rows.length, settled, proposed: settled, unavailable };
}

/* ------------------------------ Bet slip expiry ------------------------------ */

/**
 * Slips whose admin-set expiry has passed become "Expired / Awaiting
 * verification": they leave the active lists and wait in Bet Slip Settlement.
 * Reaching the expiry never decides a result. Safe to run any number of times:
 * a slip is moved once (guarded on `awaitingSince`), and verified slips are
 * never touched.
 */
export async function expireSlips(now = new Date()) {
  const due = await prisma.predictionPost.findMany({ where: { kind: 'SLIP', status: 'PUBLISHED', validUntil: { lte: now }, awaitingSince: null, verifiedAt: null }, select: { id: true, title: true, createdById: true } });
  let moved = 0;
  for (const p of due) {
    const r = await prisma.predictionPost.updateMany({ where: { id: p.id, awaitingSince: null, verifiedAt: null }, data: { awaitingSince: now } });
    if (!r.count) continue;
    moved += 1;
    await prisma.predictionSettlement.create({ data: { postId: p.id, kind: 'EXPIRED', fromStatus: 'ACTIVE', toStatus: 'AWAITING_VERIFICATION', actorName: 'Expiry check', evidence: 'The expiry time set by the publisher was reached. No result is decided by this.' } });
    await notify({ userId: p.createdById, type: 'SYSTEM_ALERT', title: 'Bet slip ready to verify', body: `“${p.title}” has expired and is waiting in Bet Slip Settlement.`, link: '/admin/predictions?tab=settlement', dedupeKey: `slip-expired:${p.id}` }).catch(() => undefined);
  }
  return moved;
}

/** Reminds the publisher before a slip expires, when they asked for it (sent once). */
export async function remindSlips(now = new Date()) {
  const rows = await prisma.predictionPost.findMany({ where: { kind: 'SLIP', status: 'PUBLISHED', reminderMinutes: { not: null }, reminderSentAt: null, validUntil: { gt: now } }, select: { id: true, title: true, createdById: true, validUntil: true, reminderMinutes: true } });
  let sent = 0;
  for (const p of rows) {
    if (p.validUntil!.getTime() - p.reminderMinutes! * 60_000 > now.getTime()) continue;
    const r = await prisma.predictionPost.updateMany({ where: { id: p.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (!r.count) continue;
    sent += 1;
    await notify({ userId: p.createdById, type: 'SYSTEM_ALERT', title: 'Bet slip expires soon', body: `“${p.title}” expires in about ${p.reminderMinutes} minutes.`, link: '/admin/predictions?tab=settlement', dedupeKey: `slip-reminder:${p.id}` }).catch(() => undefined);
  }
  return sent;
}

/** When the next slip expires or its reminder falls due (null: nothing waiting). */
export async function nextSlipDue(now = new Date()): Promise<Date | null> {
  const [expiring, reminders] = await Promise.all([
    prisma.predictionPost.findFirst({ where: { kind: 'SLIP', status: 'PUBLISHED', validUntil: { not: null }, awaitingSince: null, verifiedAt: null }, orderBy: { validUntil: 'asc' }, select: { validUntil: true } }),
    prisma.predictionPost.findMany({ where: { kind: 'SLIP', status: 'PUBLISHED', reminderMinutes: { not: null }, reminderSentAt: null, validUntil: { gt: now } }, select: { validUntil: true, reminderMinutes: true } }),
  ]);
  const times = reminders.map((p) => p.validUntil!.getTime() - p.reminderMinutes! * 60_000);
  if (expiring?.validUntil) times.push(expiring.validUntil.getTime());
  return times.length ? new Date(Math.min(...times)) : null;
}

let started = false;
/** Every 10 minutes: settle finished fixtures from the real results. Every minute: slip expiry and reminders. */
export function startPredictionChecks() {
  if (started || env.nodeEnv === 'test') return;
  started = true;
  // Settlement proposals ask the sports provider; they wait while nobody is using Enhakkore.
  scheduler.register({ name: 'prediction-results', everyMs: 10 * 60_000, run: () => proposeResults() });
  const slips = () => expireSlips().then(() => remindSlips());
  void slips().catch((e) => console.error('[slips]', e));
  scheduler.register({ name: 'slips', everyMs: 60_000, run: slips, nextDue: () => nextSlipDue() });
}

/* ------------------------------ Views ------------------------------ */

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;
export function visitorOf(req: Request) {
  const basis = req.auth?.id ? `u:${req.auth.id}` : `a:${req.ip ?? ''}|${String(req.headers['user-agent'] ?? '').slice(0, 200)}`;
  return createHash('sha256').update(`${env.jwtSecret}:predictions:${basis}`).digest('hex').slice(0, 32);
}

/**
 * Counts a view. One row per item, visitor and day: unique viewers are rows,
 * page views add up, but a visitor counts again only 30 minutes after their
 * last counted view, so refreshing does not inflate anything.
 */
export async function recordView(req: Request, subjectType: string, subjectId: string, contentKind: string) {
  if (BOT.test(String(req.headers['user-agent'] ?? ''))) return false;
  const visitor = visitorOf(req);
  const day = new Date().toISOString().slice(0, 10);
  const key = { subjectType_subjectId_visitor_day: { subjectType, subjectId, visitor, day } };
  const row = await prisma.predictionView.findUnique({ where: key });
  if (!row) {
    await prisma.predictionView.create({ data: { subjectType, subjectId, contentKind, visitor, day } }).catch(() => undefined);
    return true;
  }
  if (Date.now() - row.lastAt.getTime() < 30 * 60_000) return false;
  await prisma.predictionView.update({ where: { id: row.id }, data: { views: { increment: 1 }, lastAt: new Date() } });
  return true;
}

/**
 * Who opened or copied a slip (for the predictions admins and the owner).
 * A person is counted once a day per slip; a copy once per bookmaker.
 */
export async function recordAudience(req: Request, postId: string, action: 'VIEW' | 'COPY', bookmaker = '') {
  if (BOT.test(String(req.headers['user-agent'] ?? ''))) return false;
  const visitor = visitorOf(req);
  const user = req.auth ? await prisma.user.findUnique({ where: { id: req.auth.id }, select: { name: true, username: true } }) : null;
  const key = { postId_action_visitor_bookmaker: { postId, action, visitor, bookmaker } };
  const row = await prisma.predictionAudience.findUnique({ where: key });
  const who = { userId: req.auth?.id ?? null, userName: user ? (user.username ? `@${user.username}` : user.name) : null };
  if (!row) {
    await prisma.predictionAudience.create({ data: { postId, action, visitor, bookmaker, ...who } }).catch(() => undefined);
    return true;
  }
  if (action === 'VIEW' && Date.now() - row.lastAt.getTime() < 30 * 60_000) return false;
  await prisma.predictionAudience.update({ where: { id: row.id }, data: { count: { increment: 1 }, lastAt: new Date(), ...(who.userId ? who : {}) } });
  return true;
}

/** Views and copies per slip: people, anonymous visitors and totals. */
export async function audienceCounts(postIds: string[]) {
  if (!postIds.length) return new Map<string, { views: number; viewers: number; copies: number; copiers: number }>();
  const rows = await prisma.predictionAudience.findMany({ where: { postId: { in: postIds } }, select: { postId: true, action: true, visitor: true, count: true } });
  const out = new Map<string, { views: number; viewers: number; copies: number; copiers: number }>();
  const seen = new Map<string, Set<string>>();
  for (const r of rows) {
    const c = out.get(r.postId) ?? { views: 0, viewers: 0, copies: 0, copiers: 0 };
    const k = `${r.postId}:${r.action}`;
    const set = seen.get(k) ?? new Set<string>();
    if (r.action === 'VIEW') { c.views += r.count; if (!set.has(r.visitor)) c.viewers += 1; } else { c.copies += r.count; if (!set.has(r.visitor)) c.copiers += 1; }
    set.add(r.visitor); seen.set(k, set);
    out.set(r.postId, c);
  }
  return out;
}

export async function audienceList(postId: string) {
  const rows = await prisma.predictionAudience.findMany({ where: { postId }, orderBy: { lastAt: 'desc' }, take: 500 });
  const named = (action: string) => rows.filter((r) => r.action === action && r.userName).map((r) => ({ userId: r.userId, name: r.userName!, count: r.count, bookmaker: r.bookmaker || null, firstAt: r.firstAt.toISOString(), lastAt: r.lastAt.toISOString() }));
  const anon = (action: string) => new Set(rows.filter((r) => r.action === action && !r.userName).map((r) => r.visitor)).size;
  return { viewers: named('VIEW'), anonymousViewers: anon('VIEW'), copiers: named('COPY'), anonymousCopiers: anon('COPY') };
}
