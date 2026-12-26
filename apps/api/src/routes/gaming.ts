import { Router } from 'express';
import { gamingUnlock } from '../services/gamingUnlock';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { addToSubjectChat } from '../services/subjectChat';
import { removeFromConversation } from '../realtime/socket';
import { ELDER_PERMISSIONS, ROLE_LABEL, activate, authority, endMembership, parseList, requireAuthority } from '../services/guilds';
import {
  BRACKET_FORMATS,
  GAME_INVITE_DEFAULT_MINUTES,
  NEARBY_RADIUS_KM,
  ORGANISER_TYPES,
  TOURNAMENT_CATEGORIES,
  slugify,
} from '@enhakkore/shared';
import { env } from '../env';
import { randomToken, sha256 } from '../lib/crypto';
import { ApiError, route } from '../lib/http';
import { shortCode } from '../lib/ids';
import { prisma } from '../lib/prisma';
import { requireConfirmedEmail } from '../services/emailGate';
import { parseObjects } from '../lib/json';
import { textContains } from '../lib/search';
import { requireAuth, type AuthUser } from '../middleware/auth';
import { recordActivity } from '../services/activity';
import { assetBelongsTo } from '../services/storage';
import { generateFixtures, recordResult, standings } from '../services/brackets';
import { notify, notifyMany, notifyStaff } from '../services/notifications';
import { LOCATION_FRESH_MS, approxBand, blockedSet, friendIds } from '../services/social';
import { OWNER_ALIAS, ownerHiddenFrom, ownersHiddenFrom } from '../services/ownerPresence';
import { INVITE_REFUSED, type AgeGroup, type ViewerGroup, ageGroup, appearsTo, assertSpaceAdmits, spaceAdmits, assertUserNotInAgeCooldown, canPrivatelyInteract, discoverableWhere, discoveryGroupOf, dobWhere, inAgeCategoryCooldown, mayPrivatelyInteract, userInAgeCooldown, viewerGroup } from '../services/ageSafety';
import { httpUrl } from '../lib/httpUrl';

/**
 * Gaming Hub (Phase 1G).
 *
 * Tournaments: any eligible member creates one and it is published at once —
 * no routine approval. The team sees it straight away in the control centre
 * with the organiser's contact details and can check, restrict, hide or
 * suspend it. Entry is free at launch; no entry fees are collected.
 *
 * Verified badges: an esports listing shows "Verified organiser" only when the
 * organiser's esports application was verified by the team. Prize claims are
 * shown as stated by the organiser, never as verified.
 *
 * Nearby invitations: adults who opted in, within 2 km of the requester's
 * approximate position (server-side, rounded positions). Nobody sees anyone's
 * coordinates; the requester never sees who ignored or declined.
 */
export const gamingMember = Router();
export const gamingPublic = Router();

const createLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: env.isProduction ? 10 : 10_000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'You have created a lot today. Try again tomorrow.' } },
});
const guildInviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isProduction ? 60 : 10_000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'You have added a lot of players in the last hour. Try again a little later.' } },
});
const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: env.isProduction ? 12 : 10_000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'You have sent several invitations. Try again a little later.' } },
});

const isGamingStaff = (auth: AuthUser | undefined) => !!auth && (auth.permissions.includes('*') || auth.permissions.includes('gaming.edit') || auth.permissions.includes('gaming.*'));
const PUBLIC_STATUSES = ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const playerName = (user: { name: string; username: string | null }) => (user.username ? `@${user.username}` : user.name.split(' ')[0]!);

/* -------------------------------- Tournaments -------------------------------- */

const tournamentSchema = z.object({
  title: z.string().trim().min(4, 'Give the tournament a name.').max(120),
  category: z.enum(TOURNAMENT_CATEGORIES.map((item) => item.key) as [string, ...string[]]),
  organiserType: z.enum(ORGANISER_TYPES.map((item) => item.key) as [string, ...string[]]),
  organiserName: z.string().trim().min(2, 'Who is organising it (your name, guild, squad or organisation).').max(120),
  contactName: z.string().trim().min(2, 'Your full name.').max(120),
  contactPhone: z.string().trim().min(7, 'A phone number the Enhakkore team can reach you on.').max(40),
  contactEmail: z.string().trim().email().max(160).optional().or(z.literal('')),
  gameId: z.string().min(5, 'Choose the game.'),
  platform: z.string().trim().min(2, 'Choose the platform.').max(60),
  bracketFormat: z.enum(BRACKET_FORMATS.map((item) => item.key) as [string, ...string[]]),
  format: z.enum(['SOLO', 'DUO', 'SQUAD', 'TEAM']).default('SOLO'),
  teamSize: z.number().int().min(1).max(20).default(1),
  kind: z.enum(['ONLINE', 'CONSOLE']).default('ONLINE'),
  summary: z.string().trim().max(300).optional().or(z.literal('')),
  description: z.string().trim().max(4000).optional().or(z.literal('')),
  rules: z.string().trim().min(20, 'Write the rules (at least a few lines).').max(8000),
  startsAt: z.coerce.date(),
  registrationDeadline: z.coerce.date().optional(),
  slots: z.number().int().min(2, 'At least two places.').max(1024),
  venue: z.string().trim().max(200).optional().or(z.literal('')),
  server: z.string().trim().max(80).optional().or(z.literal('')),
  region: z.string().trim().max(80).optional().or(z.literal('')),
  minAge: z.number().int().min(0).max(99).optional(),
  prizeDetails: z.string().trim().max(2000).optional().or(z.literal('')),
  disputeProcedure: z.string().trim().max(3000).optional().or(z.literal('')),
  coverImage: httpUrl().optional().or(z.literal('')),
  /** Entry fees are not available at launch. */
  entryFee: z.undefined({ invalid_type_error: 'Paid entry is not available yet — tournaments are free to enter.' }).optional(),
});

gamingMember.post(
  '/tournaments',
  requireAuth,
  requireConfirmedEmail,
  createLimiter,
  route(async (req, res) => {
    // Communities first: members create tournaments once the gaming communities are big enough.
    if (!req.auth!.permissions?.length) {
      const unlock = await gamingUnlock();
      if (!unlock.unlocked) throw ApiError.forbidden(`Tournaments open when the gaming communities reach ${unlock.threshold.toLocaleString('en')} members. Join your game’s community meanwhile.`);
    }
    const input = tournamentSchema.parse(req.body);
    if (input.startsAt.getTime() < Date.now()) throw ApiError.badRequest('Choose a start time in the future.');
    if (input.kind === 'CONSOLE' && !input.venue) throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { venue: 'Where does it take place?' });
    const game = await prisma.category.findFirst({ where: { id: input.gameId, kind: 'GAME' } });
    if (!game) throw ApiError.badRequest('Choose a game from the list.');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id } });
    if (user.status !== 'ACTIVE') throw ApiError.forbidden('Your account cannot create tournaments.');
    // An esports listing links to the organiser's verification only when it is verified and current.
    const esports = input.category === 'ESPORTS'
      ? await prisma.esportsOrganiser.findFirst({ where: { userId: user.id, status: 'VERIFIED', OR: [{ verifiedUntil: null }, { verifiedUntil: { gt: new Date() } }] } })
      : null;
    let slug = slugify(input.title) || `tournament-${shortCode(4).toLowerCase()}`;
    if (await prisma.tournament.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const tournament = await prisma.tournament.create({
      data: {
        slug,
        title: input.title,
        category: input.category,
        organiserType: input.organiserType,
        organiserName: input.organiserName,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        contactEmail: input.contactEmail || user.email,
        createdById: user.id,
        gameId: game.id,
        platform: input.platform,
        bracketFormat: input.bracketFormat,
        format: input.format,
        teamSize: input.format === 'SOLO' ? 1 : Math.max(2, input.teamSize),
        kind: input.kind,
        summary: input.summary || null,
        description: input.description || null,
        rules: input.rules,
        startsAt: input.startsAt,
        registrationDeadline: input.registrationDeadline ?? input.startsAt,
        slots: input.slots,
        venue: input.venue || null,
        server: input.server || null,
        region: input.region || null,
        minAge: input.minAge ?? null,
        prizeDetails: input.prizeDetails || null,
        disputeProcedure: input.disputeProcedure || 'Report a problem with a match from the tournament page. The organiser reviews it first; the Enhakkore team can step in.',
        coverImage: input.coverImage || null,
        esportsOrganiserId: esports?.id ?? null,
        status: 'REGISTRATION_OPEN',
        publishedAt: new Date(),
      },
    });
    await notify({ userId: user.id, type: 'TOURNAMENT_UPDATE', title: 'Your tournament is live', body: `${tournament.title} is published. Manage entries and fixtures from Gaming Hub → My Tournaments.`, link: `/experiences/gaming/${tournament.slug}`, dedupeKey: `tournament-live:${tournament.id}` });
    await notifyStaff('gaming.view', { type: 'ANNOUNCEMENT', title: `New tournament: ${tournament.title}`, body: `${input.contactName} (${ORGANISER_TYPES.find((t) => t.key === input.organiserType)?.label}) published a ${TOURNAMENT_CATEGORIES.find((t) => t.key === input.category)?.label}. Contact: ${input.contactPhone}.`, link: `/admin/gaming?tab=tournaments&id=${tournament.id}` });
    await recordActivity({ userId: user.id, action: 'TOURNAMENT_CREATED', title: `Created ${tournament.title}`, link: `/experiences/gaming/${tournament.slug}`, subjectType: 'TOURNAMENT', subjectId: tournament.id });
    res.status(201).json({ slug: tournament.slug, id: tournament.id });
  }),
);

/** Loads a tournament the viewer organises (or gaming staff). */
async function organised(slug: string, auth: AuthUser) {
  const tournament = await prisma.tournament.findUnique({ where: { slug } });
  if (!tournament) throw ApiError.notFound('Tournament not found.');
  if (tournament.createdById !== auth.id && !isGamingStaff(auth)) throw ApiError.forbidden('Only the organiser can do that.');
  if (tournament.status === 'SUSPENDED' && !isGamingStaff(auth)) throw ApiError.forbidden('This tournament is suspended by the Enhakkore team.');
  return tournament;
}

gamingMember.patch(
  '/tournaments/:slug',
  requireAuth,
  route(async (req, res) => {
    const tournament = await organised(req.params.slug, req.auth!);
    const input = z
      .object({
        summary: z.string().trim().max(300).optional(),
        description: z.string().trim().max(4000).optional(),
        rules: z.string().trim().min(20).max(8000).optional(),
        startsAt: z.coerce.date().optional(),
        registrationDeadline: z.coerce.date().optional(),
        prizeDetails: z.string().trim().max(2000).optional(),
        slots: z.number().int().min(2).max(1024).optional(),
        status: z.enum(['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'CANCELLED']).optional(),
      })
      .parse(req.body);
    if (input.status === 'REGISTRATION_OPEN' && tournament.registrationRestricted && !isGamingStaff(req.auth)) throw ApiError.forbidden('The Enhakkore team has restricted registration for this tournament.');
    const updated = await prisma.tournament.update({ where: { id: tournament.id }, data: input });
    if (input.status === 'CANCELLED' || input.startsAt) {
      const entrants = await entrantIds(tournament.id);
      await notifyMany(entrants, { type: 'TOURNAMENT_UPDATE', title: input.status === 'CANCELLED' ? `Cancelled: ${tournament.title}` : `New time: ${tournament.title}`, body: input.status === 'CANCELLED' ? 'The organiser cancelled this tournament.' : `Now starts ${updated.startsAt?.toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam' })} (EAT).`, link: `/experiences/gaming/${tournament.slug}` });
    }
    res.json({ ok: true });
  }),
);

async function entrantIds(tournamentId: string) {
  const entries = await prisma.tournamentEntry.findMany({ where: { tournamentId, status: { in: ['REGISTERED', 'CONFIRMED'] } }, include: { members: { select: { userId: true } } } });
  return [...new Set(entries.flatMap((entry) => [entry.captainId, ...entry.members.map((member) => member.userId)]))];
}

gamingMember.post(
  '/tournaments/:slug/fixtures',
  requireAuth,
  route(async (req, res) => {
    const tournament = await organised(req.params.slug, req.auth!);
    if (['COMPLETED', 'CANCELLED'].includes(tournament.status)) throw ApiError.badRequest('This tournament has finished.');
    const started = await prisma.tournamentMatch.count({ where: { tournamentId: tournament.id, status: 'COMPLETED' } });
    if (started > 0 && req.query.confirm !== 'yes') throw new ApiError(428, 'Results have already been entered. Making the fixtures again deletes them.', 'confirmation_required');
    await generateFixtures(tournament.id);
    const entrants = await entrantIds(tournament.id);
    await notifyMany(entrants, { type: 'TOURNAMENT_UPDATE', title: `Fixtures are out · ${tournament.title}`, body: 'See your first match on the tournament page.', link: `/experiences/gaming/${tournament.slug}#fixtures` });
    res.json({ ok: true });
  }),
);

gamingMember.post(
  '/matches/:id/result',
  requireAuth,
  route(async (req, res) => {
    const input = z.object({ homeScore: z.number().int().min(0).max(999), awayScore: z.number().int().min(0).max(999) }).parse(req.body);
    const match = await prisma.tournamentMatch.findUnique({ where: { id: req.params.id }, include: { tournament: true } });
    if (!match) throw ApiError.notFound();
    await organised(match.tournament.slug, req.auth!);
    await recordResult(match.id, input.homeScore, input.awayScore, req.auth!.id);
    const after = await prisma.tournament.findUniqueOrThrow({ where: { id: match.tournamentId } });
    const players = new Set<string>();
    for (const entryId of [match.homeEntryId, match.awayEntryId]) {
      if (!entryId) continue;
      const entry = await prisma.tournamentEntry.findUnique({ where: { id: entryId }, include: { members: true } });
      if (entry) [entry.captainId, ...entry.members.map((m) => m.userId)].forEach((id) => players.add(id));
    }
    await notifyMany([...players], { type: 'TOURNAMENT_UPDATE', title: `Result recorded · ${after.title}`, body: `${input.homeScore}–${input.awayScore}`, link: `/experiences/gaming/${after.slug}#fixtures` });
    if (after.status === 'COMPLETED') {
      for (const userId of await entrantIds(after.id)) await recordActivity({ userId, action: 'TOURNAMENT_COMPLETED', title: `Completed ${after.title}`, link: `/experiences/gaming/${after.slug}`, subjectType: 'TOURNAMENT', subjectId: after.id });
    }
    res.json({ ok: true, tournamentStatus: after.status });
  }),
);

/** A player disputes a result. The organiser is told; the team can see disputes in Gaming → Disputes. */
gamingMember.post(
  '/matches/:id/dispute',
  requireAuth,
  route(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(10, 'Explain what is wrong (at least a sentence).').max(2000) }).parse(req.body);
    const match = await prisma.tournamentMatch.findUnique({ where: { id: req.params.id }, include: { tournament: true } });
    if (!match) throw ApiError.notFound();
    const mine = await prisma.tournamentEntry.findFirst({
      where: { id: { in: [match.homeEntryId, match.awayEntryId].filter((id): id is string => !!id) }, OR: [{ captainId: req.auth!.id }, { members: { some: { userId: req.auth!.id } } }] },
    });
    if (!mine) throw ApiError.forbidden('Only players in this match can dispute it.');
    await prisma.tournamentMatch.update({ where: { id: match.id }, data: { disputed: true } });
    await prisma.report.create({ data: { reporterId: req.auth!.id, targetType: 'TOURNAMENT_MATCH', targetId: match.id, reason: 'Result dispute', details: `${match.tournament.title}\n${reason}` } });
    if (match.tournament.createdById) await notify({ userId: match.tournament.createdById, type: 'TOURNAMENT_UPDATE', title: `Result disputed · ${match.tournament.title}`, body: reason.slice(0, 140), link: `/experiences/gaming/${match.tournament.slug}#fixtures` });
    await notifyStaff('gaming.view', { type: 'ANNOUNCEMENT', title: `Match dispute · ${match.tournament.title}`, body: reason.slice(0, 140), link: `/admin/gaming?tab=disputes` });
    res.status(201).json({ ok: true, message: 'The organiser has been told. The Enhakkore team can step in if needed.' });
  }),
);

/** Invite friends to a tournament (notification only — they register themselves). */
gamingMember.post(
  '/tournaments/:slug/invite',
  requireAuth,
  inviteLimiter,
  route(async (req, res) => {
    const { userIds } = z.object({ userIds: z.array(z.string().min(5)).min(1).max(50) }).parse(req.body);
    const tournament = await prisma.tournament.findFirst({ where: { slug: req.params.slug, status: 'REGISTRATION_OPEN' } });
    if (!tournament) throw ApiError.notFound('That tournament is not open for registration.');
    const friends = new Set(await friendIds(req.auth!.id));
    // Age safety: an existing friendship across age categories stays, but carries no personal invitations.
    const people = await prisma.user.findMany({ where: { id: { in: [req.auth!.id, ...userIds.filter((id) => friends.has(id))] } }, select: { id: true, dateOfBirth: true } });
    const myGroup = ageGroup(people.find((p) => p.id === req.auth!.id)?.dateOfBirth ?? null);
    const targets = people.filter((p) => p.id !== req.auth!.id && canPrivatelyInteract(myGroup, ageGroup(p.dateOfBirth))).map((p) => p.id);
    for (const userId of targets) {
      await notify({ userId, type: 'TOURNAMENT_UPDATE', title: `${req.auth!.name} invited you to a tournament`, body: tournament.title, link: `/experiences/gaming/${tournament.slug}`, dedupeKey: `tournament-invite:${tournament.id}:${req.auth!.id}` });
    }
    res.json({ invited: targets.length });
  }),
);

/** My Tournaments: registered (captain or teammate) and created. */
gamingMember.get(
  '/tournaments/mine',
  requireAuth,
  route(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const [entries, created] = await Promise.all([
      prisma.tournamentEntry.findMany({
        where: { OR: [{ captainId: req.auth!.id }, { members: { some: { userId: req.auth!.id } } }], status: { not: 'WITHDRAWN' } },
        include: { tournament: { include: { game: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.tournament.findMany({ where: { createdById: req.auth!.id }, include: { game: true, _count: { select: { entries: { where: { status: { in: ['REGISTERED', 'CONFIRMED'] } } } } } }, orderBy: { startsAt: 'desc' } }),
    ]);
    const now = Date.now();
    const phase = (t: { status: string; startsAt: Date | null }) =>
      t.status === 'COMPLETED' || t.status === 'CANCELLED' ? 'COMPLETED' : t.status === 'IN_PROGRESS' || (t.startsAt && t.startsAt.getTime() <= now) ? 'CURRENT' : 'UPCOMING';
    const registered = [];
    for (const entry of entries) {
      const t = entry.tournament;
      if (q && !`${t.title} ${t.game?.name ?? ''}`.toLowerCase().includes(q)) continue;
      // The member's next match and their result, from the fixtures.
      const matches = await prisma.tournamentMatch.findMany({ where: { tournamentId: t.id, OR: [{ homeEntryId: entry.id }, { awayEntryId: entry.id }] }, orderBy: [{ round: 'asc' }] });
      const next = matches.find((m) => m.status === 'READY');
      const champion = t.status === 'COMPLETED' && t.results?.includes(entry.teamName || entry.playerName);
      registered.push({
        slug: t.slug,
        title: t.title,
        game: t.game?.name ?? null,
        startsAt: t.startsAt,
        status: t.status,
        phase: phase(t),
        reference: entry.reference,
        entryStatus: entry.status,
        teamName: entry.teamName,
        nextMatch: next ? { id: next.id, round: next.round, stage: next.stage } : null,
        played: matches.filter((m) => m.status === 'COMPLETED').length,
        won: matches.filter((m) => m.status === 'COMPLETED' && m.winnerEntryId === entry.id).length,
        result: t.status === 'COMPLETED' ? (champion ? 'Winner' : t.results ?? 'Completed') : null,
      });
    }
    res.json({
      registered,
      created: created
        .filter((t) => !q || `${t.title} ${t.game?.name ?? ''}`.toLowerCase().includes(q))
        .map((t) => ({ slug: t.slug, title: t.title, game: t.game?.name ?? null, startsAt: t.startsAt, status: t.status, phase: phase(t), entries: t._count.entries, slots: t.slots, checked: !!t.checkedAt, registrationRestricted: t.registrationRestricted })),
    });
  }),
);

/** Fixtures, bracket and table for a tournament page. */
gamingPublic.get(
  '/gaming/tournaments/:slug/fixtures',
  route(async (req, res) => {
    const tournament = await prisma.tournament.findFirst({ where: { slug: req.params.slug, status: { in: PUBLIC_STATUSES } } });
    if (!tournament) throw ApiError.notFound('That tournament is not listed.');
    const [matches, entries] = await Promise.all([
      prisma.tournamentMatch.findMany({ where: { tournamentId: tournament.id }, orderBy: [{ stage: 'asc' }, { round: 'asc' }, { position: 'asc' }] }),
      prisma.tournamentEntry.findMany({ where: { tournamentId: tournament.id }, select: { id: true, teamName: true, playerName: true, captainId: true, members: { select: { userId: true } } } }),
    ]);
    const names = new Map(entries.map((entry) => [entry.id, entry.teamName || entry.playerName]));
    const mine = req.auth ? entries.filter((entry) => entry.captainId === req.auth!.id || entry.members.some((m) => m.userId === req.auth!.id)).map((entry) => entry.id) : [];
    res.json({
      format: tournament.bracketFormat,
      canManage: !!req.auth && (tournament.createdById === req.auth.id || isGamingStaff(req.auth)),
      myEntryIds: mine,
      matches: matches.map((m) => ({
        id: m.id,
        stage: m.stage,
        round: m.round,
        position: m.position,
        home: m.homeEntryId ? { id: m.homeEntryId, name: names.get(m.homeEntryId) ?? '—' } : null,
        away: m.awayEntryId ? { id: m.awayEntryId, name: names.get(m.awayEntryId) ?? '—' } : null,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        winnerId: m.winnerEntryId,
        status: m.status,
        disputed: m.disputed,
      })),
      standings: tournament.bracketFormat === 'LEAGUE' || tournament.bracketFormat === 'ROUND_ROBIN' ? await standings(tournament.id) : [],
    });
  }),
);

/** Public discovery with the tournament category tabs. */
gamingPublic.get(
  '/gaming/tournaments',
  route(async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const when = req.query.when === 'past' ? 'past' : 'upcoming';
    const rows = await prisma.tournament.findMany({
      where: {
        status: { in: when === 'past' ? ['COMPLETED'] : ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS'] },
        ...(category && TOURNAMENT_CATEGORIES.some((c) => c.key === category) ? { category } : {}),
        ...(q ? { OR: [{ title: textContains(q) }, { organiserName: textContains(q) }, { game: { name: textContains(q) } }] } : {}),
      },
      include: { game: true, _count: { select: { entries: { where: { status: { in: ['REGISTERED', 'CONFIRMED'] } } } } } },
      orderBy: { startsAt: when === 'past' ? 'desc' : 'asc' },
      take: 80,
    });
    const verified = new Set(
      (await prisma.esportsOrganiser.findMany({ where: { id: { in: rows.map((r) => r.esportsOrganiserId).filter((id): id is string => !!id) }, status: 'VERIFIED' }, select: { id: true } })).map((row) => row.id),
    );
    res.json({
      categories: TOURNAMENT_CATEGORIES,
      items: rows.map((t) => ({
        slug: t.slug,
        title: t.title,
        category: t.category,
        organiserName: t.organiserName,
        organiserType: t.organiserType,
        verifiedOrganiser: !!t.esportsOrganiserId && verified.has(t.esportsOrganiserId),
        game: t.game ? { name: t.game.name, slug: t.game.slug, icon: t.game.icon } : null,
        platform: t.platform,
        bracketFormat: t.bracketFormat,
        kind: t.kind,
        startsAt: t.startsAt,
        status: t.status,
        slots: t.slots,
        entries: t._count.entries,
        coverImage: t.coverImage,
        prizeStated: !!t.prizeDetails,
        registrationOpen: t.status === 'REGISTRATION_OPEN' && !t.registrationRestricted && (!t.registrationDeadline || t.registrationDeadline > new Date()) && (!t.slots || t._count.entries < t.slots),
        isDemo: t.isDemo,
        memberCreated: !!t.createdById,
      })),
    });
  }),
);

/* -------------------------- Esports organiser verification -------------------- */

const esportsSchema = z.object({
  organisationName: z.string().trim().min(2).max(160),
  representativeName: z.string().trim().min(2).max(120),
  representativeRole: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(40),
  email: z.string().trim().email().max(160),
  country: z.string().trim().min(2).max(80),
  location: z.string().trim().max(160).optional().or(z.literal('')),
  website: httpUrl(300).optional().or(z.literal('')),
  socials: z.array(z.string().trim().min(3).max(300)).max(8).default([]),
  history: z.string().trim().min(20, 'Describe competitions you have run (dates, games, number of players).').max(5000),
  games: z.array(z.string().trim().min(1).max(60)).min(1, 'Choose at least one game.').max(20),
  authorityEvidence: z.string().trim().min(20, 'Explain how you are authorised to represent the organisation.').max(3000),
  documents: z.array(z.object({ assetId: z.string().min(8).max(200), format: z.string().max(10), name: z.string().max(120).default('Document') })).max(8).default([]),
});

gamingMember.post(
  '/esports-organisers',
  requireAuth,
  requireConfirmedEmail,
  createLimiter,
  route(async (req, res) => {
    const input = esportsSchema.parse(req.body);
    const open = await prisma.esportsOrganiser.findFirst({ where: { userId: req.auth!.id, status: { in: ['PENDING', 'MORE_INFO'] } } });
    if (open) throw ApiError.conflict('You already have an application under review. Update it instead.');
    // Documents must be the applicant's own private uploads.
    if (input.documents.some((doc) => !assetBelongsTo(doc.assetId, req.auth!.id, 'ESPORTS_DOCUMENT'))) throw ApiError.badRequest('Upload the documents again, then submit.');
    const application = await prisma.esportsOrganiser.create({
      data: { ...input, userId: req.auth!.id, location: input.location || null, website: input.website || null, socials: JSON.stringify(input.socials), games: JSON.stringify(input.games), documents: JSON.stringify(input.documents) },
    });
    await notifyStaff('gaming.view', { type: 'ANNOUNCEMENT', title: `Esports organiser application: ${input.organisationName}`, body: `${input.representativeName} (${input.representativeRole}) applied for verification.`, link: `/admin/gaming?tab=esports&id=${application.id}` });
    res.status(201).json({ id: application.id, status: application.status, message: 'Thank you. The gaming team will review your application. You can publish tournaments meanwhile; they will not show a verified badge until you are verified.' });
  }),
);

gamingMember.get(
  '/esports-organisers/mine',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.esportsOrganiser.findMany({ where: { userId: req.auth!.id }, orderBy: { createdAt: 'desc' } });
    res.json({ items: rows.map((row) => ({ id: row.id, organisationName: row.organisationName, status: row.status, reviewNote: row.reviewNote, verifiedUntil: row.verifiedUntil, createdAt: row.createdAt, updatedAt: row.updatedAt })) });
  }),
);

/** Answer a "more information required" request. */
gamingMember.patch(
  '/esports-organisers/:id',
  requireAuth,
  route(async (req, res) => {
    const input = esportsSchema.partial().extend({ note: z.string().trim().max(3000).optional() }).parse(req.body);
    const row = await prisma.esportsOrganiser.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!row) throw ApiError.notFound();
    if (!['PENDING', 'MORE_INFO'].includes(row.status)) throw ApiError.badRequest('This application has been decided. Submit a new one if your details changed.');
    const { note, socials, games, documents, ...rest } = input;
    if (documents?.some((doc) => !assetBelongsTo(doc.assetId, req.auth!.id, 'ESPORTS_DOCUMENT'))) throw ApiError.badRequest('Upload the documents again, then submit.');
    await prisma.esportsOrganiser.update({
      where: { id: row.id },
      data: {
        ...rest,
        ...(socials ? { socials: JSON.stringify(socials) } : {}),
        ...(games ? { games: JSON.stringify(games) } : {}),
        ...(documents ? { documents: JSON.stringify(documents) } : {}),
        ...(note ? { history: `${row.history}\n\n— Additional information (${new Date().toISOString().slice(0, 10)}):\n${note}` } : {}),
        status: 'PENDING',
      },
    });
    await notifyStaff('gaming.view', { type: 'ANNOUNCEMENT', title: `Esports application updated: ${row.organisationName}`, body: 'The applicant added information.', link: `/admin/gaming?tab=esports&id=${row.id}` });
    res.json({ ok: true });
  }),
);

/* ------------------------------- Gaming sessions ------------------------------ */

const sessionSchema = z.object({
  title: z.string().trim().min(3).max(120),
  game: z.string().trim().min(2).max(60),
  platform: z.string().trim().min(2).max(60),
  mode: z.enum(['ONLINE', 'PHYSICAL']),
  sessionType: z.enum(['CASUAL', 'PRACTICE', 'TRAINING', 'MEETUP', 'MULTIPLAYER']).default('CASUAL'),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional(),
  capacity: z.number().int().min(2).max(200),
  location: z.string().trim().max(200).optional().or(z.literal('')),
  onlinePlatform: z.string().trim().max(120).optional().or(z.literal('')),
  description: z.string().trim().max(2000).optional().or(z.literal('')),
});

const sessionCard = (row: Awaited<ReturnType<typeof prisma.gamingSession.findMany>>[number] & { players: { userId: string }[] }, organiser?: { name: string; username: string | null } | null, viewerId?: string) => ({
  id: row.id,
  slug: row.slug,
  title: row.title,
  game: row.game,
  platform: row.platform,
  mode: row.mode,
  sessionType: row.sessionType,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  capacity: row.capacity,
  joined: row.players.length,
  spotsLeft: Math.max(0, row.capacity - row.players.length),
  // A physical venue is shown to everyone (it is a public meet-up). Online details go to players only.
  location: row.mode === 'PHYSICAL' ? row.location : null,
  onlinePlatform: viewerId && (row.players.some((p) => p.userId === viewerId) || row.organiserId === viewerId) ? row.onlinePlatform : null,
  description: row.description,
  status: row.status,
  organiser: organiser ? playerName(organiser) : null,
  mine: viewerId ? row.organiserId === viewerId : false,
  joinedByMe: viewerId ? row.players.some((p) => p.userId === viewerId) : false,
});

/** An invisible website owner, as the organiser of a session. */
const UNNAMED_OWNER = { name: OWNER_ALIAS.name, username: null };

/** A session is shown to its organiser and players, and otherwise only to viewers of the organiser's age category. */
function sessionVisibleTo(row: { organiserId: string; players: { userId: string }[] }, organiserDob: Date | null | undefined, viewer: ViewerGroup, viewerId?: string) {
  if (viewerId && (row.organiserId === viewerId || row.players.some((p) => p.userId === viewerId))) return true;
  return appearsTo(viewer, organiserDob);
}

gamingMember.post(
  '/sessions',
  requireAuth,
  createLimiter,
  route(async (req, res) => {
    const input = sessionSchema.parse(req.body);
    if (input.startsAt.getTime() < Date.now() - 60_000) throw ApiError.badRequest('Choose a time in the future.');
    if (input.mode === 'PHYSICAL' && !input.location) throw ApiError.badRequest('Give the venue (a public place).');
    let slug = slugify(`${input.game} ${input.title}`) || `session-${shortCode(4).toLowerCase()}`;
    if (await prisma.gamingSession.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const session = await prisma.gamingSession.create({
      data: { ...input, slug, organiserId: req.auth!.id, location: input.location || null, onlinePlatform: input.onlinePlatform || null, description: input.description || null, endsAt: input.endsAt ?? null, players: { create: { userId: req.auth!.id } } },
    });
    await recordActivity({ userId: req.auth!.id, action: 'GAMING_SESSION_CREATED', title: `Organised ${session.title}`, link: `/experiences/gaming/sessions/${session.slug}`, subjectType: 'GAMING_SESSION', subjectId: session.id });
    res.status(201).json({ slug: session.slug });
  }),
);

gamingPublic.get(
  '/gaming/sessions',
  route(async (req, res) => {
    const game = typeof req.query.game === 'string' ? req.query.game.trim() : '';
    const mode = req.query.mode === 'ONLINE' || req.query.mode === 'PHYSICAL' ? req.query.mode : null;
    const rows = await prisma.gamingSession.findMany({
      where: { status: { in: ['OPEN', 'FULL'] }, startsAt: { gte: new Date(Date.now() - 2 * 3600 * 1000) }, ...(game ? { game: textContains(game) } : {}), ...(mode ? { mode } : {}) },
      include: { players: { select: { userId: true } } },
      orderBy: { startsAt: 'asc' },
      take: 80,
    });
    const organisers = new Map((await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.organiserId) } }, select: { id: true, name: true, username: true, dateOfBirth: true } })).map((u) => [u.id, u]));
    // Age safety: a session belongs to its organiser's age category. It is listed only to viewers of
    // that category (signed-out visitors count as not under 16), plus its own organiser and players.
    const viewer = await viewerGroup(req.auth?.id);
    const listed = rows.filter((row) => sessionVisibleTo(row, organisers.get(row.organiserId)?.dateOfBirth, viewer, req.auth?.id));
    const hiddenOwners = await ownersHiddenFrom(req.auth);
    res.json({ items: listed.map((row) => sessionCard(row, hiddenOwners.includes(row.organiserId) ? UNNAMED_OWNER : organisers.get(row.organiserId), req.auth?.id)) });
  }),
);

gamingPublic.get(
  '/gaming/sessions/:slug',
  route(async (req, res) => {
    const row = await prisma.gamingSession.findUnique({ where: { slug: req.params.slug }, include: { players: { select: { userId: true } } } });
    if (!row || row.status === 'HIDDEN') throw ApiError.notFound('That session is not available.');
    const organiser = await prisma.user.findUnique({ where: { id: row.organiserId }, select: { name: true, username: true, dateOfBirth: true } });
    const viewer = await viewerGroup(req.auth?.id);
    const players = await prisma.user.findMany({ where: { id: { in: row.players.map((p) => p.userId) } }, select: { id: true, name: true, username: true, dateOfBirth: true } });
    // Players are named only to signed-in viewers, and only those who may appear to them by age.
    const hiddenOwners = await ownersHiddenFrom(req.auth);
    const named = req.auth ? players.filter((p) => p.id === req.auth!.id || (appearsTo(viewer, p.dateOfBirth) && !hiddenOwners.includes(p.id))).map(playerName) : [];
    if (!sessionVisibleTo(row, organiser?.dateOfBirth, viewer, req.auth?.id)) {
      // A session of the other age category: nothing that identifies the organiser, the players or
      // where it happens, and it cannot be joined (POST /join refuses it).
      const card = sessionCard(row, null, req.auth?.id);
      return res.json({ session: { ...card, location: null, onlinePlatform: null, description: null, restricted: true }, players: named });
    }
    res.json({ session: sessionCard(row, hiddenOwners.includes(row.organiserId) ? UNNAMED_OWNER : organiser, req.auth?.id), players: named });
  }),
);

gamingMember.post(
  '/sessions/:slug/join',
  requireAuth,
  route(async (req, res) => {
    const row = await prisma.gamingSession.findUnique({ where: { slug: req.params.slug }, include: { _count: { select: { players: true } } } });
    if (!row || row.status !== 'OPEN') throw ApiError.conflict('This session is not open.');
    if ((await blockedSet(req.auth!.id)).has(row.organiserId)) throw ApiError.notFound('That session is not available.');
    // Age safety: a session belongs to its organiser's age category, at any size. A member of the
    // other category cannot join (same answer as a session that does not exist), nor during the
    // 14-day pause after a change of their own category.
    if (!(await mayPrivatelyInteract(req.auth!.id, row.organiserId))) throw ApiError.notFound('That session is not available.');
    await assertUserNotInAgeCooldown(req.auth!.id);
    try {
      await prisma.gamingSessionPlayer.create({ data: { sessionId: row.id, userId: req.auth!.id } });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return res.json({ joined: true, chatId: await addToSubjectChat({ subjectType: 'GAMING_SESSION', subjectId: row.id }, row.title, req.auth!.id, true) });
      throw error;
    }
    const count = await prisma.gamingSessionPlayer.count({ where: { sessionId: row.id } });
    if (count > row.capacity) {
      await prisma.gamingSessionPlayer.deleteMany({ where: { sessionId: row.id, userId: req.auth!.id } });
      throw ApiError.conflict('This session just filled up.');
    }
    if (count === row.capacity) await prisma.gamingSession.update({ where: { id: row.id }, data: { status: 'FULL' } });
    await notify({ userId: row.organiserId, type: 'GAMING_SESSION', title: `New player · ${row.title}`, body: `${req.auth!.name} joined your session.`, link: `/experiences/gaming/sessions/${row.slug}` });
    await recordActivity({ userId: req.auth!.id, action: 'GAMING_SESSION_JOINED', title: `Joined ${row.title}`, link: `/experiences/gaming/sessions/${row.slug}`, subjectType: 'GAMING_SESSION', subjectId: row.id });
    // The session's chat: the organiser and every player, to agree the lobby and room details.
    await addToSubjectChat({ subjectType: 'GAMING_SESSION', subjectId: row.id }, row.title, row.organiserId, true, 'ORGANIZER');
    const chatId = await addToSubjectChat({ subjectType: 'GAMING_SESSION', subjectId: row.id }, row.title, req.auth!.id, true);
    res.json({ joined: true, chatId });
  }),
);

gamingMember.post(
  '/sessions/:slug/leave',
  requireAuth,
  route(async (req, res) => {
    const row = await prisma.gamingSession.findUnique({ where: { slug: req.params.slug } });
    if (!row) throw ApiError.notFound();
    if (row.organiserId === req.auth!.id) throw ApiError.badRequest('You organise this session — cancel it instead.');
    await prisma.gamingSessionPlayer.deleteMany({ where: { sessionId: row.id, userId: req.auth!.id } });
    const chat = await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'GAMING_SESSION', subjectId: row.id } } });
    if (chat) {
      await prisma.conversationMember.deleteMany({ where: { conversationId: chat.id, userId: req.auth!.id } });
      await removeFromConversation(chat.id, req.auth!.id).catch(() => undefined);
    }
    if (row.status === 'FULL') await prisma.gamingSession.update({ where: { id: row.id }, data: { status: 'OPEN' } });
    res.json({ joined: false });
  }),
);

gamingMember.post(
  '/sessions/:slug/cancel',
  requireAuth,
  route(async (req, res) => {
    const row = await prisma.gamingSession.findUnique({ where: { slug: req.params.slug }, include: { players: true } });
    if (!row) throw ApiError.notFound();
    if (row.organiserId !== req.auth!.id && !isGamingStaff(req.auth)) throw ApiError.forbidden('Only the organiser can cancel it.');
    await prisma.gamingSession.update({ where: { id: row.id }, data: { status: 'CANCELLED' } });
    await notifyMany(row.players.map((p) => p.userId).filter((id) => id !== req.auth!.id), { type: 'GAMING_SESSION', title: `Cancelled · ${row.title}`, body: 'The organiser cancelled this session.', link: `/experiences/gaming/sessions/${row.slug}` });
    res.json({ ok: true });
  }),
);

gamingMember.get(
  '/sessions/mine',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.gamingSession.findMany({
      where: { OR: [{ organiserId: req.auth!.id }, { players: { some: { userId: req.auth!.id } } }], status: { not: 'HIDDEN' } },
      include: { players: { select: { userId: true } } },
      orderBy: { startsAt: 'desc' },
      take: 50,
    });
    res.json({ items: rows.map((row) => sessionCard(row, null, req.auth!.id)) });
  }),
);

/* ----------------------------- Squads, guilds, teams --------------------------- */

const groupSchema = z.object({
  kind: z.enum(['GUILD', 'SQUAD', 'TEAM']),
  name: z.string().trim().min(2).max(60),
  game: z.string().trim().max(60).optional().or(z.literal('')),
  description: z.string().trim().max(1000).optional().or(z.literal('')),
  privacy: z.enum(['PUBLIC', 'INVITE']).default('PUBLIC'),
  /** Public groups: Join lets people in at once (default), or the owner or a captain accepts each request. */
  joinMode: z.enum(['INSTANT', 'APPROVAL']).default('INSTANT'),
  /** A squad inside a guild. */
  guildSlug: z.string().max(80).optional(),
});

gamingMember.post(
  '/groups',
  requireAuth,
  createLimiter,
  route(async (req, res) => {
    const input = groupSchema.parse(req.body);
    let parentId: string | null = null;
    if (input.guildSlug) {
      if (input.kind !== 'SQUAD') throw ApiError.badRequest('Only squads sit inside a guild.');
      const guild = await prisma.gamingGroup.findFirst({ where: { slug: input.guildSlug, kind: 'GUILD', status: 'ACTIVE' } });
      if (!guild) throw ApiError.notFound('Guild not found.');
      const me = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: guild.id, userId: req.auth!.id } } });
      if (!me || me.status !== 'ACTIVE' || !['OWNER', 'CAPTAIN'].includes(me.role)) throw ApiError.forbidden('Only the guild owner or captains can add squads.');
      parentId = guild.id;
    }
    let slug = slugify(input.name) || `${input.kind.toLowerCase()}-${shortCode(4).toLowerCase()}`;
    if (await prisma.gamingGroup.findUnique({ where: { slug } })) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    const group = await prisma.gamingGroup.create({
      data: { slug, kind: input.kind, name: input.name, game: input.game || null, description: input.description || null, privacy: input.privacy, joinMode: input.joinMode, ownerId: req.auth!.id, parentId, members: { create: { userId: req.auth!.id, role: 'OWNER', status: 'ACTIVE' } } },
    });
    await recordActivity({ userId: req.auth!.id, action: 'TEAM_CREATED', title: `Created the ${input.kind.toLowerCase()} ${group.name}`, link: `/experiences/gaming/groups/${group.slug}`, subjectType: 'GAMING_GROUP', subjectId: group.id });
    res.status(201).json({ slug: group.slug });
  }),
);

gamingMember.get(
  '/groups/mine',
  requireAuth,
  route(async (req, res) => {
    const rows = await prisma.gamingGroupMember.findMany({
      where: { userId: req.auth!.id, status: { in: ['ACTIVE', 'INVITED', 'PENDING'] }, group: { status: 'ACTIVE' } },
      include: { group: { include: { parent: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } }, children: true } } } } },
      orderBy: { joinedAt: 'desc' },
    });
    res.json({
      items: rows.map((row) => ({ slug: row.group.slug, name: row.group.name, kind: row.group.kind, game: row.group.game, role: row.role, status: row.status, members: row.group._count.members, squads: row.group._count.children, guild: row.group.parent })),
    });
  }),
);

gamingPublic.get(
  '/gaming/groups',
  route(async (req, res) => {
    const kind = typeof req.query.kind === 'string' && ['GUILD', 'SQUAD', 'TEAM'].includes(req.query.kind) ? req.query.kind : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rows = await prisma.gamingGroup.findMany({
      where: { status: 'ACTIVE', ...(kind ? { kind } : {}), ...(q ? { OR: [{ name: textContains(q) }, { game: textContains(q) }] } : {}) },
      include: { parent: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } }, children: true } } },
      orderBy: { createdAt: 'desc' },
      take: 80,
    });
    res.json({ items: rows.map((g) => ({ slug: g.slug, name: g.name, kind: g.kind, game: g.game, description: g.description, privacy: g.privacy, members: g._count.members, squads: g._count.children, guild: g.parent })) });
  }),
);

gamingPublic.get(
  '/gaming/groups/:slug',
  route(async (req, res) => {
    const group = await prisma.gamingGroup.findFirst({
      where: { slug: req.params.slug, status: 'ACTIVE' },
      include: { parent: { select: { name: true, slug: true } }, children: { where: { status: 'ACTIVE' }, select: { name: true, slug: true, game: true } }, members: { where: { status: { in: ['ACTIVE', 'PENDING', 'INVITED'] } } }, gameRef: { include: { gameConfig: true } } },
    });
    if (!group) throw ApiError.notFound('Not found.');
    const active = group.members.filter((m) => m.status === 'ACTIVE');
    const users = new Map((await prisma.user.findMany({ where: { id: { in: group.members.map((m) => m.userId) } }, select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } })).map((u) => [u.id, u]));
    const me = req.auth ? group.members.find((m) => m.userId === req.auth!.id) : null;
    const [isLeader, canRequests, canMembers, canCompete, canInvite] = req.auth
      ? await Promise.all((['LEADER', 'REQUESTS', 'MEMBERS', 'COMPETITIONS', 'INVITE'] as const).map(async (p) => !!(await authority(group, req.auth!.id, p))))
      : [false, false, false, false, false];
    const canManage = canRequests || canMembers || isLeader;
    const viewer = await viewerGroup(req.auth?.id);
    const conversation = me?.status === 'ACTIVE' ? await prisma.conversation.findUnique({ where: { subjectType_subjectId: { subjectType: 'GAMING_GROUP', subjectId: group.id } } }) : null;
    const verified = group.verification === 'VERIFIED';
    const modes = parseObjects<{ key: string; label: string }>(group.gameRef?.gameConfig?.modes);
    const country = group.countryId ? await prisma.country.findUnique({ where: { id: group.countryId }, select: { name: true } }) : null;
    // Record from counted results only (both guilds confirmed, or verified by the team).
    const results = verified ? await prisma.gameMatch.findMany({ where: { kind: 'GUILD', resultStatus: { in: ['CONFIRMED', 'VERIFIED'] }, OR: [{ homeGuildId: group.id }, { awayGuildId: group.id }] }, select: { homeGuildId: true, homeScore: true, awayScore: true } }) : [];
    const record = { played: results.length, wins: 0, draws: 0, losses: 0 };
    for (const r of results) {
      const mine = r.homeGuildId === group.id ? r.homeScore! : r.awayScore!;
      const theirs = r.homeGuildId === group.id ? r.awayScore! : r.homeScore!;
      if (mine === theirs) record.draws++; else if (mine > theirs) record.wins++; else record.losses++;
    }
    // Age safety: guilds, squads and teams are single-category member spaces (the owner's category).
    // Nobody — the people who run it included — is shown a member, request, invitation or history
    // entry of the other category (rows from before a change of category, for example).
    const shown = (userId: string | null | undefined) => !!userId && (userId === req.auth?.id || appearsTo(viewer, users.get(userId)?.dateOfBirth));
    // An invisible website owner is on the roster only for the people who run the group.
    const hiddenOwners = canManage ? [] : await ownersHiddenFrom(req.auth);
    const invited = canInvite ? group.members.filter((m) => m.status === 'INVITED' && shown(m.userId)) : [];
    const historyRows = isLeader || canMembers ? await prisma.gamingMembershipEvent.findMany({ where: { groupId: group.id }, orderBy: { createdAt: 'desc' }, take: 30 }) : [];
    const historyAges = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(historyRows.flatMap((h) => [h.userId, h.byId].filter((x): x is string => !!x)))] } }, select: { id: true, dateOfBirth: true } })).map((u) => [u.id, u.dateOfBirth]));
    const history = historyRows.filter((h) => h.userId === req.auth?.id || appearsTo(viewer, historyAges.get(h.userId)));
    const historyUsers = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(history.flatMap((h) => [h.userId, h.byId].filter((x): x is string => !!x)))] } }, select: { id: true, name: true, username: true } })).map((u) => [u.id, playerName(u)]));
    res.json({
      group: {
        id: group.id, slug: group.slug, name: group.name, kind: group.kind, game: group.gameRef?.name ?? group.game, gameSlug: group.gameRef?.slug ?? null, description: group.description, privacy: group.privacy, joinMode: group.joinMode, guild: group.parent, squads: group.children,
        verified, logoUrl: group.logoUrl, gameGuildId: verified ? group.gameGuildId : null, guildIdLabel: group.gameRef?.gameConfig?.guildIdLabel ?? 'Guild ID',
        modes: parseList(group.modes).map((k) => modes.find((m) => m.key === k) ?? { key: k, label: k }), gameModes: modes,
        country: country?.name ?? null, city: group.city, foundedOn: group.foundedOn, recruiting: group.recruiting, record, memberCount: active.length,
      },
      // Age safety: other members see only those who may appear to them by age; the people who run
      // the group (leader, member managers) see the whole roster to moderate it.
      members: req.auth ? active.filter((m) => shown(m.userId) && !hiddenOwners.includes(m.userId)).map((m) => ({ userId: m.userId, name: playerName(users.get(m.userId) ?? { name: 'Member', username: null }), avatarUrl: users.get(m.userId)?.avatarUrl ?? null, role: m.role, roleLabel: ROLE_LABEL(group, m.role), permissions: isLeader && m.role === 'CAPTAIN' ? parseList(m.permissions) : undefined })) : [],
      invited: invited.map((m) => ({ userId: m.userId, name: playerName(users.get(m.userId) ?? { name: 'Member', username: null }), avatarUrl: users.get(m.userId)?.avatarUrl ?? null })),
      inviteCode: canInvite ? group.inviteCode : null,
      requests: canRequests ? group.members.filter((m) => m.status === 'PENDING' && shown(m.userId)).map((m) => ({ userId: m.userId, name: playerName(users.get(m.userId) ?? { name: 'Member', username: null }) })) : [],
      history: history.map((h) => ({ action: h.action, member: historyUsers.get(h.userId) ?? 'Member', by: h.byId && (h.byId === req.auth?.id || appearsTo(viewer, historyAges.get(h.byId))) ? historyUsers.get(h.byId) ?? null : null, at: h.createdAt })),
      viewer: req.auth ? { status: me?.status ?? null, role: me?.role ?? null, roleLabel: me?.status === 'ACTIVE' ? ROLE_LABEL(group, me.role) : null, canManage, isLeader, canRequests, canMembers, canCompete, canInvite, conversationId: conversation?.id ?? null } : null,
    });
  }),
);

async function groupFor(slug: string) {
  const group = await prisma.gamingGroup.findFirst({ where: { slug, status: 'ACTIVE' } });
  if (!group) throw ApiError.notFound('Not found.');
  return group;
}


/**
 * Join. Public groups: in at once, or a request the owner or a captain
 * accepts (their choice). Invite-only: by invitation. A verified guild is one
 * per game: joining another guild of the same game moves the member, after
 * they confirm (`confirmTransfer`).
 */
gamingMember.post(
  '/groups/:slug/join',
  requireAuth,
  route(async (req, res) => {
    const { confirmTransfer, message, invite } = z.object({ confirmTransfer: z.boolean().optional(), message: z.string().trim().max(500).optional(), invite: z.string().trim().max(40).optional() }).parse(req.body ?? {});
    const group = await groupFor(req.params.slug);
    // A valid invite link counts as an invitation: no approval, even for invite-only groups.
    const viaLink = !!invite && !!group.inviteCode && invite === group.inviteCode;
    const existing = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: req.auth!.id } } });
    if (existing?.status === 'ACTIVE') return res.json({ status: 'ACTIVE', joined: true, chatId: await addToSubjectChat({ subjectType: 'GAMING_GROUP', subjectId: group.id }, group.name, req.auth!.id, true) });
    // Age safety: single-category member space (the owner's category); refused like a group that does not exist.
    await assertSpaceAdmits(group.ownerId, req.auth!.id, () => ApiError.notFound('Not found.'), { type: 'GAMING_GROUP', id: group.id });
    if (existing?.status === 'REMOVED' && group.verification === 'VERIFIED') throw ApiError.forbidden('You were removed from this guild. Ask its Leader to invite you again.');
    const leaders = await prisma.gamingGroupMember.findMany({ where: { groupId: group.id, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } }, select: { userId: true } });
    const link = `/experiences/gaming/groups/${group.slug}`;
    if (existing?.status === 'INVITED' || viaLink || (group.privacy !== 'INVITE' && group.joinMode !== 'APPROVAL')) {
      if (existing?.status !== 'INVITED' && !viaLink && group.privacy === 'INVITE') throw ApiError.forbidden('This group is invitation only.');
      if ((await blockedSet(req.auth!.id)).has(group.ownerId)) throw ApiError.notFound('Not found.');
      const result = await activate(group, req.auth!.id, { byId: req.auth!.id, allowTransfer: !!confirmTransfer });
      await recordActivity({ userId: req.auth!.id, action: 'TEAM_JOINED', title: `Joined ${group.name}`, link, subjectType: 'GAMING_GROUP', subjectId: group.id });
      await notifyMany(leaders.map((l) => l.userId).filter((id) => id !== req.auth!.id), { type: 'GUILD_UPDATE', title: `New member · ${group.name}`, body: `${req.auth!.name} joined${viaLink ? ' with the invite link' : existing?.status === 'INVITED' ? ' (invited)' : ''}.`, link });
      if (result.transferredFrom) await notify({ userId: result.transferredFrom.ownerId, type: 'GUILD_UPDATE', title: `${req.auth!.name} moved to another guild`, body: `They left ${result.transferredFrom.name} for ${group.name}.`, link: `/experiences/gaming/groups/${result.transferredFrom.slug}` });
      return res.json({ status: 'ACTIVE', joined: true, chatId: result.chatId, transferredFrom: result.transferredFrom?.name ?? null });
    }
    if (group.privacy === 'INVITE') throw ApiError.forbidden('This group is invitation only.');
    if ((await blockedSet(req.auth!.id)).has(group.ownerId)) throw ApiError.notFound('Not found.');
    if (existing?.status === 'PENDING') return res.json({ status: 'PENDING', joined: false });
    await prisma.gamingGroupMember.upsert({ where: { groupId_userId: { groupId: group.id, userId: req.auth!.id } }, create: { groupId: group.id, userId: req.auth!.id, status: 'PENDING' }, update: { status: 'PENDING', leftAt: null } });
    await prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: req.auth!.id, action: 'REQUESTED', note: message ?? null } });
    // Leaders, and Elders allowed to answer requests.
    const answerers = [];
    for (const l of leaders) if (await authority(group, l.userId, 'REQUESTS')) answerers.push(l.userId);
    await notifyMany(answerers, { type: 'GUILD_UPDATE', title: `Request to join ${group.name}`, body: `${req.auth!.name} asked to join.${message ? ` “${message.slice(0, 120)}”` : ''}`, link: `${link}#requests` });
    res.json({ status: 'PENDING', joined: false });
  }),
);

/** The owner or a captain changes who can get in: automatic acceptance or approval, public or invite-only. */
gamingMember.post(
  '/groups/:slug/settings',
  requireAuth,
  route(async (req, res) => {
    const input = z.object({
      joinMode: z.enum(['INSTANT', 'APPROVAL']).optional(),
      privacy: z.enum(['PUBLIC', 'INVITE']).optional(),
      recruiting: z.boolean().optional(),
      description: z.string().trim().max(1000).optional(),
      logoUrl: httpUrl(500).optional().or(z.literal('')),
      modes: z.array(z.string().max(20)).max(10).optional(),
    }).parse(req.body);
    const group = await groupFor(req.params.slug);
    // Verified guilds: the Leader decides; ordinary squads and teams: the owner or a captain.
    await requireAuthority(group, req.auth!.id, group.verification === 'VERIFIED' ? 'LEADER' : 'REQUESTS');
    const { modes, logoUrl, ...rest } = input;
    if (logoUrl && !logoUrl.includes(`enhakkore/gaming-cards/${req.auth!.id}/`) && logoUrl !== group.logoUrl) throw ApiError.badRequest('Upload the logo here, then save.');
    let allowedModes: string[] | undefined;
    if (modes && group.gameId) {
      const config = await prisma.gameConfig.findUnique({ where: { categoryId: group.gameId } });
      const known = new Set(parseObjects<{ key: string }>(config?.modes).map((m) => m.key));
      allowedModes = modes.filter((m) => known.has(m));
    }
    const updated = await prisma.gamingGroup.update({ where: { id: group.id }, data: { ...rest, ...(logoUrl !== undefined ? { logoUrl: logoUrl || null } : {}), ...(allowedModes ? { modes: JSON.stringify(allowedModes) } : {}) } });
    res.json({ joinMode: updated.joinMode, privacy: updated.privacy, recruiting: updated.recruiting });
  }),
);

/**
 * Add a player: the Leader, or an Elder allowed to invite, adds any member by
 * their Enhakkore username or gaming card. They get an invitation and join in
 * one tap (the one-guild-per-game rule still applies when they accept).
 */
gamingMember.post(
  '/groups/:slug/invite',
  requireAuth,
  guildInviteLimiter,
  route(async (req, res) => {
    const { userId, username } = z.object({ userId: z.string().min(5).optional(), username: z.string().trim().min(2).max(40).optional() }).refine((v) => v.userId || v.username, 'Choose a player.').parse(req.body);
    const group = await groupFor(req.params.slug);
    await requireAuthority(group, req.auth!.id, 'INVITE');
    const user = await prisma.user.findFirst({ where: { status: 'ACTIVE', ...(userId ? { id: userId } : { username: { equals: username!.replace(/^@/, '').toLowerCase() } }) }, select: { id: true, name: true, username: true } });
    if (!user) throw ApiError.notFound('No member with that username. Check the spelling, or share the invite link instead.');
    if (user.id === req.auth!.id) throw ApiError.badRequest('You are already here.');
    const [mine, theirs] = await Promise.all([blockedSet(req.auth!.id), blockedSet(user.id)]);
    if (mine.has(user.id) || theirs.has(req.auth!.id) || (await ownerHiddenFrom(req.auth, user.id))) throw ApiError.notFound('No member with that username. Check the spelling, or share the invite link instead.');
    // Age safety: a named invitation (and a small team chat) only within the same age category.
    if (!(await mayPrivatelyInteract(req.auth!.id, user.id))) throw ApiError.notFound('No member with that username. Check the spelling, or share the invite link instead.');
    // The 14-day pause after a change of age category covers named invitations too: the inviter is
    // told about their own pause; the invited member's pause gets the not-found answer.
    await assertUserNotInAgeCooldown(req.auth!.id);
    if (await userInAgeCooldown(user.id)) throw ApiError.notFound('No member with that username. Check the spelling, or share the invite link instead.');
    // The group belongs to its owner's category, whoever sends the invitation.
    if (!(await spaceAdmits(group.ownerId, user.id, { type: 'GAMING_GROUP', id: group.id }))) throw ApiError.notFound('No member with that username. Check the spelling, or share the invite link instead.');
    const existing = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: user.id } } });
    if (existing?.status === 'ACTIVE') return res.json({ status: 'ACTIVE', name: playerName(user) });
    if (existing?.status === 'INVITED') return res.json({ status: 'INVITED', name: playerName(user) });
    await prisma.gamingGroupMember.upsert({ where: { groupId_userId: { groupId: group.id, userId: user.id } }, create: { groupId: group.id, userId: user.id, status: 'INVITED' }, update: { status: 'INVITED', leftAt: null } });
    await prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: user.id, action: 'INVITED', byId: req.auth!.id } });
    await notify({ userId: user.id, type: 'INVITATION', title: `Invitation: ${group.name}`, body: `${req.auth!.name} invited you to join their ${group.kind === 'GUILD' ? 'guild' : group.kind.toLowerCase()}${group.game ? ` (${group.game})` : ''}. Tap to accept.`, link: `/experiences/gaming/groups/${group.slug}`, dedupeKey: `group-invite:${group.id}` });
    res.json({ status: 'INVITED', name: playerName(user) });
  }),
);

/** Find players to add: by Enhakkore username or name, or by their gaming card for this game. */
gamingMember.get(
  '/groups/:slug/find-players',
  requireAuth,
  route(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '').slice(0, 40) : '';
    if (q.length < 2) return res.json({ items: [] });
    const group = await groupFor(req.params.slug);
    await requireAuthority(group, req.auth!.id, 'INVITE');
    const blocked = [...(await blockedSet(req.auth!.id)), ...(await ownersHiddenFrom(req.auth))];
    // Age safety: own category only; a valid date of birth is needed to search.
    const seen = discoverableWhere(await discoveryGroupOf(req.auth!.id));
    const users = await prisma.user.findMany({
      where: { AND: [seen], status: 'ACTIVE', id: { not: req.auth!.id, notIn: [...blocked] }, profileVisibility: { not: 'HIDDEN' }, OR: [{ username: textContains(q.toLowerCase()) }, { name: textContains(q) }] },
      select: { id: true, name: true, username: true, avatarUrl: true },
      take: 8,
    });
    const cards = group.gameId ? await prisma.gamingProfile.findMany({
      where: { gameId: group.gameId, userId: { not: req.auth!.id, notIn: [...blocked] }, user: { AND: [seen], status: 'ACTIVE', profileVisibility: { not: 'HIDDEN' } }, OR: [{ gameUsername: textContains(q) }, { playerId: textContains(q) }] },
      select: { gameUsername: true, playerId: true, user: { select: { id: true, name: true, username: true, avatarUrl: true } } },
      take: 8,
    }) : [];
    const ids = [...new Set([...cards.map((c) => c.user.id), ...users.map((u) => u.id)])].slice(0, 10);
    const statuses = new Map((await prisma.gamingGroupMember.findMany({ where: { groupId: group.id, userId: { in: ids } }, select: { userId: true, status: true } })).map((m) => [m.userId, m.status]));
    const byId = new Map([...users.map((u) => [u.id, { ...u, card: null as string | null }] as const), ...cards.map((c) => [c.user.id, { ...c.user, card: `${c.gameUsername ?? 'Player'} · ID ${c.playerId}` }] as const)]);
    res.json({ items: ids.map((id) => { const u = byId.get(id)!; return { userId: id, name: playerName(u), username: u.username, avatarUrl: u.avatarUrl, card: u.card, status: statuses.get(id) ?? null }; }) });
  }),
);

/** The invite link: make one, make a new one (the old link stops working) or turn it off. */
gamingMember.post(
  '/groups/:slug/invite-link',
  requireAuth,
  route(async (req, res) => {
    const { action } = z.object({ action: z.enum(['create', 'reset', 'off']) }).parse(req.body);
    const group = await groupFor(req.params.slug);
    await requireAuthority(group, req.auth!.id, 'INVITE');
    if (action === 'create' && group.inviteCode) return res.json({ code: group.inviteCode });
    const code = action === 'off' ? null : randomToken(9).replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || shortCode();
    await prisma.gamingGroup.update({ where: { id: group.id }, data: { inviteCode: code } });
    res.json({ code });
  }),
);

/** What an invite link shows before joining (the group only — nothing about its members). */
gamingPublic.get(
  '/gaming/groups/:slug/invite/:code',
  route(async (req, res) => {
    const group = await prisma.gamingGroup.findFirst({ where: { slug: req.params.slug, status: 'ACTIVE' }, select: { inviteCode: true, name: true } });
    res.json({ valid: !!group?.inviteCode && group.inviteCode === req.params.code, name: group?.name ?? null });
  }),
);

/**
 * The Leader (or an Elder with that permission) answers requests and removes
 * members; only the Leader makes or unmakes Elders and sets what they may do.
 */
gamingMember.post(
  '/groups/:slug/members/:userId',
  requireAuth,
  route(async (req, res) => {
    const input = z.object({ action: z.enum(['approve', 'decline', 'remove', 'captain', 'member', 'permissions', 'uninvite']), permissions: z.array(z.enum(ELDER_PERMISSIONS)).optional(), confirmTransfer: z.boolean().optional() }).parse(req.body);
    const { action } = input;
    const group = await groupFor(req.params.slug);
    const need = action === 'approve' || action === 'decline' ? 'REQUESTS' : action === 'remove' ? 'MEMBERS' : action === 'uninvite' ? 'INVITE' : 'LEADER';
    await requireAuthority(group, req.auth!.id, need);
    const target = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: req.params.userId } } });
    if (!target) throw ApiError.notFound();
    if (target.role === 'OWNER') throw ApiError.forbidden(group.kind === 'GUILD' ? 'The Guild Leader cannot be changed here. Use “Hand over leadership”.' : 'The owner cannot be changed here.');
    const link = `/experiences/gaming/groups/${group.slug}`;
    if (action === 'uninvite') {
      if (target.status !== 'INVITED') throw ApiError.conflict('This invitation has already been answered.');
      await prisma.gamingGroupMember.update({ where: { id: target.id }, data: { status: 'DECLINED' } });
    } else if (action === 'approve') {
      if (target.status !== 'PENDING') throw ApiError.conflict('This request has already been answered.');
      if (!(await spaceAdmits(group.ownerId, target.userId, { type: 'GAMING_GROUP', id: group.id }))) throw ApiError.notFound();
      // Accepting someone already in another guild of this game moves them (they asked to join).
      const result = await activate(group, target.userId, { byId: req.auth!.id, allowTransfer: true, event: 'APPROVED', requirePending: true });
      await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `Welcome to ${group.name}`, body: result.transferredFrom ? `Your request was accepted. You moved from ${result.transferredFrom.name}.` : 'Your request was accepted. The guild chat is open.', link: result.chatId ? `/account/chats/${result.chatId}` : link });
      if (result.transferredFrom) await notify({ userId: result.transferredFrom.ownerId, type: 'GUILD_UPDATE', title: 'A member moved to another guild', body: `They left ${result.transferredFrom.name} for ${group.name}.`, link: `/experiences/gaming/groups/${result.transferredFrom.slug}` });
      await recordActivity({ userId: target.userId, action: 'TEAM_JOINED', title: `Joined ${group.name}`, link, subjectType: 'GAMING_GROUP', subjectId: group.id });
    } else if (action === 'decline') {
      if (target.status !== 'PENDING') throw ApiError.conflict('This request has already been answered.');
      await endMembership(group, target.userId, 'DECLINED', req.auth!.id);
      await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `${group.name}`, body: 'Your request to join was not accepted this time.', link });
    } else if (action === 'remove') {
      if (target.status !== 'ACTIVE') throw ApiError.conflict('This player is not an active member.');
      if (target.role === 'CAPTAIN' && !(await authority(group, req.auth!.id, 'LEADER'))) throw ApiError.forbidden('Only the Leader can remove an Elder.');
      await endMembership(group, target.userId, 'REMOVED', req.auth!.id);
      await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `Removed from ${group.name}`, body: 'You are no longer a member. Your gaming card and match history are kept.', link: '/account/gaming?tab=cards' });
    } else if (action === 'permissions') {
      if (target.role !== 'CAPTAIN') throw ApiError.badRequest('Make this member an Elder first.');
      await prisma.gamingGroupMember.update({ where: { id: target.id }, data: { permissions: JSON.stringify(input.permissions ?? []) } });
      await prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: target.userId, action: 'PERMISSIONS', byId: req.auth!.id, note: (input.permissions ?? []).join(',') } });
    } else {
      if (target.status !== 'ACTIVE') throw ApiError.conflict('This player is not an active member.');
      const role = action === 'captain' ? 'CAPTAIN' : 'MEMBER';
      await prisma.gamingGroupMember.update({ where: { id: target.id }, data: { role, ...(role === 'MEMBER' ? { permissions: '[]' } : {}) } });
      await prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: target.userId, action: role === 'CAPTAIN' ? 'PROMOTED' : 'DEMOTED', byId: req.auth!.id } });
      await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `${group.name}`, body: role === 'CAPTAIN' ? `You are now ${group.kind === 'GUILD' ? 'an Elder' : 'a captain'}.` : `You are now a member (no longer ${group.kind === 'GUILD' ? 'an Elder' : 'a captain'}).`, link });
    }
    res.json({ ok: true });
  }),
);

/** The Leader hands the guild to another active member, who becomes Leader; the old Leader becomes an Elder. */
gamingMember.post(
  '/groups/:slug/leader',
  requireAuth,
  route(async (req, res) => {
    const { userId } = z.object({ userId: z.string().min(5) }).parse(req.body);
    const group = await groupFor(req.params.slug);
    const me = await requireAuthority(group, req.auth!.id, 'LEADER');
    const target = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId } } });
    if (!target || target.status !== 'ACTIVE' || target.userId === me.userId) throw ApiError.badRequest('Choose an active member of this group.');
    await prisma.$transaction([
      prisma.gamingGroupMember.update({ where: { id: target.id }, data: { role: 'OWNER', permissions: '[]' } }),
      prisma.gamingGroupMember.update({ where: { id: me.id }, data: { role: 'CAPTAIN', permissions: JSON.stringify(ELDER_PERMISSIONS) } }),
      prisma.gamingGroup.update({ where: { id: group.id }, data: { ownerId: target.userId } }),
      prisma.gamingMembershipEvent.create({ data: { groupId: group.id, userId: target.userId, action: 'LEADER_TRANSFERRED', byId: me.userId } }),
    ]);
    await notify({ userId: target.userId, type: 'GUILD_UPDATE', title: `You now lead ${group.name}`, body: `${req.auth!.name} handed the leadership to you.`, link: `/experiences/gaming/groups/${group.slug}` });
    res.json({ ok: true });
  }),
);

gamingMember.post(
  '/groups/:slug/leave',
  requireAuth,
  route(async (req, res) => {
    const group = await groupFor(req.params.slug);
    const me = await prisma.gamingGroupMember.findUnique({ where: { groupId_userId: { groupId: group.id, userId: req.auth!.id } } });
    if (!me || !['ACTIVE', 'PENDING'].includes(me.status)) return res.json({ ok: true });
    if (me.role === 'OWNER') throw ApiError.badRequest(group.kind === 'GUILD' ? 'You lead this guild. Hand over the leadership first.' : 'You own this group. Hand it to another member first.');
    await endMembership(group, req.auth!.id, me.status === 'PENDING' ? 'DECLINED' : 'LEFT', req.auth!.id);
    res.json({ ok: true });
  }),
);

/* ---------------------- Gaming invitations (nearby, friends, link) ---------------------- */

const inviteSchema = z.object({
  kind: z.enum(['NEARBY', 'FRIENDS', 'EXTERNAL']),
  game: z.string().trim().min(2).max(60),
  platform: z.string().trim().min(2).max(60),
  slotsNeeded: z.number().int().min(1).max(10),
  playStyle: z.string().trim().max(40).optional().or(z.literal('')),
  message: z.string().trim().max(300).optional().or(z.literal('')),
  meetingArea: z.string().trim().max(120).optional().or(z.literal('')),
  minutes: z.number().int().min(5).max(24 * 60).default(GAME_INVITE_DEFAULT_MINUTES),
  friendIds: z.array(z.string().min(5)).max(100).optional(),
});

/** Coordinates or map pins are refused in invitation details and temporary chats. */
export function looksLikeExactLocation(text: string) {
  return /-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/.test(text) || /(maps\.google|google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl|geo:|what3words|plus\.codes)/i.test(text);
}

gamingMember.post(
  '/invites',
  requireAuth,
  inviteLimiter,
  route(async (req, res) => {
    const input = inviteSchema.parse(req.body);
    for (const text of [input.message, input.meetingArea]) {
      if (text && looksLikeExactLocation(text)) throw ApiError.badRequest('Do not share exact coordinates or map pins. Describe a public area instead (for example “near Mlimani City”).');
    }
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { id: true, name: true, username: true, dateOfBirth: true, nearbyGaming: true, approxLat: true, approxLng: true, approxLocatedAt: true } });
    const expiresAt = new Date(Date.now() + input.minutes * 60_000);
    let recipients: string[] = [];
    let grid: { lat: number; lng: number } | null = null;
    if (input.kind === 'NEARBY') {
      // Age category from the stored date of birth; invitations only reach the same category.
      const myGroup = ageGroup(me.dateOfBirth);
      if (myGroup === 'UNKNOWN') throw ApiError.forbidden('Add your date of birth in your profile first — nearby invitations need it to keep members safe.');
      await assertUserNotInAgeCooldown(me.id);
      // Mutual opt-in: only members who can themselves receive nearby invitations may send them.
      if (!me.nearbyGaming) throw new ApiError(403, 'Switch on nearby gaming first. Nearby invitations go both ways: people near you can then invite you too.', 'opt_in');
      if (input.minutes > 60) throw ApiError.badRequest('Nearby invitations last at most an hour.');
      if (!me.approxLocatedAt || Date.now() - me.approxLocatedAt.getTime() > LOCATION_FRESH_MS || me.approxLat === null || me.approxLng === null) {
        throw new ApiError(409, 'Share your approximate location first so we can find players near you.', 'location_needed');
      }
      grid = { lat: me.approxLat, lng: me.approxLng };
      const blocked = await blockedSet(me.id);
      // A coarse box first, then the 2 km check on the snapped cells with a per-pair offset.
      const box = (NEARBY_RADIUS_KM + 1) / 111 + 0.02;
      const candidates = await prisma.user.findMany({
        where: {
          id: { not: me.id },
          status: 'ACTIVE',
          nearbyGaming: true,
          approxLocatedAt: { gt: new Date(Date.now() - LOCATION_FRESH_MS) },
          approxLat: { gte: grid.lat - box, lte: grid.lat + box },
          approxLng: { gte: grid.lng - box * 1.5, lte: grid.lng + box * 1.5 },
          ...dobWhere(myGroup),
        },
        select: { id: true, dateOfBirth: true, approxLat: true, approxLng: true },
        take: 500,
      });
      recipients = candidates
        .filter((c) => !blocked.has(c.id) && ageGroup(c.dateOfBirth) === myGroup && approxBand({ id: me.id, lat: grid!.lat, lng: grid!.lng, group: myGroup }, { id: c.id, lat: c.approxLat!, lng: c.approxLng!, group: myGroup }, 'gaming').km <= NEARBY_RADIUS_KM)
        .slice(0, 50)
        .map((c) => c.id);
    } else if (input.kind === 'FRIENDS') {
      // The 14-day pause after a change of age category covers personal invitations too.
      await assertUserNotInAgeCooldown(me.id);
      const friends = await friendIds(me.id);
      recipients = input.friendIds?.length ? input.friendIds.filter((id) => friends.includes(id)) : friends;
      // Age safety: a friend invitation opens a small private chat, so it only goes to
      // friends this member may talk to privately (never adult–minor or across teen bands).
      if (recipients.length) {
        const mine = ageGroup(me.dateOfBirth);
        const rows = await prisma.user.findMany({ where: { id: { in: recipients } }, select: { id: true, dateOfBirth: true, ageCategoryChangedAt: true } });
        const allowed = new Set(rows.filter((r) => canPrivatelyInteract(mine, ageGroup(r.dateOfBirth)) && !inAgeCategoryCooldown(r.ageCategoryChangedAt)).map((r) => r.id));
        recipients = recipients.filter((id) => allowed.has(id));
      }
      if (recipients.length === 0) throw ApiError.badRequest('You have no friends to invite yet. Try Nearby Players or an outside link.');
    }
    const token = input.kind === 'EXTERNAL' ? randomToken(18) : null;
    const invite = await prisma.gameInvite.create({
      data: {
        kind: input.kind,
        requesterId: me.id,
        game: input.game,
        platform: input.platform,
        slotsNeeded: input.slotsNeeded,
        slotsRemaining: input.slotsNeeded,
        playStyle: input.playStyle || null,
        message: input.message || null,
        meetingArea: input.meetingArea || null,
        expiresAt,
        tokenHash: token ? sha256(token) : null,
        gridLat: grid?.lat ?? null,
        gridLng: grid?.lng ?? null,
        recipients: { create: recipients.map((userId) => ({ userId })) },
      },
    });
    // The temporary chat, tied to this invitation. Closes 12 hours after the invitation.
    const conversation = await prisma.conversation.create({
      data: { kind: 'GAMING', subjectType: 'GAME_INVITE', subjectId: invite.id, title: `${input.game} · ${playerName(me)}`, expiresAt: new Date(expiresAt.getTime() + 12 * 3600 * 1000), members: { create: { userId: me.id, role: 'ORGANIZER' } } },
    });
    await prisma.gameInvite.update({ where: { id: invite.id }, data: { conversationId: conversation.id } });
    const label = input.kind === 'NEARBY' ? 'Nearby gaming invitation' : `${playerName(me)} invited you to play`;
    for (const userId of recipients) {
      await notify({
        userId,
        type: 'GAMING_INVITE',
        title: label,
        body: `${input.game} on ${input.platform} · ${input.slotsNeeded} player${input.slotsNeeded > 1 ? 's' : ''} needed${input.kind === 'NEARBY' ? ' · within 2 km' : ''}`,
        link: `/gaming/invites/${invite.id}`,
        dedupeKey: `game-invite:${invite.id}`,
      });
    }
    res.status(201).json({
      id: invite.id,
      expiresAt,
      // Whether anyone was reached is not disclosed for nearby invitations (it would say
      // "someone is within 2 km"): always true. Friend invitations always reach someone.
      reached: true,
      link: token ? `${env.appUrl}/join/game/${token}` : null,
    });
  }),
);

async function expireIfDue(invite: { id: string; status: string; expiresAt: Date }) {
  if (invite.status === 'OPEN' && invite.expiresAt.getTime() <= Date.now()) {
    await prisma.gameInvite.updateMany({ where: { id: invite.id, status: 'OPEN' }, data: { status: 'EXPIRED' } });
    return 'EXPIRED';
  }
  return invite.status;
}

async function inviteView(invite: Awaited<ReturnType<typeof prisma.gameInvite.findUniqueOrThrow>>, viewerId: string | null) {
  const status = await expireIfDue(invite);
  const requester = await prisma.user.findUnique({ where: { id: invite.requesterId }, select: { id: true, name: true, username: true, avatarUrl: true, dateOfBirth: true } });
  const isRequester = viewerId === invite.requesterId;
  // Age safety: a forwarded invitation link never names a requester of the other age category
  // (signed-out visitors count as not under 16); accepting it is refused anyway.
  const requesterShown = !!requester && (isRequester || appearsTo(await viewerGroup(viewerId), requester.dateOfBirth));
  const mine = viewerId ? await prisma.gameInviteResponse.findUnique({ where: { inviteId_userId: { inviteId: invite.id, userId: viewerId } } }) : null;
  // Accepted players are shown to the requester and to the other accepted players. Declines are never shown.
  const accepted = isRequester || mine?.status === 'ACCEPTED'
    ? await prisma.gameInviteResponse.findMany({ where: { inviteId: invite.id, status: 'ACCEPTED' }, orderBy: { createdAt: 'asc' } })
    : [];
  const acceptedUsers = accepted.length ? await prisma.user.findMany({ where: { id: { in: accepted.map((a) => a.userId) } }, select: { id: true, name: true, username: true, avatarUrl: true } }) : [];
  return {
    id: invite.id,
    kind: invite.kind,
    game: invite.game,
    platform: invite.platform,
    playStyle: invite.playStyle,
    message: invite.message,
    meetingArea: invite.meetingArea,
    slotsNeeded: invite.slotsNeeded,
    slotsRemaining: invite.slotsRemaining,
    expiresAt: invite.expiresAt,
    status,
    requester: requester && requesterShown ? { id: requester.id, name: playerName(requester), avatarUrl: requester.avatarUrl } : null,
    isRequester,
    myResponse: mine?.status ?? null,
    accepted: acceptedUsers.map((u) => ({ id: u.id, name: playerName(u), avatarUrl: u.avatarUrl })),
    conversationId: isRequester || mine?.status === 'ACCEPTED' ? invite.conversationId : null,
    linkActive: invite.kind === 'EXTERNAL' ? !!invite.tokenHash : undefined,
  };
}

gamingMember.get(
  '/invites',
  requireAuth,
  route(async (req, res) => {
    const [created, received] = await Promise.all([
      prisma.gameInvite.findMany({ where: { requesterId: req.auth!.id }, orderBy: { createdAt: 'desc' }, take: 20 }),
      prisma.gameInvite.findMany({ where: { OR: [{ recipients: { some: { userId: req.auth!.id } } }, { responses: { some: { userId: req.auth!.id, status: 'ACCEPTED' } } }] }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    res.json({ created: await Promise.all(created.map((i) => inviteView(i, req.auth!.id))), received: await Promise.all(received.map((i) => inviteView(i, req.auth!.id))) });
  }),
);

/** Who may see an invitation: the requester, the people it was sent to, and accepted players. */
async function visibleInvite(id: string, viewerId: string) {
  const invite = await prisma.gameInvite.findUnique({ where: { id } });
  if (!invite) throw ApiError.notFound('This invitation does not exist.');
  if (invite.requesterId === viewerId) return invite;
  const [recipient, response] = await Promise.all([
    prisma.gameInviteRecipient.findUnique({ where: { inviteId_userId: { inviteId: id, userId: viewerId } } }),
    prisma.gameInviteResponse.findUnique({ where: { inviteId_userId: { inviteId: id, userId: viewerId } } }),
  ]);
  if (!recipient && !response) throw ApiError.notFound('This invitation does not exist.');
  return invite;
}

gamingMember.get(
  '/invites/:id',
  requireAuth,
  route(async (req, res) => {
    const invite = await visibleInvite(req.params.id, req.auth!.id);
    res.json(await inviteView(invite, req.auth!.id));
  }),
);

/** Public view of an outside link: the game and details only — no location, no contacts. */
gamingPublic.get(
  '/gaming/invite-links/:token',
  route(async (req, res) => {
    const invite = await prisma.gameInvite.findUnique({ where: { tokenHash: sha256(req.params.token) } });
    if (!invite) throw ApiError.notFound('This invitation link is not valid. It may have been cancelled.');
    const view = await inviteView(invite, req.auth?.id ?? null);
    res.json({ ...view, conversationId: view.conversationId, meetingArea: null });
  }),
);

/**
 * Accept. The response row is created first (one per person), then a slot is
 * taken with a conditional decrement — so two people can never take the same
 * last slot and the same person cannot accept twice.
 */
gamingMember.post(
  '/invites/:id/accept',
  requireAuth,
  route(async (req, res) => {
    const { token } = z.object({ token: z.string().max(100).optional() }).parse(req.body ?? {});
    const invite = await prisma.gameInvite.findUnique({ where: { id: req.params.id } });
    if (!invite) throw ApiError.notFound('This invitation does not exist.');
    if (invite.requesterId === req.auth!.id) throw ApiError.badRequest('This is your own invitation.');
    if (invite.kind === 'EXTERNAL') {
      if (!token || !invite.tokenHash || sha256(token) !== invite.tokenHash) throw ApiError.forbidden('Open the invitation link again to accept.');
    } else {
      const recipient = await prisma.gameInviteRecipient.findUnique({ where: { inviteId_userId: { inviteId: invite.id, userId: req.auth!.id } } });
      if (!recipient) throw ApiError.notFound('This invitation does not exist.');
    }
    if ((await blockedSet(req.auth!.id)).has(invite.requesterId)) throw ApiError.notFound('This invitation does not exist.');
    // Age safety: accepting joins a small private chat, so only within the same age category
    // (this also stops a forwarded outside link from bypassing the rule).
    if (!(await mayPrivatelyInteract(req.auth!.id, invite.requesterId))) throw ApiError.forbidden(INVITE_REFUSED);
    // Nor during the 14-day pause after a change of the member's own age category.
    await assertUserNotInAgeCooldown(req.auth!.id);
    const existing = await prisma.gameInviteResponse.findUnique({ where: { inviteId_userId: { inviteId: invite.id, userId: req.auth!.id } } });
    if (existing?.status === 'ACCEPTED') return res.json({ accepted: true, conversationId: invite.conversationId });
    if (existing) await prisma.gameInviteResponse.delete({ where: { id: existing.id } });
    try {
      await prisma.gameInviteResponse.create({ data: { inviteId: invite.id, userId: req.auth!.id, status: 'ACCEPTED' } });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') return res.json({ accepted: true, conversationId: invite.conversationId });
      throw error;
    }
    const taken = await prisma.gameInvite.updateMany({
      where: { id: invite.id, status: 'OPEN', slotsRemaining: { gt: 0 }, expiresAt: { gt: new Date() } },
      data: { slotsRemaining: { decrement: 1 } },
    });
    if (taken.count === 0) {
      await prisma.gameInviteResponse.deleteMany({ where: { inviteId: invite.id, userId: req.auth!.id } });
      await expireIfDue(invite);
      throw ApiError.conflict('Sorry — this invitation is already full or has expired.');
    }
    const after = await prisma.gameInvite.findUniqueOrThrow({ where: { id: invite.id } });
    if (after.slotsRemaining <= 0) await prisma.gameInvite.updateMany({ where: { id: invite.id, status: 'OPEN' }, data: { status: 'FULL' } });
    if (invite.conversationId) {
      await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: invite.conversationId, userId: req.auth!.id } }, create: { conversationId: invite.conversationId, userId: req.auth!.id }, update: {} });
    }
    await notify({
      userId: invite.requesterId,
      type: 'GAMING_INVITE',
      title: `${req.auth!.name} accepted your invitation`,
      body: `${invite.game} · ${Math.max(0, after.slotsRemaining)} place${after.slotsRemaining === 1 ? '' : 's'} left`,
      link: `/gaming/invites/${invite.id}`,
    });
    res.json({ accepted: true, conversationId: invite.conversationId });
  }),
);

/** Declining is silent: the requester is never told who declined or ignored. */
gamingMember.post(
  '/invites/:id/decline',
  requireAuth,
  route(async (req, res) => {
    const invite = await visibleInvite(req.params.id, req.auth!.id);
    if (invite.requesterId === req.auth!.id) throw ApiError.badRequest('This is your own invitation.');
    const existing = await prisma.gameInviteResponse.findUnique({ where: { inviteId_userId: { inviteId: invite.id, userId: req.auth!.id } } });
    if (existing?.status === 'ACCEPTED') throw ApiError.badRequest('You already accepted. Leave the chat if you cannot make it.');
    await prisma.gameInviteResponse.upsert({ where: { inviteId_userId: { inviteId: invite.id, userId: req.auth!.id } }, create: { inviteId: invite.id, userId: req.auth!.id, status: 'DECLINED' }, update: { status: 'DECLINED' } });
    res.json({ ok: true });
  }),
);

gamingMember.post(
  '/invites/:id/cancel',
  requireAuth,
  route(async (req, res) => {
    const invite = await prisma.gameInvite.findUnique({ where: { id: req.params.id } });
    if (!invite || invite.requesterId !== req.auth!.id) throw ApiError.notFound();
    await prisma.gameInvite.update({ where: { id: invite.id }, data: { status: 'CANCELLED', tokenHash: null } });
    const accepted = await prisma.gameInviteResponse.findMany({ where: { inviteId: invite.id, status: 'ACCEPTED' }, select: { userId: true } });
    await notifyMany(accepted.map((a) => a.userId), { type: 'GAMING_INVITE', title: 'Gaming invitation cancelled', body: `${invite.game} was cancelled by the organiser.`, link: `/gaming/invites/${invite.id}` });
    res.json({ ok: true });
  }),
);

/** Stops an outside link from working (people who already accepted keep their place). */
gamingMember.post(
  '/invites/:id/revoke-link',
  requireAuth,
  route(async (req, res) => {
    const invite = await prisma.gameInvite.findUnique({ where: { id: req.params.id } });
    if (!invite || invite.requesterId !== req.auth!.id) throw ApiError.notFound();
    await prisma.gameInvite.update({ where: { id: invite.id }, data: { tokenHash: null } });
    res.json({ ok: true });
  }),
);

/** Expires invitations that ran out (called every few minutes by the server). */
export async function expireGameInvites() {
  await prisma.gameInvite.updateMany({ where: { status: 'OPEN', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } });
}

/* ----------------------------- Gaming discovery helpers ------------------------- */

gamingPublic.get(
  '/gaming/games',
  route(async (_req, res) => {
    const games = await prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED' }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, slug: true, icon: true, group: true } });
    res.json({ items: games });
  }),
);

export { isGamingStaff };
