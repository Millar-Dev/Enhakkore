import { ageGroup, discoverableWhere, discoveryGroupOf, dobWhere, inAgeCategoryCooldown, knownGroup, mayPrivatelyInteract } from '../services/ageSafety';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { topGamesFirst } from '@enhakkore/shared';
import { ApiError, route } from '../lib/http';
import { parseObjects, readJsonSetting } from '../lib/json';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import { requireAuth, type AuthUser } from '../middleware/auth';
import { recordActivity } from '../services/activity';
import { authority, currentGuild, guildKeyOf, normaliseGuildId, parseList, ROLE_LABEL } from '../services/guilds';
import { notify, notifyMany, notifyStaff } from '../services/notifications';
import { BAND_ORDER, approxBand, blockedSet, locationShown } from '../services/social';
import { ownerHiddenFrom, ownersHiddenFrom } from '../services/ownerPresence';
import { assetBelongsTo, baseUrlOf, fileStorage } from '../services/storage';
import { addToSubjectChat } from '../services/subjectChat';
import { recheckSubjectChatLive, removeFromConversation } from '../realtime/socket';
import { gamingUnlock } from '../services/gamingUnlock';

/**
 * The Gaming Hub (R12): the hub and each game's own page, gaming cards,
 * registering an existing guild, the guild directory, Match Finder,
 * guild-versus-guild matches, results and leaderboards.
 *
 * Everything shown comes from records: no invented players, guilds, scores
 * or rankings. Rankings use only results both sides confirmed, or that the
 * gaming team verified.
 */

export const hubPublic = Router();
export const hubMember = Router();
hubMember.use(requireAuth);

const writeLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many requests. Try again in a little while.' } } });

/* -------------------------------- helpers -------------------------------- */

type Mode = { key: string; label: string };

export interface RankingRules { win: number; draw: number; loss: number; note: string }
export const RANKING_DEFAULTS: RankingRules = {
  win: 3,
  draw: 1,
  loss: 0,
  note: 'Points come only from guild matches whose result both guilds confirmed, or that the Enhakkore gaming team verified after a dispute. Each game uses the same points, so the overall table adds up points across games.',
};
export const rankingRules = () => readJsonSetting<RankingRules>('gaming.ranking', RANKING_DEFAULTS);

/** Age category from the stored date of birth (under 16 / 16+); never from the request. */

const playerName = (u: { name: string; username: string | null }) => (u.username ? `@${u.username}` : u.name.split(' ')[0] ?? 'Player');

function configOut(config: { coverImage: string | null; enabled: boolean; featured: boolean; supportsGuilds: boolean; modes: string; playerIdLabel: string; playerIdRequired: boolean; guildIdLabel: string; statFields: string } | null) {
  return {
    coverImage: config?.coverImage ?? null,
    enabled: config?.enabled ?? true,
    featured: config?.featured ?? false,
    supportsGuilds: config?.supportsGuilds ?? false,
    modes: parseObjects<Mode>(config?.modes),
    playerIdLabel: config?.playerIdLabel ?? 'Player ID',
    playerIdRequired: config?.playerIdRequired ?? true,
    guildIdLabel: config?.guildIdLabel ?? 'Guild ID',
    statFields: parseObjects<Mode>(config?.statFields),
  };
}

async function gameBySlug(slug: string) {
  const game = await prisma.category.findFirst({ where: { kind: 'GAME', slug, status: 'PUBLISHED' }, include: { gameConfig: true } });
  if (!game || game.gameConfig?.enabled === false) throw ApiError.notFound('That game is not in the Gaming Hub.');
  return game;
}
async function gameById(id: string) {
  const game = await prisma.category.findFirst({ where: { kind: 'GAME', id }, include: { gameConfig: true } });
  if (!game || game.gameConfig?.enabled === false || game.status !== 'PUBLISHED') throw ApiError.badRequest('Choose a game from the list.');
  return game;
}

/** Wins, draws and losses for guilds (or players), from counted results only. */
async function standings(filter: { kind: 'GUILD' | 'PLAYER'; gameId?: string; mode?: string }) {
  const rules = await rankingRules();
  const rows = await prisma.gameMatch.findMany({
    where: { kind: filter.kind, resultStatus: { in: ['CONFIRMED', 'VERIFIED'] }, ...(filter.gameId ? { gameId: filter.gameId } : {}), ...(filter.mode ? { mode: filter.mode } : {}) },
    select: { homeGuildId: true, awayGuildId: true, homeUserId: true, awayUserId: true, homeScore: true, awayScore: true },
  });
  const table = new Map<string, { id: string; played: number; wins: number; draws: number; losses: number; points: number }>();
  const row = (id: string) => table.get(id) ?? table.set(id, { id, played: 0, wins: 0, draws: 0, losses: 0, points: 0 }).get(id)!;
  for (const m of rows) {
    const home = filter.kind === 'GUILD' ? m.homeGuildId : m.homeUserId;
    const away = filter.kind === 'GUILD' ? m.awayGuildId : m.awayUserId;
    if (!home || !away || m.homeScore === null || m.awayScore === null) continue;
    const h = row(home);
    const a = row(away);
    h.played++;
    a.played++;
    if (m.homeScore === m.awayScore) { h.draws++; a.draws++; h.points += rules.draw; a.points += rules.draw; }
    else if (m.homeScore > m.awayScore) { h.wins++; a.losses++; h.points += rules.win; a.points += rules.loss; }
    else { a.wins++; h.losses++; a.points += rules.win; h.points += rules.loss; }
  }
  return [...table.values()].sort((x, y) => y.points - x.points || y.wins - x.wins || x.played - y.played);
}

async function leaderboard(filter: { gameId?: string; mode?: string }, take = 50) {
  const table = await standings({ kind: 'GUILD', ...filter });
  const guilds = await prisma.gamingGroup.findMany({ where: { id: { in: table.map((t) => t.id) }, verification: 'VERIFIED', status: 'ACTIVE' }, select: { id: true, name: true, slug: true, logoUrl: true, gameRef: { select: { name: true, slug: true } } } });
  const byId = new Map(guilds.map((g) => [g.id, g]));
  return table
    .filter((t) => byId.has(t.id))
    .slice(0, take)
    .map((t, index) => ({ position: index + 1, ...t, guild: { name: byId.get(t.id)!.name, slug: byId.get(t.id)!.slug, logoUrl: byId.get(t.id)!.logoUrl, game: byId.get(t.id)!.gameRef } }));
}

function guildCard(g: { id: string; slug: string; name: string; logoUrl: string | null; verification: string; modes: string; foundedOn: Date | null; recruiting: boolean; city: string | null; countryId: string | null; gameRef?: { name: string; slug: string } | null; _count?: { members: number } }, extra: { country?: string | null; points?: number | null; position?: number | null } = {}) {
  return {
    slug: g.slug,
    name: g.name,
    logoUrl: g.logoUrl,
    verified: g.verification === 'VERIFIED',
    game: g.gameRef ?? null,
    modes: parseList(g.modes),
    members: g._count?.members ?? 0,
    foundedOn: g.foundedOn,
    recruiting: g.recruiting,
    city: g.city,
    country: extra.country ?? null,
    points: extra.points ?? null,
    position: extra.position ?? null,
  };
}

/** A member's gaming card for one game, with their current guild read fresh. */
async function cardOut(profile: { id: string; userId: string; gameId: string; gameUsername: string; playerId: string | null; screenshotUrl: string | null; photoUrl: string | null; stats: string; updatedAt: Date }, opts: { viewerId?: string | null } = {}) {
  const [user, game] = await Promise.all([
    prisma.user.findUnique({ where: { id: profile.userId }, select: { id: true, name: true, username: true, avatarUrl: true, city: true, country: true, profileFields: true } }),
    prisma.category.findUnique({ where: { id: profile.gameId }, include: { gameConfig: true } }),
  ]);
  const config = configOut(game?.gameConfig ?? null);
  const stats = (() => {
    try { return JSON.parse(profile.stats) as Record<string, string>; } catch { return {}; }
  })();
  const record = (await standings({ kind: 'PLAYER', gameId: profile.gameId })).find((r) => r.id === profile.userId) ?? null;
  return {
    id: profile.id,
    game: { id: profile.gameId, name: game?.name ?? 'Game', slug: game?.slug ?? '', coverImage: config.coverImage, supportsGuilds: config.supportsGuilds },
    // "Location: private" is respected on gaming cards too (M-9); the owner always sees their own.
    owner: user ? (() => { const where = opts.viewerId === user.id || locationShown(user); return { id: user.id, name: playerName(user), username: user.username, city: where ? user.city : null, country: where ? user.country : null }; })() : null,
    isMine: opts.viewerId === profile.userId,
    gameUsername: profile.gameUsername,
    playerId: profile.playerId,
    playerIdLabel: config.playerIdLabel,
    photoUrl: profile.photoUrl ?? user?.avatarUrl ?? null,
    usesAccountPhoto: !profile.photoUrl,
    screenshotUrl: profile.screenshotUrl,
    // What the member states about themselves, labelled as such on the card.
    stats: config.statFields.filter((f) => stats[f.key]).map((f) => ({ key: f.key, label: f.label, value: String(stats[f.key]).slice(0, 20) })),
    // Guilds only exist for games that have them; read from current membership every time.
    guild: config.supportsGuilds ? await currentGuild(profile.userId, profile.gameId) : null,
    // Enhakkore matches with a counted result.
    record: record ? { played: record.played, wins: record.wins, draws: record.draws, losses: record.losses } : { played: 0, wins: 0, draws: 0, losses: 0 },
    updatedAt: profile.updatedAt,
  };
}

/** Pictures on a card must be the member's own uploads (or their profile photo). */
function ownImage(url: string | undefined | null, userId: string, avatar: string | null) {
  if (!url) return true;
  return url === avatar || url.includes(`enhakkore/gaming-cards/${userId}/`);
}

/* ------------------------------ Hub and games ------------------------------ */

/** Just the games and their settings: small and quick, for forms and pickers. */
hubPublic.get(
  '/gaming/game-settings',
  route(async (_req, res) => {
    const games = await prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED', OR: [{ gameConfig: null }, { gameConfig: { enabled: true } }] }, include: { gameConfig: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ games: games.map((g) => ({ id: g.id, name: g.name, slug: g.slug, group: g.group, ...configOut(g.gameConfig) })) });
  }),
);

hubPublic.get(
  '/gaming/hub',
  route(async (_req, res) => {
    const now = new Date();
    const [games, tournaments, guilds, communities, matches, sessions, top, cardCount, guildCount, unlock] = await Promise.all([
      prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED', OR: [{ gameConfig: null }, { gameConfig: { enabled: true } }] }, include: { gameConfig: true, _count: { select: { gamingProfiles: true, guilds: { where: { verification: 'VERIFIED', status: 'ACTIVE' } } } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      prisma.tournament.findMany({ where: { status: { in: ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS'] }, isDemo: false }, include: { game: { select: { name: true, slug: true } }, _count: { select: { entries: true } } }, orderBy: [{ featured: 'desc' }, { startsAt: 'asc' }], take: 6 }),
      prisma.gamingGroup.findMany({ where: { verification: 'VERIFIED', status: 'ACTIVE' }, include: { gameRef: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } }, orderBy: { members: { _count: 'desc' } }, take: 6 }),
      prisma.community.findMany({ where: { status: 'PUBLISHED', isDemo: false, parentId: null, category: { kind: 'GAME' } }, include: { category: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } }, orderBy: [{ official: 'desc' }, { members: { _count: 'desc' } }, { category: { sortOrder: 'asc' } }, { name: 'asc' }], take: 60 }).then((rows) => topGamesFirst(rows, (c) => (c.official ? c.category?.slug : null)).slice(0, 12)),
      prisma.gameMatch.findMany({ where: { kind: 'GUILD', published: true, status: 'ACCEPTED', scheduledAt: { gte: new Date(now.getTime() - 3 * 3600_000) } }, orderBy: { scheduledAt: 'asc' }, take: 6 }),
      prisma.gamingSession.findMany({ where: { status: { in: ['OPEN', 'FULL'] }, startsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 6, include: { _count: { select: { players: true } } } }),
      leaderboard({}, 5),
      prisma.gamingProfile.count(),
      prisma.gamingGroup.count({ where: { verification: 'VERIFIED', status: 'ACTIVE' } }),
      gamingUnlock(),
    ]);
    res.json({
      stats: { players: cardCount, verifiedGuilds: guildCount },
      unlock,
      games: games.map((g) => ({ id: g.id, name: g.name, slug: g.slug, group: g.group, ...configOut(g.gameConfig), players: g._count.gamingProfiles, guilds: g._count.guilds })),
      tournaments: tournaments.map((t) => ({ slug: t.slug, title: t.title, game: t.game, category: t.category, format: t.format, status: t.status, startsAt: t.startsAt, coverImage: t.coverImage, entries: t._count.entries, slots: t.slots })),
      guilds: guilds.map((g) => guildCard(g)),
      communities: communities.map((c) => ({ slug: c.slug, name: c.name, summary: c.summary, coverImage: c.coverImage, game: c.category, members: c._count.members, joinMode: c.accessType === 'APPROVAL' ? 'APPROVAL' : 'INSTANT' })),
      guildMatches: await matchCards(matches),
      sessions: sessions.map((s) => ({ slug: s.slug, title: s.title, game: s.game, platform: s.platform, startsAt: s.startsAt, capacity: s.capacity, players: s._count.players, mode: s.mode })),
      leaderboard: top,
    });
  }),
);

hubPublic.get(
  '/gaming/games/:slug',
  route(async (req, res) => {
    const game = await gameBySlug(req.params.slug);
    const now = new Date();
    const config = configOut(game.gameConfig);
    const [tournaments, guilds, communities, matches, sessions, top, players] = await Promise.all([
      prisma.tournament.findMany({ where: { gameId: game.id, status: { in: ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS'] }, isDemo: false }, include: { _count: { select: { entries: true } } }, orderBy: [{ featured: 'desc' }, { startsAt: 'asc' }], take: 12 }),
      config.supportsGuilds ? prisma.gamingGroup.findMany({ where: { gameId: game.id, verification: 'VERIFIED', status: 'ACTIVE' }, include: { gameRef: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } }, orderBy: { members: { _count: 'desc' } }, take: 12 }) : Promise.resolve([]),
      prisma.community.findMany({ where: { status: 'PUBLISHED', isDemo: false, parentId: null, categoryId: game.id }, include: { _count: { select: { members: { where: { status: 'ACTIVE' } } } } }, orderBy: [{ official: 'desc' }, { createdAt: 'desc' }], take: 12 }),
      prisma.gameMatch.findMany({ where: { gameId: game.id, kind: 'GUILD', published: true, status: 'ACCEPTED', scheduledAt: { gte: new Date(now.getTime() - 3 * 3600_000) } }, orderBy: { scheduledAt: 'asc' }, take: 8 }),
      prisma.gamingSession.findMany({ where: { status: { in: ['OPEN', 'FULL'] }, startsAt: { gte: now }, game: textContains(game.name) }, orderBy: { startsAt: 'asc' }, take: 8, include: { _count: { select: { players: true } } } }),
      config.supportsGuilds ? leaderboard({ gameId: game.id }, 10) : Promise.resolve([]),
      prisma.gamingProfile.count({ where: { gameId: game.id } }),
    ]);
    res.json({
      game: { id: game.id, name: game.name, slug: game.slug, group: game.group, description: game.description, ...config, players },
      tournaments: tournaments.map((t) => ({ slug: t.slug, title: t.title, category: t.category, format: t.format, status: t.status, startsAt: t.startsAt, coverImage: t.coverImage, entries: t._count.entries, slots: t.slots })),
      guilds: guilds.map((g) => guildCard(g)),
      communities: communities.map((c) => ({ slug: c.slug, name: c.name, summary: c.summary, coverImage: c.coverImage, members: c._count.members, joinMode: c.accessType === 'APPROVAL' ? 'APPROVAL' : 'INSTANT' })),
      guildMatches: await matchCards(matches),
      sessions: sessions.map((s) => ({ slug: s.slug, title: s.title, platform: s.platform, startsAt: s.startsAt, capacity: s.capacity, players: s._count.players, mode: s.mode })),
      leaderboard: top,
    });
  }),
);

/** Gaming Communities: ordinary Enhakkore communities and groups whose topic is a game (no guild verification). */
hubPublic.get(
  '/gaming/communities',
  route(async (req, res) => {
    const str = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string).trim().slice(0, 60) : '');
    const game = str('game') ? await gameBySlug(str('game')) : null;
    const rows = await prisma.community.findMany({
      where: {
        status: 'PUBLISHED',
        isDemo: false,
        parentId: null,
        accessType: { not: 'PRIVATE' },
        ...(game ? { categoryId: game.id } : { category: { kind: 'GAME' } }),
        ...(str('genre') ? { category: { kind: 'GAME', group: str('genre') } } : {}),
        ...(str('q') ? { OR: [{ name: textContains(str('q')) }, { summary: textContains(str('q')) }, { description: textContains(str('q')) }] } : {}),
        ...(str('country') ? { country: { name: textContains(str('country')) } } : {}),
        ...(str('city') ? { city: { name: textContains(str('city')) } } : {}),
      },
      include: { category: { select: { name: true, slug: true, group: true, gameConfig: { select: { coverImage: true } } } }, country: { select: { name: true } }, city: { select: { name: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } }, groups: { where: { status: 'PUBLISHED' } } } } },
      orderBy: [{ official: 'desc' }, { members: { _count: 'desc' } }, { category: { sortOrder: 'asc' } }, { createdAt: 'desc' }],
      take: 60,
    });
    res.json({
      game: game ? { name: game.name, slug: game.slug, id: game.id } : null,
      genres: [...new Set((await prisma.category.findMany({ where: { kind: 'GAME', status: 'PUBLISHED' }, select: { group: true } })).map((g) => g.group).filter(Boolean))],
      unlock: await gamingUnlock(),
      items: topGamesFirst(rows, (c) => (c.official ? c.category?.slug : null)).map((c) => ({ slug: c.slug, name: c.name, summary: c.summary, coverImage: c.coverImage ?? c.category?.gameConfig?.coverImage ?? null, official: c.official, groups: c._count.groups, game: c.category ? { name: c.category.name, slug: c.category.slug, group: c.category.group } : null, members: c._count.members, place: [c.city?.name, c.country?.name].filter(Boolean).join(', ') || null, mode: c.mode, joinMode: c.accessType === 'APPROVAL' ? 'APPROVAL' : 'INSTANT' })),
    });
  }),
);

/* ------------------------------ Guild directory ------------------------------ */

const AGE_BUCKETS: Record<string, [number, number]> = { NEW: [0, 1], Y1_2: [1, 3], Y3_5: [3, 6], Y5P: [6, 200] };

hubPublic.get(
  '/gaming/guilds',
  route(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
    const str = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : '');
    const page = Math.max(1, Number(req.query.page) || 1);
    const take = 24;
    const game = str('game') ? await prisma.category.findFirst({ where: { kind: 'GAME', slug: str('game') } }) : null;
    const and: Record<string, unknown>[] = [{ verification: 'VERIFIED' }, { status: 'ACTIVE' }];
    if (game) and.push({ gameId: game.id });
    if (q) and.push({ OR: [{ name: textContains(q) }, { gameGuildId: textContains(normaliseGuildId(q)) }, { gameGuildId: textContains(q) }, { gameRef: { name: textContains(q) } }] });
    if (str('mode')) and.push({ modes: textContains(`"${str('mode')}"`) });
    if (str('country')) and.push({ countryId: str('country') });
    if (str('city')) and.push({ city: textContains(str('city')) });
    if (str('recruiting') === 'true') and.push({ recruiting: true });
    const bucket = AGE_BUCKETS[str('age')];
    if (bucket) {
      const now = Date.now();
      const year = 365.25 * 86_400_000;
      and.push({ foundedOn: { lte: new Date(now - bucket[0] * year), gt: new Date(now - bucket[1] * year) } });
    }
    const sort = str('sort') || 'ranking';
    const rows = await prisma.gamingGroup.findMany({
      where: { AND: and },
      include: { gameRef: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } },
      orderBy: sort === 'established' ? { foundedOn: 'asc' } : sort === 'members' ? { members: { _count: 'desc' } } : sort === 'active' ? { updatedAt: 'desc' } : { name: 'asc' },
      take: 400,
    });
    const table = await standings({ kind: 'GUILD', ...(game ? { gameId: game.id } : {}) });
    const points = new Map(table.map((t, i) => [t.id, { points: t.points, position: i + 1 }]));
    let list = rows;
    if (sort === 'ranking') list = [...rows].sort((a, b) => (points.get(b.id)?.points ?? -1) - (points.get(a.id)?.points ?? -1) || b._count.members - a._count.members);
    const countries = new Map((await prisma.country.findMany({ where: { id: { in: [...new Set(list.map((g) => g.countryId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
    const slice = list.slice((page - 1) * take, page * take);
    res.json({
      total: list.length,
      page,
      pages: Math.max(1, Math.ceil(list.length / take)),
      items: slice.map((g) => guildCard(g, { country: g.countryId ? countries.get(g.countryId) : null, points: points.get(g.id)?.points ?? 0, position: points.get(g.id)?.position ?? null })),
    });
  }),
);

hubPublic.get(
  '/gaming/leaderboards',
  route(async (req, res) => {
    const slug = typeof req.query.game === 'string' ? req.query.game : '';
    const mode = typeof req.query.mode === 'string' && req.query.mode ? req.query.mode : undefined;
    const game = slug ? await gameBySlug(slug) : null;
    const rules = await rankingRules();
    res.json({ game: game ? { name: game.name, slug: game.slug, modes: configOut(game.gameConfig).modes } : null, mode: mode ?? null, rules: { win: rules.win, draw: rules.draw, loss: rules.loss, note: rules.note }, items: await leaderboard({ ...(game ? { gameId: game.id } : {}), ...(mode ? { mode } : {}) }, 100) });
  }),
);

/* --------------------------------- Cards --------------------------------- */

const cardSchema = z.object({
  gameId: z.string().min(5).max(60),
  gameUsername: z.string().trim().min(1, 'Enter your in-game name.').max(40),
  playerId: z.string().trim().max(40).optional().or(z.literal('')),
  screenshotUrl: z.string().url().max(500).optional().or(z.literal('')),
  photoUrl: z.string().url().max(500).optional().or(z.literal('')),
  stats: z.record(z.string().max(20), z.string().trim().max(20)).optional(),
});

hubMember.get(
  '/cards/mine',
  route(async (req, res) => {
    const rows = await prisma.gamingProfile.findMany({ where: { userId: req.auth!.id }, orderBy: { updatedAt: 'desc' } });
    res.json({ items: await Promise.all(rows.map((r) => cardOut(r, { viewerId: req.auth!.id }))) });
  }),
);

/** Create or update the member's card for a game: one per game. */
hubMember.put(
  '/cards',
  writeLimiter,
  route(async (req, res) => {
    const input = cardSchema.parse(req.body);
    const game = await gameById(input.gameId);
    const config = configOut(game.gameConfig);
    if (config.playerIdRequired && !input.playerId) throw new ApiError(422, `Enter your ${config.playerIdLabel}.`, 'validation', { fields: { playerId: `Enter your ${config.playerIdLabel}.` } });
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { avatarUrl: true } });
    if (!ownImage(input.screenshotUrl, req.auth!.id, me.avatarUrl) || !ownImage(input.photoUrl, req.auth!.id, me.avatarUrl)) throw ApiError.badRequest('Upload the pictures here, then save the card.');
    const known = new Set(config.statFields.map((f) => f.key));
    const stats = Object.fromEntries(Object.entries(input.stats ?? {}).filter(([k, v]) => known.has(k) && v));
    const data = { gameUsername: input.gameUsername, playerId: input.playerId || null, screenshotUrl: input.screenshotUrl || null, photoUrl: input.photoUrl || null, stats: JSON.stringify(stats) };
    const existing = await prisma.gamingProfile.findUnique({ where: { userId_gameId: { userId: req.auth!.id, gameId: game.id } } });
    const row = await prisma.gamingProfile.upsert({ where: { userId_gameId: { userId: req.auth!.id, gameId: game.id } }, create: { userId: req.auth!.id, gameId: game.id, ...data }, update: data });
    if (!existing) await recordActivity({ userId: req.auth!.id, action: 'GAMING_CARD_CREATED', title: `Created a ${game.name} gaming card`, link: '/account/gaming?tab=cards', subjectType: 'GAMING_PROFILE', subjectId: row.id });
    res.status(existing ? 200 : 201).json({ card: await cardOut(row, { viewerId: req.auth!.id }) });
  }),
);

hubMember.delete(
  '/cards/:id',
  route(async (req, res) => {
    const row = await prisma.gamingProfile.findFirst({ where: { id: req.params.id, userId: req.auth!.id } });
    if (!row) throw ApiError.notFound();
    await prisma.gamingProfile.delete({ where: { id: row.id } });
    res.json({ ok: true });
  }),
);

/** A card, for members (from Match Finder, a guild page or a chat). */
hubMember.get(
  '/cards/:id',
  route(async (req, res) => {
    const row = await prisma.gamingProfile.findUnique({ where: { id: req.params.id }, include: { user: { select: { profileVisibility: true, dateOfBirth: true } } } });
    if (!row || (row.user.profileVisibility === 'HIDDEN' && row.userId !== req.auth!.id)) throw ApiError.notFound('That card is not available.');
    // Age safety: an under-16's card is only shown to other under-16s (same 404 as a missing card).
    if (row.userId !== req.auth!.id && ageGroup(row.user.dateOfBirth) === 'UNDER16') {
      const viewer = await prisma.user.findUnique({ where: { id: req.auth!.id }, select: { dateOfBirth: true } });
      if (ageGroup(viewer?.dateOfBirth) !== 'UNDER16') throw ApiError.notFound('That card is not available.');
    }
    if ((await blockedSet(req.auth!.id)).has(row.userId) || (await ownerHiddenFrom(req.auth, row.userId))) throw ApiError.notFound('That card is not available.');
    res.json({ card: await cardOut(row, { viewerId: req.auth!.id }) });
  }),
);

/* ------------------------------ Match Finder ------------------------------ */

hubMember.get(
  '/players',
  route(async (req, res) => {
    const str = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string).trim().slice(0, 60) : '');
    if (!str('game')) throw ApiError.badRequest('Choose a game.');
    const game = await gameBySlug(str('game'));
    // Age safety: a valid date of birth is needed; the query itself keeps to the viewer's category.
    const group = await discoveryGroupOf(req.auth!.id);
    const blocked = await blockedSet(req.auth!.id);
    const rows = await prisma.gamingProfile.findMany({
      where: {
        gameId: game.id,
        userId: { not: req.auth!.id, notIn: [...blocked, ...(await ownersHiddenFrom(req.auth))] },
        user: { AND: [discoverableWhere(group)], status: 'ACTIVE', profileVisibility: { not: 'HIDDEN' }, ...(str('country') ? { country: textContains(str('country')) } : {}), ...(str('city') ? { city: textContains(str('city')) } : {}) },
        ...(str('q') ? { OR: [{ gameUsername: textContains(str('q')) }, { playerId: textContains(str('q')) }, { user: { username: textContains(str('q').replace(/^@/, '')) } }] } : {}),
      },
      include: { user: { select: { dateOfBirth: true, profileFields: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 60,
    });
    // A city or country filter never matches members who made their location private (M-9).
    const placeFilter = !!(str('country') || str('city'));
    const visible = rows.filter((r) => ageGroup(r.user.dateOfBirth) === group && (!placeFilter || locationShown(r.user)));
    res.json({ game: { name: game.name, slug: game.slug, modes: configOut(game.gameConfig).modes }, items: await Promise.all(visible.map((r) => cardOut(r, { viewerId: req.auth!.id }))) });
  }),
);

/* ---------------------------- Guild registration ---------------------------- */

const evidenceSchema = z.object({ assetId: z.string().min(8).max(200), format: z.string().max(10), name: z.string().max(120).default('Screenshot'), kind: z.enum(['GUILD', 'PROFILE', 'OTHER']) });
const applicationSchema = z.object({
  gameId: z.string().min(5).max(60),
  guildName: z.string().trim().min(2, 'Enter the guild name.').max(60),
  gameGuildId: z.string().trim().min(3, 'Enter the guild ID shown in the game.').max(40),
  applicantPlayerId: z.string().trim().min(3, 'Enter your own player ID.').max(40),
  applicantUsername: z.string().trim().max(40).optional().or(z.literal('')),
  applicantRole: z.enum(['LEADER', 'ELDER']),
  countryId: z.string().max(60).optional().or(z.literal('')),
  /** Two-letter code, from the site's built-in country list (works even when the list could not be loaded). */
  countryCode: z.string().regex(/^[A-Za-z]{2}$/).optional().or(z.literal('')),
  city: z.string().trim().max(80).optional().or(z.literal('')),
  modes: z.array(z.string().max(20)).max(10).default([]),
  foundedOn: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/).optional().or(z.literal('')),
  logoUrl: z.string().url().max(500).optional().or(z.literal('')),
  evidence: z.array(evidenceSchema).min(2).max(8),
  note: z.string().trim().max(1500).optional().or(z.literal('')),
  /** Enhakkore usernames of members to invite as soon as the guild is approved. */
  inviteUsernames: z.array(z.string().trim().toLowerCase().max(40)).max(100).default([]),
});

hubMember.post(
  '/guild-applications',
  writeLimiter,
  route(async (req, res) => {
    const input = applicationSchema.parse(req.body);
    const game = await gameById(input.gameId);
    const config = configOut(game.gameConfig);
    if (!config.supportsGuilds) throw ApiError.badRequest(`${game.name} has no guilds. Start a Gaming Community instead.`);
    if (!input.evidence.some((e) => e.kind === 'GUILD') || !input.evidence.some((e) => e.kind === 'PROFILE')) throw ApiError.badRequest('Add a screenshot of the guild and a screenshot of your own profile.');
    if (input.evidence.some((e) => !assetBelongsTo(e.assetId, req.auth!.id, 'GAMING_EVIDENCE'))) throw ApiError.badRequest('Upload the screenshots again, then submit.');
    if (input.logoUrl && !input.logoUrl.includes(`enhakkore/gaming-cards/${req.auth!.id}/`)) throw ApiError.badRequest('Upload the logo here, then submit.');
    const key = guildKeyOf(game.id, input.gameGuildId);
    const registered = await prisma.gamingGroup.findUnique({ where: { guildKey: key }, select: { name: true, slug: true } });
    if (registered) throw new ApiError(409, `This guild is already on Enhakkore as “${registered.name}”. Ask its Leader to add you.`, 'guild_registered', { slug: registered.slug });
    if ((await prisma.guildApplication.count({ where: { applicantId: req.auth!.id, status: { in: ['PENDING', 'MORE_INFO'] } } })) >= 3) throw ApiError.conflict('You already have applications under review. Wait for an answer first.');
    const known = new Set(config.modes.map((m) => m.key));
    const countryId = input.countryId || (input.countryCode ? (await prisma.country.findFirst({ where: { code: input.countryCode.toUpperCase() }, select: { id: true } }))?.id : null) || null;
    let application;
    try {
      application = await prisma.guildApplication.create({
        data: {
          applicantId: req.auth!.id,
          gameId: game.id,
          guildName: input.guildName,
          gameGuildId: input.gameGuildId,
          activeKey: key,
          applicantPlayerId: input.applicantPlayerId,
          applicantUsername: input.applicantUsername || null,
          applicantRole: input.applicantRole,
          countryId,
          city: input.city || null,
          modes: JSON.stringify(input.modes.filter((m) => known.has(m))),
          foundedOn: input.foundedOn ? new Date(input.foundedOn.length === 7 ? `${input.foundedOn}-01` : input.foundedOn) : null,
          logoUrl: input.logoUrl || null,
          evidence: JSON.stringify(input.evidence),
          note: input.note || null,
          inviteUsernames: JSON.stringify([...new Set(input.inviteUsernames.map((u) => u.replace(/^@/, '')).filter((u) => u.length >= 2))].slice(0, 100)),
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ApiError(409, 'An application for this guild is already being reviewed.', 'guild_application_exists');
      throw error;
    }
    await notifyStaff('gaming.view', { type: 'GUILD_UPDATE', title: `Guild application: ${input.guildName}`, body: `${game.name} · Guild ID ${input.gameGuildId} · applied by the ${input.applicantRole === 'LEADER' ? 'Leader' : 'an Elder'}`, link: `/admin/gaming?tab=guild-applications&id=${application.id}` });
    await notify({ userId: req.auth!.id, type: 'GUILD_UPDATE', title: 'Guild application received', body: `${input.guildName} (${game.name}) is with the gaming team for review. It is not listed until it is approved.`, link: '/account/gaming?tab=guilds' });
    res.status(201).json({ id: application.id, status: application.status });
  }),
);

hubMember.get(
  '/guild-applications/mine',
  route(async (req, res) => {
    const rows = await prisma.guildApplication.findMany({ where: { applicantId: req.auth!.id }, include: { game: { select: { name: true, slug: true } } }, orderBy: { createdAt: 'desc' } });
    const groups = new Map((await prisma.gamingGroup.findMany({ where: { id: { in: rows.map((r) => r.groupId).filter((x): x is string => !!x) } }, select: { id: true, slug: true } })).map((g) => [g.id, g.slug]));
    res.json({ items: rows.map((r) => ({ id: r.id, guildName: r.guildName, gameGuildId: r.gameGuildId, game: r.game, status: r.status, reviewNote: r.reviewNote, createdAt: r.createdAt, updatedAt: r.updatedAt, guildSlug: r.groupId ? groups.get(r.groupId) ?? null : null })) });
  }),
);

/** Answer "more evidence needed": add screenshots or a note, and it goes back for review. */
hubMember.patch(
  '/guild-applications/:id',
  route(async (req, res) => {
    const input = z.object({ evidence: z.array(evidenceSchema).max(8).optional(), note: z.string().trim().max(1500).optional(), withdraw: z.boolean().optional() }).parse(req.body);
    const row = await prisma.guildApplication.findFirst({ where: { id: req.params.id, applicantId: req.auth!.id } });
    if (!row) throw ApiError.notFound();
    if (!['PENDING', 'MORE_INFO'].includes(row.status)) throw ApiError.badRequest('This application has been decided.');
    if (input.withdraw) {
      await prisma.guildApplication.update({ where: { id: row.id }, data: { status: 'WITHDRAWN', activeKey: null } });
      return res.json({ status: 'WITHDRAWN' });
    }
    if (input.evidence?.some((e) => !assetBelongsTo(e.assetId, req.auth!.id, 'GAMING_EVIDENCE'))) throw ApiError.badRequest('Upload the screenshots again, then submit.');
    const evidence = [...parseObjects<z.infer<typeof evidenceSchema>>(row.evidence), ...(input.evidence ?? [])].slice(0, 12);
    await prisma.guildApplication.update({ where: { id: row.id }, data: { evidence: JSON.stringify(evidence), note: input.note ? `${row.note ? `${row.note}\n\n` : ''}— ${new Date().toISOString().slice(0, 10)}: ${input.note}` : row.note, status: 'PENDING' } });
    await notifyStaff('gaming.view', { type: 'GUILD_UPDATE', title: `More evidence: ${row.guildName}`, body: 'The applicant answered your request.', link: `/admin/gaming?tab=guild-applications&id=${row.id}` });
    res.json({ status: 'PENDING' });
  }),
);

/* --------------------------------- Matches --------------------------------- */

const matchSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PLAYER'), gameId: z.string().min(5), opponentCardId: z.string().min(5), mode: z.string().max(20).optional().or(z.literal('')), proposedAt: z.string().datetime().optional().or(z.literal('')), message: z.string().trim().max(300).optional().or(z.literal('')) }),
  z.object({ kind: z.literal('GUILD'), homeGuild: z.string().min(2).max(120), awayGuild: z.string().min(2).max(120), mode: z.string().max(20).optional().or(z.literal('')), proposedAt: z.string().datetime().optional().or(z.literal('')), message: z.string().trim().max(300).optional().or(z.literal('')) }),
]);

type MatchRow = Awaited<ReturnType<typeof prisma.gameMatch.findUniqueOrThrow>>;

/** Which side the viewer acts for: HOME, AWAY, or null. Guild sides need the Leader or an Elder allowed to run competitions. */
async function sideOf(match: MatchRow, userId: string): Promise<'HOME' | 'AWAY' | null> {
  if (match.kind === 'PLAYER') return match.homeUserId === userId ? 'HOME' : match.awayUserId === userId ? 'AWAY' : null;
  for (const [side, id] of [['HOME', match.homeGuildId], ['AWAY', match.awayGuildId]] as const) {
    if (!id) continue;
    const group = await prisma.gamingGroup.findUnique({ where: { id } });
    if (group && (await authority(group, userId, 'COMPETITIONS'))) return side;
  }
  return null;
}

/** Everyone to tell about a match, per side. */
async function sidePeople(match: MatchRow, side: 'HOME' | 'AWAY') {
  if (match.kind === 'PLAYER') return [side === 'HOME' ? match.homeUserId! : match.awayUserId!];
  const id = side === 'HOME' ? match.homeGuildId! : match.awayGuildId!;
  const leads = await prisma.gamingGroupMember.findMany({ where: { groupId: id, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } } });
  return leads.filter((m) => m.role === 'OWNER' || parseList(m.permissions).includes('COMPETITIONS')).map((m) => m.userId);
}

const matchLink = (id: string) => `/experiences/gaming/matches/${id}`;

async function tell(match: MatchRow, side: 'HOME' | 'AWAY', title: string, body: string, link = matchLink(match.id)) {
  await notifyMany(await sidePeople(match, side), { type: 'MATCH_UPDATE', title, body, link });
}

/** Opens (or reuses) the one chat for this match, and adds the people who belong in it. */
async function openMatchChat(match: MatchRow) {
  const game = await prisma.category.findUnique({ where: { id: match.gameId }, select: { name: true } });
  const people = [...(await sidePeople(match, 'HOME')), ...(await sidePeople(match, 'AWAY')), ...(await prisma.gameMatchRoster.findMany({ where: { matchId: match.id } })).map((r) => r.userId)];
  let chatId: string | null = null;
  for (const userId of [...new Set(people)]) chatId = await addToSubjectChat({ subjectType: 'GAME_MATCH', subjectId: match.id }, `${game?.name ?? 'Match'} match`, userId, true);
  if (chatId && match.conversationId !== chatId) await prisma.gameMatch.update({ where: { id: match.id }, data: { conversationId: chatId } });
  return chatId;
}

async function matchCards(rows: MatchRow[]) {
  const guildIds = [...new Set(rows.flatMap((m) => [m.homeGuildId, m.awayGuildId]).filter((x): x is string => !!x))];
  const userIds = [...new Set(rows.flatMap((m) => [m.homeUserId, m.awayUserId]).filter((x): x is string => !!x))];
  const [guilds, users, games] = await Promise.all([
    prisma.gamingGroup.findMany({ where: { id: { in: guildIds } }, select: { id: true, name: true, slug: true, logoUrl: true } }),
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, username: true, avatarUrl: true } }),
    prisma.category.findMany({ where: { id: { in: [...new Set(rows.map((m) => m.gameId))] } }, include: { gameConfig: true } }),
  ]);
  const g = new Map(guilds.map((x) => [x.id, x]));
  const u = new Map(users.map((x) => [x.id, { id: x.id, name: playerName(x), avatarUrl: x.avatarUrl }]));
  const gm = new Map(games.map((x) => [x.id, x]));
  return rows.map((m) => {
    const game = gm.get(m.gameId);
    const modeLabel = configOut(game?.gameConfig ?? null).modes.find((x) => x.key === m.mode)?.label ?? m.mode;
    return {
      id: m.id,
      kind: m.kind,
      status: m.status,
      game: game ? { name: game.name, slug: game.slug } : null,
      mode: m.mode,
      modeLabel,
      scheduledAt: m.scheduledAt,
      home: m.kind === 'GUILD' ? g.get(m.homeGuildId!) ?? null : u.get(m.homeUserId!) ?? null,
      away: m.kind === 'GUILD' ? g.get(m.awayGuildId!) ?? null : u.get(m.awayUserId!) ?? null,
      published: m.published,
      streamUrl: m.published ? m.streamUrl : null,
      resultStatus: m.resultStatus,
      homeScore: ['CONFIRMED', 'VERIFIED'].includes(m.resultStatus) ? m.homeScore : null,
      awayScore: ['CONFIRMED', 'VERIFIED'].includes(m.resultStatus) ? m.awayScore : null,
    };
  });
}

hubMember.post(
  '/challenges',
  writeLimiter,
  route(async (req, res) => {
    const input = matchSchema.parse(req.body);
    const proposedAt = input.proposedAt ? new Date(input.proposedAt) : null;
    if (proposedAt && proposedAt.getTime() < Date.now() - 60_000) throw ApiError.badRequest('Choose a time in the future.');
    let data: Record<string, unknown>;
    let gameName = '';
    if (input.kind === 'PLAYER') {
      const game = await gameById(input.gameId);
      gameName = game.name;
      const [mine, theirs, me] = await Promise.all([
        prisma.gamingProfile.findUnique({ where: { userId_gameId: { userId: req.auth!.id, gameId: game.id } } }),
        prisma.gamingProfile.findFirst({ where: { id: input.opponentCardId, gameId: game.id }, include: { user: { select: { id: true, dateOfBirth: true, status: true, profileVisibility: true } } } }),
        prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { dateOfBirth: true } }),
      ]);
      if (!mine) throw new ApiError(409, `Create your ${game.name} gaming card first.`, 'card_needed');
      if (!theirs || theirs.userId === req.auth!.id || theirs.user.status !== 'ACTIVE' || theirs.user.profileVisibility === 'HIDDEN') throw ApiError.notFound('That player is not available.');
      if ((await blockedSet(req.auth!.id)).has(theirs.userId) || (await ownerHiddenFrom(req.auth, theirs.userId))) throw ApiError.notFound('That player is not available.');
      if (ageGroup(theirs.user.dateOfBirth) !== knownGroup(me.dateOfBirth)) throw ApiError.notFound('That player is not available.');
      const open = await prisma.gameMatch.findFirst({ where: { kind: 'PLAYER', gameId: game.id, status: { in: ['PENDING', 'ACCEPTED'] }, OR: [{ homeUserId: req.auth!.id, awayUserId: theirs.userId }, { homeUserId: theirs.userId, awayUserId: req.auth!.id }] } });
      if (open) throw new ApiError(409, 'You already have an open challenge with this player.', 'match_open', { id: open.id });
      const modes = configOut(game.gameConfig).modes;
      if (input.mode && !modes.some((m) => m.key === input.mode)) throw ApiError.badRequest('Choose a mode from the list.');
      data = { kind: 'PLAYER', gameId: game.id, homeUserId: req.auth!.id, awayUserId: theirs.userId };
    } else {
      const [home, away] = await Promise.all([
        prisma.gamingGroup.findFirst({ where: { slug: input.homeGuild, verification: 'VERIFIED', status: 'ACTIVE' } }),
        prisma.gamingGroup.findFirst({ where: { slug: input.awayGuild, verification: 'VERIFIED', status: 'ACTIVE' } }),
      ]);
      if (!home || !away) throw ApiError.notFound('Both guilds must be verified Enhakkore guilds.');
      if (home.id === away.id) throw ApiError.badRequest('Choose another guild to challenge.');
      if (home.gameId !== away.gameId || !home.gameId) throw ApiError.badRequest('Both guilds must play the same game.');
      if (!(await authority(home, req.auth!.id, 'COMPETITIONS'))) throw ApiError.forbidden('Only your Guild Leader, or an Elder allowed to run competitions, can send a challenge.');
      const game = await gameById(home.gameId);
      gameName = game.name;
      const modes = configOut(game.gameConfig).modes;
      if (input.mode && !modes.some((m) => m.key === input.mode)) throw ApiError.badRequest('Choose a mode from the list.');
      const open = await prisma.gameMatch.findFirst({ where: { kind: 'GUILD', status: 'PENDING', OR: [{ homeGuildId: home.id, awayGuildId: away.id }, { homeGuildId: away.id, awayGuildId: home.id }] } });
      if (open) throw new ApiError(409, 'There is already a challenge waiting between these guilds.', 'match_open', { id: open.id });
      data = { kind: 'GUILD', gameId: home.gameId, homeGuildId: home.id, awayGuildId: away.id };
    }
    const match = await prisma.gameMatch.create({ data: { ...(data as { kind: string; gameId: string }), mode: input.mode || null, message: input.message || null, createdById: req.auth!.id, proposedAt, proposedById: proposedAt ? req.auth!.id : null } });
    await tell(match, 'AWAY', input.kind === 'GUILD' ? `Guild challenge · ${gameName}` : `Match challenge · ${gameName}`, `${req.auth!.name} challenged ${input.kind === 'GUILD' ? 'your guild' : 'you'}${proposedAt ? ` for ${proposedAt.toUTCString().slice(0, 22)} UTC` : ''}. Accept or decline.`);
    res.status(201).json({ id: match.id, status: match.status });
  }),
);

hubMember.get(
  '/challenges/mine',
  route(async (req, res) => {
    const runs = (await prisma.gamingGroupMember.findMany({ where: { userId: req.auth!.id, status: 'ACTIVE', role: { in: ['OWNER', 'CAPTAIN'] } }, select: { groupId: true } })).map((r) => r.groupId);
    const rows = await prisma.gameMatch.findMany({
      where: { OR: [{ homeUserId: req.auth!.id }, { awayUserId: req.auth!.id }, { roster: { some: { userId: req.auth!.id } } }, ...(runs.length ? [{ homeGuildId: { in: runs } }, { awayGuildId: { in: runs } }] : [])] },
      orderBy: { updatedAt: 'desc' },
      take: 80,
    });
    const cards = await matchCards(rows);
    const sides = await Promise.all(rows.map((m) => sideOf(m, req.auth!.id)));
    res.json({ items: cards.map((c, i) => ({ ...c, mySide: sides[i], needsMe: (rows[i]!.status === 'PENDING' && sides[i] === 'AWAY') || (rows[i]!.resultStatus === 'REPORTED' && sides[i] && rows[i]!.reportedSide !== sides[i]) || (!!rows[i]!.proposedAt && rows[i]!.proposedById !== req.auth!.id && !!sides[i]), resultStatusRaw: rows[i]!.resultStatus })) });
  }),
);

/** A match: the public card for a published guild match; full details for the people in it and the gaming team. */
hubPublic.get(
  '/gaming/challenges/:id',
  route(async (req, res) => {
    const match = await prisma.gameMatch.findUnique({ where: { id: req.params.id } });
    if (!match) throw ApiError.notFound('That match is not available.');
    const side = req.auth ? await sideOf(match, req.auth.id) : null;
    const onRoster = req.auth ? !!(await prisma.gameMatchRoster.findUnique({ where: { matchId_userId: { matchId: match.id, userId: req.auth.id } } })) : false;
    const insider = !!side || onRoster;
    if (!insider && !(match.kind === 'GUILD' && match.published)) throw ApiError.notFound('That match is not available.');
    const [card] = await matchCards([match]);
    const roster = insider && match.kind === 'GUILD' ? await prisma.gameMatchRoster.findMany({ where: { matchId: match.id } }) : [];
    const rosterUsers = new Map((await prisma.user.findMany({ where: { id: { in: roster.map((r) => r.userId) } }, select: { id: true, name: true, username: true } })).map((u) => [u.id, playerName(u)]));
    const game = await prisma.category.findUnique({ where: { id: match.gameId }, include: { gameConfig: true } });
    res.json({
      match: card,
      // Private details only for the people in the match: rosters, the result as reported, the chat.
      details: insider
        ? {
            mySide: side,
            onRoster,
            message: match.message,
            proposedAt: match.proposedAt,
            proposedByMe: match.proposedById === req.auth!.id,
            homePublishOk: match.homePublishOk,
            awayPublishOk: match.awayPublishOk,
            streamUrl: match.streamUrl,
            reportedSide: match.reportedSide,
            reportedHomeScore: match.homeScore,
            reportedAwayScore: match.awayScore,
            disputeNote: match.disputeNote,
            evidenceCount: parseObjects(match.evidence).length,
            conversationId: match.status === 'ACCEPTED' || match.status === 'COMPLETED' ? match.conversationId : null,
            roster: roster.map((r) => ({ side: r.side, userId: r.userId, name: rosterUsers.get(r.userId) ?? 'Player' })),
            modes: configOut(game?.gameConfig ?? null).modes,
          }
        : null,
    });
  }),
);

async function loadMatch(id: string, userId: string) {
  const match = await prisma.gameMatch.findUnique({ where: { id } });
  if (!match) throw ApiError.notFound();
  const side = await sideOf(match, userId);
  if (!side) throw ApiError.forbidden(match.kind === 'GUILD' ? 'Only the Guild Leader, or an Elder allowed to run competitions, can do that.' : 'This is not your match.');
  return { match, side, other: (side === 'HOME' ? 'AWAY' : 'HOME') as 'HOME' | 'AWAY' };
}

hubMember.post(
  '/challenges/:id/respond',
  route(async (req, res) => {
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    const { match, side } = await loadMatch(req.params.id, req.auth!.id);
    if (side !== 'AWAY') throw ApiError.forbidden('The other side answers this challenge.');
    if (match.status !== 'PENDING') throw ApiError.conflict('This challenge has already been answered.');
    // Age safety: a Match Finder match opens a private 1:1 chat, so accepting re-checks the private-interaction
    // rule now (a birthday or an approved correction since the challenge was sent). Declining is always allowed.
    // The refusal is the neutral "not available", never the other player's age.
    if (accept && match.kind === 'PLAYER' && !(match.homeUserId && match.awayUserId && (await mayPrivatelyInteract(match.homeUserId, match.awayUserId)))) {
      throw ApiError.notFound('That player is not available.');
    }
    const changed = await prisma.gameMatch.updateMany({ where: { id: match.id, status: 'PENDING' }, data: accept ? { status: 'ACCEPTED', ...(match.proposedAt ? { scheduledAt: match.proposedAt, proposedAt: null, proposedById: null } : {}) } : { status: 'DECLINED' } });
    if (changed.count === 0) throw ApiError.conflict('This challenge has already been answered.');
    const fresh = await prisma.gameMatch.findUniqueOrThrow({ where: { id: match.id } });
    let chatId: string | null = null;
    if (accept) chatId = await openMatchChat(fresh);
    await tell(fresh, 'HOME', accept ? 'Challenge accepted' : 'Challenge declined', accept ? 'The match chat is open — agree the time and the details there.' : 'The other side declined this time.', accept && chatId ? `/account/chats/${chatId}` : matchLink(match.id));
    res.json({ status: fresh.status, chatId });
  }),
);

hubMember.post(
  '/challenges/:id/cancel',
  route(async (req, res) => {
    const { match, other } = await loadMatch(req.params.id, req.auth!.id);
    if (!['PENDING', 'ACCEPTED'].includes(match.status) || ['CONFIRMED', 'VERIFIED'].includes(match.resultStatus)) throw ApiError.conflict('This match can no longer be cancelled.');
    await prisma.gameMatch.update({ where: { id: match.id }, data: { status: 'CANCELLED', published: false } });
    // The match chat closes with it: everyone in its live channel is re-checked now (staff keep moderation access).
    if (match.conversationId) {
      const live = (await prisma.conversationMember.findMany({ where: { conversationId: match.conversationId }, select: { userId: true } })).map((m) => m.userId);
      await recheckSubjectChatLive('GAME_MATCH', match.id, live);
    }
    await tell(match, other, 'Match cancelled', `${req.auth!.name} cancelled the match.`);
    res.json({ status: 'CANCELLED' });
  }),
);

/** Propose a time, or agree to the time the other side proposed. */
hubMember.post(
  '/challenges/:id/schedule',
  route(async (req, res) => {
    const input = z.object({ proposedAt: z.string().datetime().optional(), agree: z.boolean().optional() }).parse(req.body);
    const { match, other } = await loadMatch(req.params.id, req.auth!.id);
    if (match.status !== 'ACCEPTED') throw ApiError.conflict('Times are agreed once the challenge is accepted.');
    if (input.agree) {
      if (!match.proposedAt || match.proposedById === req.auth!.id) throw ApiError.badRequest('There is no new time from the other side to agree to.');
      await prisma.gameMatch.update({ where: { id: match.id }, data: { scheduledAt: match.proposedAt, proposedAt: null, proposedById: null } });
      await tell(match, other, 'Match time agreed', `Both sides agreed: ${match.proposedAt.toUTCString().slice(0, 22)} UTC.`);
      return res.json({ scheduledAt: match.proposedAt });
    }
    if (!input.proposedAt) throw ApiError.badRequest('Choose a time.');
    const at = new Date(input.proposedAt);
    if (at.getTime() < Date.now() - 60_000) throw ApiError.badRequest('Choose a time in the future.');
    await prisma.gameMatch.update({ where: { id: match.id }, data: { proposedAt: at, proposedById: req.auth!.id } });
    await tell(match, other, 'New match time proposed', `${req.auth!.name} proposed ${at.toUTCString().slice(0, 22)} UTC. Agree or propose another.`);
    res.json({ proposedAt: at });
  }),
);

/** Guild matches: each side picks its players, privately. */
hubMember.post(
  '/challenges/:id/roster',
  route(async (req, res) => {
    const { userIds } = z.object({ userIds: z.array(z.string().min(5)).max(20) }).parse(req.body);
    const { match, side } = await loadMatch(req.params.id, req.auth!.id);
    if (match.kind !== 'GUILD') throw ApiError.badRequest('Only guild matches have rosters.');
    if (match.status !== 'ACCEPTED') throw ApiError.conflict('Pick players once the challenge is accepted.');
    const guildId = side === 'HOME' ? match.homeGuildId! : match.awayGuildId!;
    const members = new Set((await prisma.gamingGroupMember.findMany({ where: { groupId: guildId, status: 'ACTIVE', userId: { in: userIds } }, select: { userId: true } })).map((m) => m.userId));
    if (userIds.some((id) => !members.has(id))) throw ApiError.badRequest('Only active members of your guild can play for it.');
    const before = await prisma.gameMatchRoster.findMany({ where: { matchId: match.id, side } });
    await prisma.$transaction([prisma.gameMatchRoster.deleteMany({ where: { matchId: match.id, side } }), ...userIds.map((userId) => prisma.gameMatchRoster.create({ data: { matchId: match.id, side, userId } }))]);
    const chatId = await openMatchChat(match);
    // Players dropped from the roster leave the match chat (unless they run the guild's competitions).
    const keep = new Set([...(await sidePeople(match, 'HOME')), ...(await sidePeople(match, 'AWAY')), ...userIds]);
    for (const r of before) {
      if (!chatId || keep.has(r.userId)) continue;
      await prisma.conversationMember.deleteMany({ where: { conversationId: chatId, userId: r.userId } });
      await removeFromConversation(chatId, r.userId).catch(() => undefined);
    }
    await notifyMany(userIds.filter((id) => !before.some((b) => b.userId === id)), { type: 'MATCH_UPDATE', title: 'You are playing in a guild match', body: 'Your guild picked you. The match chat is open.', link: chatId ? `/account/chats/${chatId}` : matchLink(match.id) });
    res.json({ ok: true, count: userIds.length });
  }),
);

/** Guild matches: the public match card appears only when both guilds agree. */
hubMember.post(
  '/challenges/:id/publish',
  route(async (req, res) => {
    const input = z.object({ ok: z.boolean(), streamUrl: z.string().url().max(300).optional().or(z.literal('')) }).parse(req.body);
    const { match, side } = await loadMatch(req.params.id, req.auth!.id);
    if (match.kind !== 'GUILD') throw ApiError.badRequest('Only guild matches have a public card.');
    if (input.streamUrl && !/^https:\/\//.test(input.streamUrl)) throw ApiError.badRequest('Use an https:// streaming link.');
    const data = side === 'HOME' ? { homePublishOk: input.ok } : { awayPublishOk: input.ok };
    const updated = await prisma.gameMatch.update({ where: { id: match.id }, data: { ...data, ...(input.streamUrl !== undefined ? { streamUrl: input.streamUrl || null } : {}) } });
    const published = updated.homePublishOk && updated.awayPublishOk && !!updated.scheduledAt && updated.status === 'ACCEPTED';
    if (published !== updated.published) await prisma.gameMatch.update({ where: { id: match.id }, data: { published } });
    res.json({ published, homePublishOk: updated.homePublishOk, awayPublishOk: updated.awayPublishOk });
  }),
);

/**
 * Results. One side reports the score; the other confirms it (it counts) or
 * disputes it (the gaming team decides). A time running out never decides a
 * winner, and a counted result cannot be reported again.
 */
hubMember.post(
  '/challenges/:id/result',
  route(async (req, res) => {
    const input = z.object({ homeScore: z.number().int().min(0).max(999), awayScore: z.number().int().min(0).max(999), evidence: z.array(z.object({ assetId: z.string().min(8).max(200), format: z.string().max(10), name: z.string().max(120).default('Evidence') })).max(4).default([]) }).parse(req.body);
    const { match, side, other } = await loadMatch(req.params.id, req.auth!.id);
    if (match.status !== 'ACCEPTED') throw ApiError.conflict(match.status === 'COMPLETED' ? 'This result is already settled.' : 'Report a result once the challenge is accepted.');
    if (['CONFIRMED', 'VERIFIED', 'VOID'].includes(match.resultStatus)) throw ApiError.conflict('This result is already settled.');
    if (input.evidence.some((e) => !assetBelongsTo(e.assetId, req.auth!.id, 'GAMING_EVIDENCE'))) throw ApiError.badRequest('Upload the evidence again, then submit.');
    const evidence = JSON.stringify([...parseObjects(match.evidence), ...input.evidence.map((e) => ({ ...e, side, by: req.auth!.id }))].slice(0, 12));
    if (match.resultStatus === 'REPORTED' && match.reportedSide === other) {
      // The other side reported first: the same score confirms it, a different one is a dispute.
      const same = match.homeScore === input.homeScore && match.awayScore === input.awayScore;
      const updated = await prisma.gameMatch.updateMany({
        where: { id: match.id, resultStatus: 'REPORTED' },
        data: same ? { resultStatus: 'CONFIRMED', status: 'COMPLETED', confirmedById: req.auth!.id, resultAt: new Date(), evidence } : { resultStatus: 'DISPUTED', disputeNote: `${side} reported ${input.homeScore}–${input.awayScore}; ${other} reported ${match.homeScore}–${match.awayScore}.`, evidence },
      });
      if (updated.count === 0) throw ApiError.conflict('The result changed a moment ago. Reload and check it.');
      await tell(match, other, same ? 'Result confirmed' : 'Result disputed', same ? `${match.homeScore}–${match.awayScore} is confirmed and counts.` : 'The two sides reported different scores. The gaming team will review the evidence.');
      if (!same) await notifyStaff('gaming.view', { type: 'MATCH_UPDATE', title: 'Disputed match result', body: 'Two sides reported different scores.', link: `/admin/gaming?tab=matches&id=${match.id}` });
      return res.json({ resultStatus: same ? 'CONFIRMED' : 'DISPUTED' });
    }
    if (match.resultStatus === 'DISPUTED') throw ApiError.conflict('The result is disputed: the gaming team will decide.');
    await prisma.gameMatch.update({ where: { id: match.id }, data: { homeScore: input.homeScore, awayScore: input.awayScore, resultStatus: 'REPORTED', reportedSide: side, reportedById: req.auth!.id, evidence } });
    await tell(match, other, 'Result reported', `${req.auth!.name} reported ${input.homeScore}–${input.awayScore}. Confirm it, or dispute it if it is wrong.`);
    res.json({ resultStatus: 'REPORTED' });
  }),
);

hubMember.post(
  '/challenges/:id/confirm',
  route(async (req, res) => {
    const input = z.object({ agree: z.boolean(), note: z.string().trim().max(500).optional() }).parse(req.body);
    const { match, side, other } = await loadMatch(req.params.id, req.auth!.id);
    if (match.resultStatus !== 'REPORTED' || match.reportedSide === side) throw ApiError.conflict('There is no result from the other side to answer.');
    const updated = await prisma.gameMatch.updateMany({
      where: { id: match.id, resultStatus: 'REPORTED' },
      data: input.agree ? { resultStatus: 'CONFIRMED', status: 'COMPLETED', confirmedById: req.auth!.id, resultAt: new Date() } : { resultStatus: 'DISPUTED', disputeNote: input.note || 'The other side disagreed with the reported score.' },
    });
    if (updated.count === 0) throw ApiError.conflict('The result changed a moment ago. Reload and check it.');
    await tell(match, other, input.agree ? 'Result confirmed' : 'Result disputed', input.agree ? `${match.homeScore}–${match.awayScore} is confirmed and counts.` : 'The other side disputed the score. The gaming team will review the evidence.');
    if (!input.agree) await notifyStaff('gaming.view', { type: 'MATCH_UPDATE', title: 'Disputed match result', body: input.note?.slice(0, 200) ?? 'A reported score was disputed.', link: `/admin/gaming?tab=matches&id=${match.id}` });
    res.json({ resultStatus: input.agree ? 'CONFIRMED' : 'DISPUTED' });
  }),
);

/** Evidence files: the two sides and the gaming team only. */
hubMember.get(
  '/challenges/:id/evidence/:index',
  route(async (req, res) => {
    const { match } = await loadMatch(req.params.id, req.auth!.id);
    const item = parseObjects<{ assetId: string; format: string }>(match.evidence)[Number(req.params.index)];
    if (!item) throw ApiError.notFound();
    res.json({ url: await fileStorage().privateUrl(item.assetId, item.format || 'jpg', baseUrlOf(req)) });
  }),
);

/* ------------------------- The member's gaming overview ------------------------- */

hubMember.get(
  '/me',
  route(async (req, res) => {
    const userId = req.auth!.id;
    const [cards, memberships, applications, communities, entries, sessions] = await Promise.all([
      prisma.gamingProfile.findMany({ where: { userId }, include: { game: { select: { name: true, slug: true } } } }),
      prisma.gamingGroupMember.findMany({ where: { userId, status: { in: ['ACTIVE', 'PENDING', 'INVITED', 'LEFT', 'REMOVED', 'TRANSFERRED'] } }, include: { group: { select: { name: true, slug: true, kind: true, verification: true, logoUrl: true, gameRef: { select: { name: true, slug: true } }, game: true } } }, orderBy: { joinedAt: 'desc' } }),
      prisma.guildApplication.count({ where: { applicantId: userId, status: { in: ['PENDING', 'MORE_INFO'] } } }),
      prisma.communityMember.findMany({ where: { userId, status: { in: ['ACTIVE', 'PENDING'] }, community: { category: { kind: 'GAME' } } }, include: { community: { select: { name: true, slug: true, category: { select: { name: true } } } } } }),
      prisma.tournamentEntry.count({ where: { OR: [{ captainId: userId }, { members: { some: { userId } } }] } }),
      prisma.gamingSessionPlayer.count({ where: { userId } }),
    ]);
    res.json({
      cards: cards.map((c) => ({ id: c.id, game: c.game, gameUsername: c.gameUsername })),
      groups: memberships.map((m) => ({ slug: m.group.slug, name: m.group.name, kind: m.group.kind, verified: m.group.verification === 'VERIFIED', logoUrl: m.group.logoUrl, game: m.group.gameRef?.name ?? m.group.game, status: m.status, role: m.role, roleLabel: ROLE_LABEL(m.group, m.role), leftAt: m.leftAt })),
      openApplications: applications,
      communities: communities.map((c) => ({ slug: c.community.slug, name: c.community.name, game: c.community.category?.name ?? null, status: c.status })),
      counts: { tournaments: entries, sessions },
    });
  }),
);

/** About an hour before an agreed match time, both sides (and guild rosters) get a reminder, once. */
export async function sendMatchReminders() {
  const now = Date.now();
  const rows = await prisma.gameMatch.findMany({ where: { status: 'ACCEPTED', scheduledAt: { gte: new Date(now), lte: new Date(now + 70 * 60_000) } }, take: 100 });
  for (const match of rows) {
    const people = new Set([...(await sidePeople(match, 'HOME')), ...(await sidePeople(match, 'AWAY')), ...(await prisma.gameMatchRoster.findMany({ where: { matchId: match.id } })).map((r) => r.userId)]);
    for (const userId of people) {
      await notify({ userId, type: 'MATCH_UPDATE', title: 'Your match starts soon', body: `Starts at ${match.scheduledAt!.toUTCString().slice(17, 22)} UTC. Check the match chat for the details.`, link: match.conversationId ? `/account/chats/${match.conversationId}` : matchLink(match.id), dedupeKey: `match-reminder:${match.id}:${match.scheduledAt!.getTime()}` });
    }
  }
}

export type { AuthUser };

/* ------------------------- Guild competitions & Nearby ------------------------ */

/** Published guild-vs-guild matches: upcoming, live and completed. Rosters are never public. */
hubPublic.get(
  '/gaming/competitions',
  route(async (req, res) => {
    const state = typeof req.query.status === 'string' ? req.query.status : 'upcoming';
    const game = typeof req.query.game === 'string' && req.query.game ? await prisma.category.findFirst({ where: { kind: 'GAME', slug: req.query.game } }) : null;
    const now = new Date();
    const where = {
      kind: 'GUILD', published: true, ...(game ? { gameId: game.id } : {}),
      ...(state === 'completed' ? { status: 'COMPLETED' } : state === 'live' ? { status: 'ACCEPTED', scheduledAt: { lte: now, gte: new Date(now.getTime() - 3 * 3600_000) } } : { status: 'ACCEPTED', scheduledAt: { gte: now } }),
    };
    const rows = await prisma.gameMatch.findMany({ where, orderBy: { scheduledAt: state === 'completed' ? 'desc' : 'asc' }, take: 60 });
    res.json({ items: await matchCards(rows) });
  }),
);

/**
 * Nearby Finder. Opt-in only: players appear only if they switched on
 * "nearby gaming", are in the viewer's age category and shared an approximate position in the last
 * two hours; others see a distance band and their city, never a position.
 * Guilds, sessions and events are matched by the viewer's own city.
 */
hubMember.get(
  '/nearby',
  route(async (req, res) => {
    const tab = typeof req.query.tab === 'string' ? req.query.tab : 'players';
    const gameSlug = typeof req.query.game === 'string' ? req.query.game : '';
    const me = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.id }, select: { id: true, city: true, country: true, dateOfBirth: true, ageCategoryChangedAt: true, nearbyGaming: true, profileVisibility: true, approxLat: true, approxLng: true, approxLocatedAt: true } });
    const game = gameSlug ? await prisma.category.findFirst({ where: { kind: 'GAME', slug: gameSlug } }) : null;
    if (tab === 'players') {
      if (ageGroup(me.dateOfBirth) === 'UNKNOWN') return res.json({ items: [], needs: 'birthday' });
      if (inAgeCategoryCooldown(me.ageCategoryChangedAt)) return res.json({ items: [], needs: 'age_cooldown' });
      if (!me.nearbyGaming) return res.json({ items: [], needs: 'opt_in' });
      // Mutual: a member whose profile is hidden is never listed, so they do not see others either.
      if (me.profileVisibility === 'HIDDEN') return res.json({ items: [], needs: 'visible' });
      const fresh = me.approxLocatedAt && Date.now() - me.approxLocatedAt.getTime() < 2 * 3600_000 && me.approxLat !== null && me.approxLng !== null;
      if (!fresh) return res.json({ items: [], needs: 'location' });
      // Age safety: under-16s get the same rule as Nearby — within 2 km only, never a finer distance or order.
      const myGroup = ageGroup(me.dateOfBirth);
      const under16 = myGroup === 'UNDER16';
      // 16+ choose from fixed distances; positions are grid cells, distances fuzzed per pair (services/locationPrivacy.ts).
      const KM_CHOICES = [2, 5, 10, 20, 50];
      const asked = Number(req.query.km) || 10;
      const radius = under16 ? 2 : KM_CHOICES.find((k) => k >= asked) ?? 50;
      const box = (radius + 1) / 111 + 0.02;
      const blocked = await blockedSet(me.id);
      const rows = await prisma.user.findMany({
        where: { ...dobWhere(myGroup), id: { not: me.id, notIn: await ownersHiddenFrom(req.auth) }, status: 'ACTIVE', nearbyGaming: true, profileVisibility: { not: 'HIDDEN' }, approxLocatedAt: { gt: new Date(Date.now() - 2 * 3600_000) }, approxLat: { gte: me.approxLat! - box, lte: me.approxLat! + box }, approxLng: { gte: me.approxLng! - box * 1.5, lte: me.approxLng! + box * 1.5 }, ...(game ? { gamingProfiles: { some: { gameId: game.id } } } : {}) },
        select: { id: true, name: true, username: true, avatarUrl: true, city: true, profileFields: true, dateOfBirth: true, approxLat: true, approxLng: true, gamingProfiles: { select: { gameUsername: true, game: { select: { name: true, slug: true } } }, take: 4 } },
        take: 300,
      });
      const items = rows
        // Age safety: same category only (also enforced in the query).
        .filter((u) => !blocked.has(u.id) && ageGroup(u.dateOfBirth) === myGroup)
        .map((u) => ({ u, ...approxBand({ id: me.id, lat: me.approxLat!, lng: me.approxLng!, group: myGroup }, { id: u.id, lat: u.approxLat!, lng: u.approxLng!, group: myGroup }, 'gaming') }))
        .filter((x) => x.band !== null && x.km <= radius)
        // Listed by band, then username: the order never reveals a finer distance.
        .sort((a, b) => (under16 ? 0 : BAND_ORDER.indexOf(a.band!) - BAND_ORDER.indexOf(b.band!)) || (a.u.username ?? '').localeCompare(b.u.username ?? ''))
        .slice(0, 60)
        .map(({ u, band }) => ({ id: u.id, name: u.name.split(' ')[0], username: u.username, avatarUrl: u.avatarUrl, city: locationShown(u) ? u.city : null, distance: under16 ? 'Within 2 km' : band, games: u.gamingProfiles.map((p) => ({ name: p.game.name, slug: p.game.slug, gameUsername: p.gameUsername })) }));
      return res.json({ items });
    }
    if (!me.city && !me.country) return res.json({ items: [], needs: 'city' });
    const place = me.city ? textContains(me.city) : undefined;
    if (tab === 'guilds') {
      const rows = await prisma.gamingGroup.findMany({ where: { verification: 'VERIFIED', status: 'ACTIVE', ...(game ? { gameId: game.id } : {}), ...(place ? { city: place } : {}) }, include: { gameRef: { select: { name: true, slug: true } }, _count: { select: { members: { where: { status: 'ACTIVE' } } } } }, take: 60 });
      return res.json({ items: rows.map((g) => guildCard(g)) });
    }
    if (tab === 'sessions') {
      const rows = await prisma.gamingSession.findMany({ where: { status: { in: ['OPEN', 'FULL'] }, startsAt: { gte: new Date() }, mode: 'PHYSICAL', ...(game ? { game: textContains(game.name) } : {}), ...(place ? { location: place } : {}) }, orderBy: { startsAt: 'asc' }, take: 60 });
      return res.json({ items: rows.map((s) => ({ slug: s.slug, title: s.title, game: s.game, startsAt: s.startsAt, location: s.location, capacity: s.capacity, status: s.status, href: `/experiences/gaming/sessions/${s.slug}` })) });
    }
    const rows = await prisma.event.findMany({ where: { visibility: 'PUBLIC', status: 'PUBLISHED', startsAt: { gte: new Date() }, ...(me.city ? { city: { name: place } } : {}), OR: [{ category: { kind: 'GAME' } }, { title: textContains('gaming') }, { title: textContains('esports') }, { title: textContains('tournament') }] }, orderBy: { startsAt: 'asc' }, take: 40, select: { slug: true, title: true, startsAt: true, venue: true } });
    return res.json({ items: rows.map((e) => ({ slug: e.slug, title: e.title, startsAt: e.startsAt, location: e.venue, href: `/events/${e.slug}` })) });
  }),
);
