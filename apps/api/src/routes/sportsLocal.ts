import { Router } from 'express';
import { z } from 'zod';
import { FOOTBALL_LEAGUES, slugify } from '@enhakkore/shared';
import { ApiError, route } from '../lib/http';
import { eatDate, eatDayStart } from '../lib/eatDay';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import type { Request } from 'express';
import { can, requireAuth } from '../middleware/auth';
import { audit } from '../services/audit';
import { notifyStaff } from '../services/notifications';
import { fixturesOn, sportsConnected, type Fixture } from '../services/liveSports';
import { leaguesList } from '../services/leaguesList';
import { emitSports } from '../realtime/socket';

/**
 * Leagues & Competitions: local competitions run on Enhakkore (club cups,
 * school and college tournaments, community cups, open competitions and
 * friendly challenges) next to the professional ones from the live data
 * provider; one Fixtures & Results view for both; and "Remind me" on a match.
 * The organiser enters teams, fixtures and results; nothing is invented.
 */
export const localSportsPublic = Router();
export const localSportsMember = Router();
export const localSportsAdmin = Router();
localSportsMember.use(requireAuth);
localSportsAdmin.use(requireAuth);
// Scores and teams are not entered by members: fixtures, results and tables
// come from the live data service. Only the Enhakkore team may manage the
// few competitions kept on the platform.
localSportsMember.use('/sports/competitions', (req, _res, next) => (staff(req) ? next() : next(ApiError.forbidden('Matches and results come from the live data service and cannot be added by members.'))));

export const LOCAL_KINDS = ['KNOCKOUT_CUP', 'CLUB_TOURNAMENT', 'OPEN', 'SCHOOL', 'COMMUNITY', 'CHALLENGE'] as const;
const KIND_LABEL: Record<string, string> = { KNOCKOUT_CUP: 'Knockout Cup', CLUB_TOURNAMENT: 'Club Tournament', OPEN: 'Open Competition', SCHOOL: 'School/College', COMMUNITY: 'Community Tournament', CHALLENGE: 'Friendly Challenge' };
/** Competitions filter: Cups, Tournaments, Challenges. */
const TYPE_KINDS: Record<string, string[]> = { cups: ['KNOCKOUT_CUP'], tournaments: ['CLUB_TOURNAMENT', 'OPEN', 'SCHOOL', 'COMMUNITY'], challenges: ['CHALLENGE'] };

// Changing a competition needs the right to edit communities or activities; a
// view-only right in those sections (Customer Support's activities.view) does not
// count. `can` also applies the two-step hold and ignores own-listing roles.
const staff = (req: Request) => can(req, 'communities.edit') || can(req, 'activities.edit');
const staffViewer = (req: Request) => staff(req) || can(req, 'communities.view') || can(req, 'activities.view');
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

type Comp = { id: string; slug: string; name: string; kind: string; sport: string; countryCode: string | null; region: string | null; summary: string | null; coverImage: string | null; startsAt: Date | null; endsAt: Date | null; status: string; featured: boolean; createdById: string };
function compCard(c: Comp & { _count?: { teams: number } }) {
  return { source: 'LOCAL' as const, slug: c.slug, name: c.name, kind: c.kind, kindLabel: KIND_LABEL[c.kind] ?? c.kind, sport: c.sport, countryCode: c.countryCode, region: c.region, summary: c.summary, logo: c.coverImage, startsAt: c.startsAt, endsAt: c.endsAt, status: c.status, featured: c.featured, teams: c._count?.teams ?? null, href: `/experiences/sports/clubs/c/${c.slug}` };
}

type MatchRow = { id: string; kickoffAt: Date; status: string; round: string | null; venue: string | null; homeScore: number | null; awayScore: number | null; homeTeam: { name: string; logoUrl: string | null }; awayTeam: { name: string; logoUrl: string | null }; competition: { name: string; slug: string; coverImage: string | null } };
/** A local match in the same shape as a live-data fixture, so one list shows both. */
function localFixture(m: MatchRow): Fixture & { source: 'LOCAL'; localSlug: string } {
  const finished = m.status === 'FINISHED';
  return {
    id: m.id as unknown as number, date: m.kickoffAt.toISOString(), status: finished ? 'FT' : m.status === 'LIVE' ? 'LIVE' : m.status === 'POSTPONED' ? 'PST' : m.status === 'CANCELLED' ? 'CANC' : 'NS',
    statusText: m.status, minute: null, live: m.status === 'LIVE', finished,
    league: { id: 0, name: m.competition.name, logo: m.competition.coverImage ?? '', slug: null, round: m.round },
    home: { id: 0, name: m.homeTeam.name, logo: m.homeTeam.logoUrl ?? '' }, away: { id: 0, name: m.awayTeam.name, logo: m.awayTeam.logoUrl ?? '' },
    score: { home: m.homeScore, away: m.awayScore }, venue: m.venue, source: 'LOCAL', localSlug: m.competition.slug,
  };
}
const MATCH_INCLUDE = { homeTeam: { select: { name: true, logoUrl: true } }, awayTeam: { select: { name: true, logoUrl: true } }, competition: { select: { name: true, slug: true, coverImage: true } } } as const;

/** Competitions: the provider's cups (and, with All, its tournaments) plus local ones. */
localSportsPublic.get(
  '/sports/competitions',
  route(async (req, res) => {
    const type = str(req.query.type) ?? 'all';
    const q = str(req.query.q);
    const kinds = TYPE_KINDS[type];
    const local = await prisma.sportsCompetition.findMany({
      where: { status: { in: ['PUBLISHED', 'COMPLETED'] }, ...(kinds ? { kind: { in: kinds } } : {}), ...(q ? { name: textContains(q) } : {}) },
      include: { _count: { select: { teams: true } } },
      orderBy: [{ featured: 'desc' }, { startsAt: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    let provider: { slug: string; name: string; country: string | null; logo: string | null; level: string }[] = [];
    if (type === 'all' || type === 'cups') {
      const cups = FOOTBALL_LEAGUES.filter((l) => l.level === 'CUP');
      const info = sportsConnected() ? await leaguesList().catch(() => []) : [];
      provider = cups.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase())).map((c) => ({ slug: c.slug, name: c.name, country: c.country, level: c.level, logo: info.find((i) => i.slug === c.slug)?.logo ?? null }));
    }
    res.json({ connected: sportsConnected(), provider: provider.map((p) => ({ source: 'PROVIDER', ...p, kindLabel: 'Knockout Cup', href: `/experiences/sports/clubs/${p.slug}` })), local: local.map(compCard) });
  }),
);

/** A local competition: teams, fixtures, results and (from finished matches) the table. */
localSportsPublic.get(
  '/sports/local/:slug',
  route(async (req, res) => {
    const c = await prisma.sportsCompetition.findFirst({ where: { slug: req.params.slug, status: { in: ['PUBLISHED', 'COMPLETED'] } }, include: { teams: { orderBy: { name: 'asc' } }, _count: { select: { teams: true } } } });
    if (!c && !staffViewer(req)) throw ApiError.notFound('That competition is not available.');
    const comp = c ?? (await prisma.sportsCompetition.findUnique({ where: { slug: req.params.slug }, include: { teams: { orderBy: { name: 'asc' } }, _count: { select: { teams: true } } } }));
    if (!comp) throw ApiError.notFound();
    const matches = await prisma.sportsCompetitionMatch.findMany({ where: { competitionId: comp.id }, include: MATCH_INCLUDE, orderBy: { kickoffAt: 'asc' } });
    const table = new Map(comp.teams.map((t) => [t.id, { team: { id: t.id, name: t.name, logo: t.logoUrl }, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 }]));
    for (const m of matches) {
      if (m.status !== 'FINISHED' || m.homeScore === null || m.awayScore === null) continue;
      const h = table.get(m.homeTeamId); const a = table.get(m.awayTeamId);
      if (!h || !a) continue;
      h.played++; a.played++; h.goalsFor += m.homeScore; h.goalsAgainst += m.awayScore; a.goalsFor += m.awayScore; a.goalsAgainst += m.homeScore;
      if (m.homeScore > m.awayScore) { h.won++; a.lost++; h.points += 3; } else if (m.homeScore < m.awayScore) { a.won++; h.lost++; a.points += 3; } else { h.drawn++; a.drawn++; h.points++; a.points++; }
    }
    const standings = [...table.values()].map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst })).sort((x, y) => y.points - x.points || y.goalDifference - x.goalDifference || y.goalsFor - x.goalsFor || x.team.name.localeCompare(y.team.name)).map((r, i) => ({ rank: i + 1, ...r }));
    const isOrganiser = staff(req);
    res.json({
      competition: { ...compCard(comp), description: comp.description }, teams: comp.teams.map((t) => ({ id: t.id, name: t.name, logo: t.logoUrl })),
      fixtures: matches.filter((m) => m.status !== 'FINISHED').map((m) => ({ ...localFixture(m), matchId: m.id, homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId })),
      results: matches.filter((m) => m.status === 'FINISHED').reverse().map((m) => ({ ...localFixture(m), matchId: m.id })),
      standings: comp.kind === 'KNOCKOUT_CUP' || comp.kind === 'CHALLENGE' || !standings.some((s) => s.played) ? [] : standings,
      isOrganiser,
    });
  }),
);

/**
 * Fixtures & Results for a range of days: the live provider's (followed competitions) and local ones.
 * The days are East Africa days, the product's day, and "today" is read from Date.now (so tests can
 * fix the instant). Counted from the UTC date, the days ran from 03:00 to 03:00, and between 00:00
 * and 03:00 "today" asked the providers for yesterday's matches.
 */
localSportsPublic.get(
  '/sports/schedule',
  route(async (req, res) => {
    const mode = str(req.query.mode) === 'results' ? 'results' : 'fixtures';
    const league = str(req.query.league);
    const range = str(req.query.range) ?? 'week';
    const day = 86_400_000;
    const today = eatDayStart(eatDate(Date.now())).getTime();
    const [from, to] = range === 'today' ? [today, today + day] : range === 'next' ? [today + 7 * day, today + 14 * day] : range === 'last' ? [today - 7 * day, today] : mode === 'results' ? [today - 7 * day, today + day] : [today, today + 7 * day];
    const localOnly = league?.startsWith('local:');
    const local = await prisma.sportsCompetitionMatch.findMany({
      where: { kickoffAt: { gte: new Date(from), lt: new Date(to) }, competition: { status: { in: ['PUBLISHED', 'COMPLETED'] }, ...(localOnly ? { slug: league!.slice(6) } : {}) }, ...(mode === 'results' ? { status: 'FINISHED' } : { status: { not: 'FINISHED' } }) },
      include: MATCH_INCLUDE, orderBy: { kickoffAt: mode === 'results' ? 'desc' : 'asc' }, take: 200,
    });
    let provider: Fixture[] = [];
    let unavailable: string | null = null;
    if (!localOnly) {
      if (!sportsConnected()) unavailable = 'Live scores for professional leagues are not connected yet.';
      else {
        try {
          const days = Math.min(8, Math.round((to - from) / day));
          // fixturesOn takes an East Africa date on both providers (API-Football is asked with
          // timezone=Africa/Dar_es_Salaam; TheSportsDB's UTC lists are joined into East Africa days).
          const lists = await Promise.all(Array.from({ length: days }, (_, i) => fixturesOn(eatDate(from + i * day), league || undefined).catch(() => [] as Fixture[])));
          provider = lists.flat().filter((f) => (mode === 'results' ? f.finished : !f.finished));
        } catch (e) {
          unavailable = (e as Error).message;
        }
      }
    }
    const items = [...provider.map((f) => ({ ...f, source: 'PROVIDER' as const })), ...(league && !localOnly ? [] : local.map((m) => ({ ...localFixture(m), matchId: m.id })))]
      .sort((a, b) => (mode === 'results' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
    res.json({ mode, range, items, unavailable });
  }),
);

/* ------------------------------ Organisers ------------------------------- */

const createSchema = z.object({
  name: z.string().trim().min(3, 'Give the competition a name.').max(80),
  kind: z.enum(LOCAL_KINDS),
  sport: z.string().trim().max(40).default('Football'),
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).optional().or(z.literal('')),
  region: z.string().trim().max(80).optional(),
  summary: z.string().trim().max(300).optional(),
  description: z.string().trim().max(4000).optional(),
  coverImage: z.string().trim().url().max(2000).optional().or(z.literal('')),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  teams: z.array(z.string().trim().min(2).max(60)).max(64).default([]),
});

localSportsMember.post(
  '/sports/competitions',
  route(async (req, res) => {
    const input = createSchema.parse(req.body);
    let slug = slugify(input.name);
    if (await prisma.sportsCompetition.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const c = await prisma.sportsCompetition.create({
      data: {
        slug, name: input.name, kind: input.kind, sport: input.sport || 'Football', countryCode: input.countryCode ? input.countryCode.toUpperCase() : null, region: input.region || null,
        summary: input.summary || null, description: input.description || null, coverImage: input.coverImage || null,
        startsAt: input.startsAt ? new Date(input.startsAt) : null, endsAt: input.endsAt ? new Date(input.endsAt) : null, createdById: req.auth!.id,
        teams: { create: [...new Set(input.teams)].map((name) => ({ name })) },
      },
    });
    await notifyStaff('communities.view', { type: 'ANNOUNCEMENT', title: `New competition: ${c.name}`, body: `${KIND_LABEL[c.kind]} created by a member. It is live; hide it if needed.`, link: `/experiences/sports/clubs/c/${c.slug}` });
    res.status(201).json({ slug: c.slug, href: `/experiences/sports/clubs/c/${c.slug}` });
  }),
);

async function mine(req: Request) {
  const c = await prisma.sportsCompetition.findUnique({ where: { slug: req.params.slug! } });
  if (!c) throw ApiError.notFound();
  if (c.createdById !== req.auth!.id && !staff(req)) throw ApiError.forbidden('Only the organiser can change this competition.');
  return c;
}

localSportsMember.patch(
  '/sports/competitions/:slug',
  route(async (req, res) => {
    const c = await mine(req);
    const input = createSchema.partial().extend({ status: z.enum(['PUBLISHED', 'COMPLETED']).optional() }).omit({ teams: true }).parse(req.body);
    await prisma.sportsCompetition.update({ where: { id: c.id }, data: { ...(input.name ? { name: input.name } : {}), ...(input.kind ? { kind: input.kind } : {}), ...(input.summary !== undefined ? { summary: input.summary || null } : {}), ...(input.description !== undefined ? { description: input.description || null } : {}), ...(input.coverImage !== undefined ? { coverImage: input.coverImage || null } : {}), ...(input.region !== undefined ? { region: input.region || null } : {}), ...(input.status ? { status: input.status } : {}) } });
    res.json({ ok: true });
  }),
);

localSportsMember.post(
  '/sports/competitions/:slug/teams',
  route(async (req, res) => {
    const c = await mine(req);
    const { name, logoUrl } = z.object({ name: z.string().trim().min(2).max(60), logoUrl: z.string().url().max(2000).optional().or(z.literal('')) }).parse(req.body);
    if (await prisma.sportsCompetitionTeam.findUnique({ where: { competitionId_name: { competitionId: c.id, name } } })) throw ApiError.conflict('That team is already in the competition.');
    const t = await prisma.sportsCompetitionTeam.create({ data: { competitionId: c.id, name, logoUrl: logoUrl || null } });
    res.status(201).json({ id: t.id, name: t.name });
  }),
);

localSportsMember.delete(
  '/sports/competitions/:slug/teams/:teamId',
  route(async (req, res) => {
    const c = await mine(req);
    await prisma.sportsCompetitionTeam.deleteMany({ where: { id: req.params.teamId, competitionId: c.id } });
    res.json({ ok: true });
  }),
);

const matchSchema = z.object({ homeTeamId: z.string().min(5), awayTeamId: z.string().min(5), kickoffAt: z.string().min(10), round: z.string().trim().max(60).optional(), venue: z.string().trim().max(120).optional() });

localSportsMember.post(
  '/sports/competitions/:slug/matches',
  route(async (req, res) => {
    const c = await mine(req);
    const input = matchSchema.parse(req.body);
    if (input.homeTeamId === input.awayTeamId) throw ApiError.badRequest('Choose two different teams.');
    const teams = await prisma.sportsCompetitionTeam.count({ where: { competitionId: c.id, id: { in: [input.homeTeamId, input.awayTeamId] } } });
    if (teams !== 2) throw ApiError.badRequest('Both teams must be in this competition.');
    const when = new Date(input.kickoffAt);
    if (Number.isNaN(when.getTime())) throw ApiError.badRequest('Enter the date and time of kick-off.');
    const m = await prisma.sportsCompetitionMatch.create({ data: { competitionId: c.id, homeTeamId: input.homeTeamId, awayTeamId: input.awayTeamId, kickoffAt: when, round: input.round || null, venue: input.venue || null } });
    res.status(201).json({ id: m.id });
  }),
);

/** Result or change of a match. Results are the organiser's and are shown as such. */
localSportsMember.patch(
  '/sports/competitions/:slug/matches/:matchId',
  route(async (req, res) => {
    const c = await mine(req);
    const input = z.object({ homeScore: z.number().int().min(0).max(200).nullable().optional(), awayScore: z.number().int().min(0).max(200).nullable().optional(), status: z.enum(['SCHEDULED', 'LIVE', 'FINISHED', 'POSTPONED', 'CANCELLED']).optional(), kickoffAt: z.string().optional(), venue: z.string().max(120).optional() }).parse(req.body);
    const m = await prisma.sportsCompetitionMatch.findFirst({ where: { id: req.params.matchId, competitionId: c.id } });
    if (!m) throw ApiError.notFound();
    if (input.status === 'FINISHED' && ((input.homeScore ?? m.homeScore) === null || (input.awayScore ?? m.awayScore) === null)) throw ApiError.badRequest('Enter both scores to finish the match.');
    const updated = await prisma.sportsCompetitionMatch.update({ where: { id: m.id }, data: { ...(input.homeScore !== undefined ? { homeScore: input.homeScore } : {}), ...(input.awayScore !== undefined ? { awayScore: input.awayScore } : {}), ...(input.status ? { status: input.status } : {}), ...(input.kickoffAt ? { kickoffAt: new Date(input.kickoffAt) } : {}), ...(input.venue !== undefined ? { venue: input.venue || null } : {}) }, include: MATCH_INCLUDE });
    // Everyone watching the competition sees the new score at once.
    const fx = { ...localFixture(updated), matchId: updated.id };
    const goal = (updated.homeScore ?? 0) > (m.homeScore ?? 0) || (updated.awayScore ?? 0) > (m.awayScore ?? 0);
    emitSports(`local:${c.slug}`, 'local', { match: fx, goal });
    emitSports('live:local', 'scores', { sport: 'local', items: [fx], changed: [fx.id], goals: goal ? [{ id: fx.id, home: fx.home.name, away: fx.away.name, score: fx.score }] : [], ended: [], at: new Date().toISOString() });
    res.json({ ok: true });
  }),
);

/** Live scoring: one tap adds a goal (or point) for a side; viewers see it at once. */
localSportsMember.post(
  '/sports/competitions/:slug/matches/:matchId/score',
  route(async (req, res) => {
    const c = await mine(req);
    const { side, delta } = z.object({ side: z.enum(['home', 'away']), delta: z.number().int().min(-1).max(6).default(1) }).parse(req.body);
    const m = await prisma.sportsCompetitionMatch.findFirst({ where: { id: req.params.matchId, competitionId: c.id } });
    if (!m) throw ApiError.notFound();
    const field = side === 'home' ? 'homeScore' : 'awayScore';
    const next = Math.max(0, (m[field] ?? 0) + delta);
    const updated = await prisma.sportsCompetitionMatch.update({ where: { id: m.id }, data: { [field]: next, homeScore: side === 'home' ? next : m.homeScore ?? 0, awayScore: side === 'away' ? next : m.awayScore ?? 0, status: m.status === 'SCHEDULED' ? 'LIVE' : m.status }, include: MATCH_INCLUDE });
    const fx = { ...localFixture(updated), matchId: updated.id };
    emitSports(`local:${c.slug}`, 'local', { match: fx, goal: delta > 0 });
    emitSports('live:local', 'scores', { sport: 'local', items: [fx], changed: [fx.id], goals: delta > 0 ? [{ id: fx.id, home: fx.home.name, away: fx.away.name, score: fx.score }] : [], ended: [], at: new Date().toISOString() });
    res.json({ homeScore: updated.homeScore, awayScore: updated.awayScore, status: updated.status });
  }),
);

localSportsMember.delete(
  '/sports/competitions/:slug/matches/:matchId',
  route(async (req, res) => {
    const c = await mine(req);
    await prisma.sportsCompetitionMatch.deleteMany({ where: { id: req.params.matchId, competitionId: c.id } });
    res.json({ ok: true });
  }),
);

/* ------------------------------- Reminders -------------------------------- */

localSportsMember.get(
  '/sports/reminders',
  route(async (req, res) => {
    const rows = await prisma.matchReminder.findMany({ where: { userId: req.auth!.id, kickoffAt: { gte: new Date(Date.now() - 3 * 3600_000) } }, select: { source: true, matchId: true } });
    res.json({ items: rows.map((r) => `${r.source}:${r.matchId}`) });
  }),
);

localSportsMember.post(
  '/sports/reminders',
  route(async (req, res) => {
    const input = z.object({ source: z.enum(['PROVIDER', 'LOCAL']), matchId: z.string().min(1).max(60), title: z.string().trim().min(3).max(160), kickoffAt: z.string().min(10), link: z.string().max(300).default('/experiences/sports/clubs/fixtures') }).parse(req.body);
    const kickoffAt = new Date(input.kickoffAt);
    if (Number.isNaN(kickoffAt.getTime()) || kickoffAt.getTime() < Date.now()) throw ApiError.badRequest('That match has already started.');
    if (input.source === 'LOCAL' && !(await prisma.sportsCompetitionMatch.findUnique({ where: { id: input.matchId }, select: { id: true } }))) throw ApiError.notFound('That match was not found.');
    await prisma.matchReminder.upsert({ where: { userId_source_matchId: { userId: req.auth!.id, source: input.source, matchId: input.matchId } }, create: { userId: req.auth!.id, ...input, kickoffAt, link: input.link.startsWith('/') ? input.link : '/experiences/sports/clubs/fixtures' }, update: { kickoffAt, title: input.title, sentAt: null } });
    res.status(201).json({ on: true });
  }),
);

localSportsMember.delete(
  '/sports/reminders/:source/:matchId',
  route(async (req, res) => {
    await prisma.matchReminder.deleteMany({ where: { userId: req.auth!.id, source: req.params.source, matchId: req.params.matchId } });
    res.json({ on: false });
  }),
);

/* --------------------------------- Admin ---------------------------------- */

localSportsAdmin.get(
  '/sports/competitions',
  route(async (req, res) => {
    if (!staffViewer(req)) throw ApiError.forbidden();
    const rows = await prisma.sportsCompetition.findMany({ include: { _count: { select: { teams: true, matches: true } } }, orderBy: { createdAt: 'desc' }, take: 300 });
    const owners = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true, username: true } });
    res.json({ items: rows.map((r) => ({ ...compCard(r), matches: r._count.matches, organiser: owners.find((o) => o.id === r.createdById)?.username ?? owners.find((o) => o.id === r.createdById)?.name ?? null })) });
  }),
);

localSportsAdmin.post(
  '/sports/competitions/:slug/moderate',
  route(async (req, res) => {
    if (!staff(req)) throw ApiError.forbidden();
    const { status, featured } = z.object({ status: z.enum(['PUBLISHED', 'COMPLETED', 'HIDDEN', 'ARCHIVED']).optional(), featured: z.boolean().optional() }).parse(req.body);
    const c = await prisma.sportsCompetition.findUnique({ where: { slug: req.params.slug } });
    if (!c) throw ApiError.notFound();
    await prisma.sportsCompetition.update({ where: { id: c.id }, data: { ...(status ? { status } : {}), ...(featured !== undefined ? { featured } : {}) } });
    await audit(req, { action: 'SPORTS_COMPETITION', entityType: 'SportsCompetition', entityId: c.id, summary: `${c.name}: ${status ?? ''}${featured !== undefined ? ` featured=${featured}` : ''}` });
    res.json({ ok: true });
  }),
);
