import type { GamingGameTile, GamingGuildCard, GamingMatchCard, GamingUnlock } from '@enhakkore/api-client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { api, client } from '@/core/api';
import { paths, qs } from './logic';

/**
 * Gaming Hub data: the same endpoints as the website's Gaming Hub pages.
 * Every list and page is cached (and kept on the phone by the app's query
 * cache), so it shows at once and refreshes in the background. Communities
 * come first; tournaments and leaderboards stay locked until the gaming
 * communities reach the threshold the server reports, exactly as on the website.
 */

const STALE = 5 * 60_000;
const SHORT = 30_000;

export function useGamingHub() {
  return useQuery({ queryKey: ['gaming', 'hub'], queryFn: () => api.gaming.hub(), staleTime: STALE });
}

export function useGame(slug: string) {
  return useQuery({ queryKey: ['gaming', 'game', slug], queryFn: () => api.gaming.game(slug), staleTime: STALE });
}

export type CommunityFilters = { game?: string; genre?: string; q?: string };

export function useGamingCommunities(filters: CommunityFilters) {
  return useQuery({ queryKey: ['gaming', 'communities', filters], queryFn: () => api.gaming.communities(filters), staleTime: STALE });
}

/** Locked only when the server says so; no answer means nothing is hidden by mistake. */
export const isLocked = (unlock?: GamingUnlock | null) => !!unlock && !unlock.unlocked;

/** Featured games first, then the most players, as the website's "Popular games". */
export function popularGames<T extends Pick<GamingGameTile, 'featured' | 'players'>>(games: T[]): T[] {
  return [...games].sort((a, b) => Number(!!b.featured) - Number(!!a.featured) || (b.players ?? 0) - (a.players ?? 0));
}

export function genresOf(games: Pick<GamingGameTile, 'group'>[]): string[] {
  return [...new Set(games.map((g) => g.group).filter((g): g is string => !!g))];
}

/** "Home 2 – 1 Away" once there is a confirmed score, else "Home vs Away". */
export function matchTitle(m: Pick<GamingMatchCard, 'home' | 'away' | 'homeScore' | 'awayScore'>, tbc: string): string {
  const home = m.home?.name ?? tbc;
  const away = m.away?.name ?? tbc;
  return m.homeScore != null && m.awayScore != null ? `${home} ${m.homeScore} – ${m.awayScore} ${away}` : `${home} vs ${away}`;
}

export function shortWhen(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(+d)) return null;
  return d.toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function longWhen(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(+d)) return null;
  return d.toLocaleString(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/* ---------------------------------- Types ---------------------------------- */

export interface Mode {
  key: string;
  label: string;
}
/** A game as the hub's forms need it (/public/gaming/game-settings). */
export interface HubGame {
  id: string;
  name: string;
  slug: string;
  supportsGuilds: boolean;
  modes: Mode[];
  playerIdLabel: string;
  playerIdRequired: boolean;
  guildIdLabel: string;
  statFields: { key: string; label: string }[];
  coverImage: string | null;
}

export interface GuildFilters {
  q?: string;
  game?: string;
  mode?: string;
  age?: string;
  country?: string;
  city?: string;
  recruiting?: 'true';
  sort?: string;
}
export interface GuildDirectory {
  total: number;
  page: number;
  pages: number;
  items: GamingGuildCard[];
}

export interface GroupDetail {
  group: {
    id: string;
    slug: string;
    name: string;
    kind: string;
    game: string | null;
    gameSlug: string | null;
    description: string | null;
    privacy: string;
    joinMode: string;
    guild: { name: string; slug: string } | null;
    squads: { name: string; slug: string }[];
    verified: boolean;
    logoUrl: string | null;
    gameGuildId: string | null;
    guildIdLabel: string;
    modes: Mode[];
    gameModes: Mode[];
    country: string | null;
    city: string | null;
    foundedOn: string | null;
    recruiting: boolean;
    record: { played: number; wins: number; draws: number; losses: number };
    memberCount: number;
  };
  members: { userId: string; name: string; avatarUrl: string | null; role: string; roleLabel: string; permissions?: string[] }[];
  requests: { userId: string; name: string }[];
  invited?: { userId: string; name: string; avatarUrl: string | null }[];
  inviteCode?: string | null;
  history: { action: string; member: string; by: string | null; at: string }[];
  viewer: null | { status: string | null; role: string | null; roleLabel: string | null; canManage: boolean; isLeader: boolean; canRequests: boolean; canMembers: boolean; canCompete: boolean; canInvite: boolean; conversationId: string | null };
}

export interface GroupCard {
  slug: string;
  name: string;
  kind: string;
  game: string | null;
  description: string | null;
  privacy: string;
  joinMode?: string;
  members: number;
  squads: number;
  guild: { name: string; slug: string } | null;
}

export interface FoundPlayer {
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  card: string | null;
  status: string | null;
}

export interface MatchDetail {
  match: GamingMatchCard;
  details: null | {
    mySide: 'HOME' | 'AWAY' | null;
    onRoster: boolean;
    message: string | null;
    proposedAt: string | null;
    proposedByMe: boolean;
    homePublishOk: boolean;
    awayPublishOk: boolean;
    streamUrl: string | null;
    reportedSide: string | null;
    reportedHomeScore: number | null;
    reportedAwayScore: number | null;
    disputeNote: string | null;
    evidenceCount: number;
    conversationId: string | null;
    roster: { side: string; userId: string; name: string }[];
    modes: Mode[];
  };
}
export interface MyMatch extends GamingMatchCard {
  mySide: 'HOME' | 'AWAY' | null;
  needsMe: boolean;
}

export interface GamingCard {
  id: string;
  game: { id: string; name: string; slug: string; coverImage: string | null; supportsGuilds: boolean };
  owner: { id: string; name: string; username: string | null; city: string | null; country: string | null } | null;
  isMine: boolean;
  gameUsername: string;
  playerId: string | null;
  playerIdLabel: string;
  photoUrl: string | null;
  usesAccountPhoto: boolean;
  screenshotUrl: string | null;
  stats: { key: string; label: string; value: string }[];
  guild: { name: string; slug: string; logoUrl: string | null; role: string; roleLabel: string } | null;
  record: { played: number; wins: number; draws: number; losses: number };
}

export interface SessionCard {
  id?: string;
  slug: string;
  title: string;
  game: string;
  platform: string;
  mode: string;
  sessionType: string;
  startsAt: string;
  capacity: number;
  joined: number;
  spotsLeft: number;
  location: string | null;
  onlinePlatform: string | null;
  description: string | null;
  status: string;
  organiser: string | null;
  mine: boolean;
  joinedByMe: boolean;
}

export interface TournamentCard {
  slug: string;
  title: string;
  category: string;
  organiserName: string;
  verifiedOrganiser: boolean;
  game: { name: string; slug: string } | null;
  platform: string | null;
  bracketFormat: string;
  kind: string;
  startsAt: string | null;
  status: string;
  slots: number | null;
  entries: number;
  coverImage: string | null;
  prizeStated: boolean;
  registrationOpen: boolean;
  isDemo: boolean;
  memberCreated: boolean;
}

export interface TournamentViewer {
  reference: string | null;
  status?: string;
  isCaptain?: boolean;
  teamName?: string | null;
  inviteCode?: string | null;
  members?: { playerName: string }[];
}
export interface TournamentDetail {
  tournament: {
    id: string;
    slug: string;
    title: string;
    kind: string;
    format: string;
    teamSize: number;
    startsAt: string | null;
    timezone: string;
    server: string | null;
    venue: string | null;
    coverImage: string | null;
    slots: number | null;
    slotsLeft: number | null;
    registrationOpen: boolean;
    status: string;
    results: string | null;
    isDemo?: boolean;
    game: { name: string; slug: string } | null;
    description: string | null;
    summary: string | null;
    registrationDeadline: string | null;
    region: string | null;
    entryRequirements: string | null;
    rules: string | null;
    disputeProcedure: string | null;
    minAge: number | null;
    organiserName: string;
    category?: string;
    organiserType?: string;
    platform?: string | null;
    bracketFormat?: string;
    prizeDetails?: string | null;
    memberCreated?: boolean;
    bracket: { round: string; match: string; result: string }[];
  };
  lineup: { name: string; players: number; status: string }[];
  viewer?: TournamentViewer | null;
}

export interface FixtureMatch {
  id: string;
  stage: string;
  round: number;
  position: number;
  home: { id: string; name: string } | null;
  away: { id: string; name: string } | null;
  homeScore: number | null;
  awayScore: number | null;
  winnerId: string | null;
  status: string;
  disputed: boolean;
}
export interface Fixtures {
  format: string;
  canManage: boolean;
  myEntryIds: string[];
  matches: FixtureMatch[];
  standings: { entryId: string; name: string; played: number; won: number; drawn: number; lost: number; scored: number; conceded: number; difference: number; points: number }[];
}

export interface Board {
  game: { name: string; slug: string; modes: Mode[] } | null;
  mode: string | null;
  rules: { win: number; draw: number; loss: number; note: string };
  items: { position: number; played: number; wins: number; draws: number; losses: number; points: number; guild: { name: string; slug: string; logoUrl: string | null; game: { name: string; slug: string } | null } }[];
}

export interface MyTournaments {
  registered: { slug: string; title: string; game: string | null; startsAt: string | null; status: string; phase: 'UPCOMING' | 'CURRENT' | 'COMPLETED'; reference: string; teamName: string | null; nextMatch: { round: number; stage: string } | null; played: number; won: number; result: string | null }[];
  created: { slug: string; title: string; game: string | null; startsAt: string | null; status: string; phase: string; entries: number; slots: number | null; checked: boolean; registrationRestricted: boolean }[];
}
export interface GamingOverview {
  cards: { id: string; game: { name: string; slug: string }; gameUsername: string }[];
  groups: { slug: string; name: string; kind: string; verified: boolean; logoUrl: string | null; game: string | null; status: string; role: string; roleLabel: string; leftAt: string | null }[];
  communities: { slug: string; name: string; game: string | null; status: string }[];
}
export interface GuildApplication {
  id: string;
  guildName: string;
  gameGuildId: string;
  game: { name: string };
  status: string;
  reviewNote: string | null;
  guildSlug: string | null;
}
export interface MySession {
  slug: string;
  title: string;
  game: string;
  startsAt: string;
  status: string;
  players?: number;
  capacity?: number;
}

/* ---------------------------------- Hooks ---------------------------------- */

const get = <T>(path: string, anonymous = false) => client.get<T>(path, anonymous ? { token: null } : undefined);

/** The hub's games with their modes and ID labels; small and slow-changing. */
export function useHubGames() {
  return useQuery({ queryKey: ['gaming', 'game-settings'], queryFn: () => get<{ games: HubGame[] }>('/public/gaming/game-settings', true).then((d) => d.games), staleTime: 30 * 60_000 });
}

export function useGuildDirectory(f: GuildFilters, page: number) {
  return useQuery({ queryKey: ['gaming', 'guilds', f, page], queryFn: () => get<GuildDirectory>(`/public/gaming/guilds${qs({ ...f, page: page > 1 ? page : undefined })}`), staleTime: SHORT, placeholderData: keepPreviousData });
}

export const groupKey = (slug: string) => ['gaming', 'group', slug] as const;
export function useGroup(slug: string) {
  return useQuery({ queryKey: groupKey(slug), queryFn: () => get<GroupDetail>(`/public/gaming/groups/${encodeURIComponent(slug)}`), staleTime: SHORT });
}

export function useGroups(kind: string, q: string) {
  return useQuery({ queryKey: ['gaming', 'groups', kind, q], queryFn: () => get<{ items: GroupCard[] }>(`/public/gaming/groups${qs({ kind, q })}`).then((d) => d.items), staleTime: SHORT, placeholderData: keepPreviousData });
}

export const matchKey = (id: string) => ['gaming', 'match', id] as const;
export function useMatch(id: string) {
  return useQuery({ queryKey: matchKey(id), queryFn: () => get<MatchDetail>(`/public/gaming/challenges/${encodeURIComponent(id)}`), staleTime: 15_000 });
}

export function useMyMatches(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'my-matches'], queryFn: () => get<{ items: MyMatch[] }>('/gaming/challenges/mine').then((d) => d.items), staleTime: SHORT, enabled });
}

export function useCompetitions(status: string, game: string) {
  return useQuery({ queryKey: ['gaming', 'competitions', status, game], queryFn: () => get<{ items: GamingMatchCard[] }>(`/public/gaming/competitions${qs({ status, game })}`).then((d) => d.items), staleTime: SHORT, placeholderData: keepPreviousData });
}

export function usePlayers(game: string, f: { q: string; country: string; city: string }, enabled: boolean) {
  return useQuery({
    queryKey: ['gaming', 'players', game, f],
    queryFn: () => get<{ items: GamingCard[]; game: { modes: Mode[] } }>(`/gaming/players${qs({ game, q: f.q, country: f.country, city: f.city })}`),
    staleTime: SHORT,
    enabled: enabled && !!game,
    placeholderData: keepPreviousData,
  });
}

export function useSessions(mode: string, game: string) {
  return useQuery({ queryKey: ['gaming', 'sessions', mode, game], queryFn: () => get<{ items: SessionCard[] }>(`/public/gaming/sessions${qs({ mode, game })}`).then((d) => d.items), staleTime: SHORT, placeholderData: keepPreviousData });
}

export const sessionKey = (slug: string) => ['gaming', 'session', slug] as const;
export function useGamingSession(slug: string) {
  return useQuery({ queryKey: sessionKey(slug), queryFn: () => get<{ session: SessionCard; players: string[] }>(`/public/gaming/sessions/${encodeURIComponent(slug)}`), staleTime: SHORT });
}

export function useTournaments(category: string, when: string, q: string) {
  return useQuery({
    queryKey: ['gaming', 'tournaments', category, when, q],
    queryFn: () => get<{ items: TournamentCard[] }>(`/public/gaming/tournaments${qs({ category, when, q })}`, true).then((d) => d.items),
    staleTime: SHORT,
    placeholderData: keepPreviousData,
  });
}

export const tournamentKey = (slug: string) => ['gaming', 'tournament', slug] as const;
export function useTournament(slug: string) {
  return useQuery({ queryKey: tournamentKey(slug), queryFn: () => get<TournamentDetail>(`/public/tournaments/${encodeURIComponent(slug)}`), staleTime: SHORT });
}

export const fixturesKey = (slug: string) => ['gaming', 'fixtures', slug] as const;
export function useFixtures(slug: string) {
  return useQuery({ queryKey: fixturesKey(slug), queryFn: () => get<Fixtures>(`/public/gaming/tournaments/${encodeURIComponent(slug)}/fixtures`), staleTime: SHORT });
}

export function useLeaderboard(game: string, mode: string) {
  return useQuery({ queryKey: ['gaming', 'leaderboard', game, mode], queryFn: () => get<Board>(`/public/gaming/leaderboards${qs({ game, mode })}`), staleTime: 60_000, placeholderData: keepPreviousData });
}

export function useMyCards(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'my-cards'], queryFn: () => get<{ items: GamingCard[] }>('/gaming/cards/mine').then((d) => d.items), staleTime: SHORT, enabled });
}
export function useGamingOverview(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'me'], queryFn: () => get<GamingOverview>('/gaming/me'), staleTime: SHORT, enabled });
}
export function useMyApplications(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'my-applications'], queryFn: () => get<{ items: GuildApplication[] }>('/gaming/guild-applications/mine').then((d) => d.items), staleTime: SHORT, enabled });
}
export function useMyTournaments(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'my-tournaments'], queryFn: () => get<MyTournaments>('/gaming/tournaments/mine'), staleTime: SHORT, enabled });
}
export function useMySessions(enabled = true) {
  return useQuery({ queryKey: ['gaming', 'my-sessions'], queryFn: () => get<{ items: MySession[] }>('/gaming/sessions/mine').then((d) => d.items), staleTime: SHORT, enabled });
}

/* -------------------------------- navigation ------------------------------- */

export const go = (href: string) => router.push(href as never);
export const openCommunity = (slug: string) => go(paths.community(slug));
export const openGame = (slug: string) => go(paths.game(slug));
export const openCommunities = (filters: CommunityFilters = {}) =>
  router.push({ pathname: '/gaming/communities', params: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) } as never);
/** Opens (creating on first use) a gaming chat — a session, tournament, guild or match — in the app's chat screen. */
export async function openSubjectChat(subjectType: 'GAMING_SESSION' | 'TOURNAMENT' | 'GAMING_GROUP' | 'GAME_MATCH', subjectId: string) {
  const { id } = await api.chats.openGroup(subjectType, subjectId);
  go(paths.chat(id));
}
