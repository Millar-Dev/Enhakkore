/**
 * Pure Gaming Hub rules shared by the app's gaming screens. No React, no
 * network: everything here is small and tested (test/gamingScreens.test.ts).
 */

const enc = encodeURIComponent;

/** "?a=1&b=two" from the values that are set; empty values are left out. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** App routes of the gaming area (the website keeps its own addresses). */
export const paths = {
  hub: '/gaming',
  group: (slug: string, invite?: string | null) => `/gaming/groups/${enc(slug)}${qs({ invite })}`,
  groups: '/gaming/groups',
  guilds: (game?: string | null) => `/gaming/guilds${qs({ game })}`,
  registerGuild: (gameId?: string | null) => `/gaming/guilds/register${qs({ game: gameId })}`,
  match: (id: string) => `/gaming/matches/${enc(id)}`,
  matchFinder: (game?: string | null) => `/gaming/match-finder${qs({ game })}`,
  sessions: (create?: boolean) => `/gaming/sessions${qs({ create: create ? '1' : undefined })}`,
  session: (slug: string) => `/gaming/sessions/${enc(slug)}`,
  tournaments: '/gaming/tournaments',
  tournament: (slug: string) => `/gaming/tournaments/${enc(slug)}`,
  newTournament: '/gaming/tournaments/new',
  leaderboards: (game?: string | null) => `/gaming/leaderboards${qs({ game })}`,
  competitions: '/gaming/competitions',
  games: '/gaming/games',
  game: (slug: string) => `/gaming/games/${enc(slug)}`,
  me: (o: { tab?: MyTab; newCard?: boolean; game?: string | null } = {}) => `/gaming/me${qs({ tab: o.tab, new: o.newCard ? '1' : undefined, game: o.game })}`,
  suggest: (section?: string, scope?: string) => `/suggest${qs({ section, scope })}`,
  legal: '/legal/gaming',
  community: (slug: string) => `/communities/${enc(slug)}`,
  chat: (id: string) => `/chats/group/${enc(id)}`,
};

export const MY_TABS = ['cards', 'guilds', 'tournaments', 'matches', 'competitions', 'sessions'] as const;
export type MyTab = (typeof MY_TABS)[number];
export const myTab = (v: string | undefined): MyTab => (MY_TABS as readonly string[]).includes(v ?? '') ? (v as MyTab) : 'cards';

/** One value from a route parameter that may come as a list. */
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

/* ------------------------------- Date and time ------------------------------ */

/** A local day ("2026-12-14") and time ("18:30") → ISO, or '' if either is missing or wrong. */
export function localIso(day: string, time: string): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!d || !t) return '';
  const date = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  return Number.isNaN(+date) ? '' : date.toISOString();
}

/** "2026-12" for a month and year, as the guild form sends it. */
export const monthValue = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;

/* ---------------------------------- Matches --------------------------------- */

export const counted = (resultStatus: string) => resultStatus === 'CONFIRMED' || resultStatus === 'VERIFIED';

/** Key of the line under a match's score (translated by the screen). */
export function matchStateKey(m: { status: string; resultStatus: string; scheduledAt: string | null }): string {
  if (m.status === 'PENDING') return 'pending';
  if (m.status === 'DECLINED') return 'declined';
  if (m.status === 'CANCELLED') return 'cancelled';
  if (counted(m.resultStatus)) return m.resultStatus === 'VERIFIED' ? 'verified' : 'confirmed';
  return m.scheduledAt ? 'scheduled' : 'unscheduled';
}

/** The label a member sees for one of their own matches, as in the website's account list. */
export function myMatchLabelKey(m: { status: string; resultStatus: string; mySide: 'HOME' | 'AWAY' | null }): string {
  if (m.status === 'PENDING') return m.mySide === 'AWAY' ? 'yourAnswer' : 'waitingThem';
  if (m.status === 'ACCEPTED') return m.resultStatus === 'REPORTED' ? 'toConfirm' : m.resultStatus === 'DISPUTED' ? 'disputed' : 'accepted';
  if (m.status === 'COMPLETED') return m.resultStatus === 'VOID' ? 'voided' : 'completed';
  return m.status === 'DECLINED' ? 'declined' : 'cancelled';
}

/** A score box keeps digits only (at most three). */
export const scoreInput = (s: string) => s.replace(/\D/g, '').slice(0, 3);

/* ----------------------------------- Guilds --------------------------------- */

/** Usernames typed or pasted for a guild application: lower case, no @, valid, new, at most 100 in all. */
export function parseUsernames(raw: string, existing: string[]): string[] {
  const names = raw
    .split(/[\s,;]+/)
    .map((u) => u.trim().replace(/^@/, '').toLowerCase())
    .filter((u) => /^[a-z0-9._]{2,20}$/.test(u));
  return names.filter((u, i) => names.indexOf(u) === i && !existing.includes(u)).slice(0, Math.max(0, 100 - existing.length));
}

export interface GuildApplicationDraft {
  gameId: string;
  guildName: string;
  gameGuildId: string;
  applicantPlayerId: string;
}
/** Step 1 is complete when the game, guild name, guild ID and the applicant's ID are filled in as the server requires. */
export const guildDetailsOk = (f: GuildApplicationDraft) => !!f.gameId && f.guildName.trim().length >= 2 && f.gameGuildId.trim().length >= 3 && f.applicantPlayerId.trim().length >= 3;
/** Step 2 needs a screenshot of the guild and one of the applicant's own profile. */
export const guildEvidenceOk = (evidence: { kind: string }[]) => evidence.some((e) => e.kind === 'GUILD') && evidence.some((e) => e.kind === 'PROFILE');

/** What the Join button on a guild page does, following the website's order of checks. */
export type JoinState = 'signIn' | 'member' | 'acceptInvite' | 'inviteLink' | 'pending' | 'notRecruiting' | 'apply' | 'join' | 'inviteOnly';
export function joinState(
  g: { privacy: string; joinMode: string; verified: boolean; recruiting: boolean },
  viewer: { status: string | null } | null,
  signedIn: boolean,
  invite: string | null,
): JoinState {
  if (!signedIn) return 'signIn';
  if (viewer?.status === 'ACTIVE') return 'member';
  if (viewer?.status === 'INVITED') return 'acceptInvite';
  if (invite) return 'inviteLink';
  if (viewer?.status === 'PENDING') return 'pending';
  if (g.privacy !== 'PUBLIC') return 'inviteOnly';
  if (g.verified && !g.recruiting) return 'notRecruiting';
  return g.joinMode === 'APPROVAL' ? 'apply' : 'join';
}

/* ------------------------------------ Games --------------------------------- */

export type GameSort = '' | 'popular';
/** The Games Directory filter, as on the website: name search, genre, guild support and order. */
export function filterGames<T extends { name: string; group?: string | null; supportsGuilds?: boolean; players?: number; enabled?: boolean }>(
  games: T[],
  f: { q?: string; type?: string; guilds?: '' | 'yes' | 'no'; sort?: GameSort },
): T[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const out = games.filter((g) => g.enabled !== false && (!q || g.name.toLowerCase().includes(q)) && (!f.type || g.group === f.type) && (!f.guilds || (f.guilds === 'yes' ? !!g.supportsGuilds : !g.supportsGuilds)));
  return f.sort === 'popular' ? [...out].sort((a, b) => (b.players ?? 0) - (a.players ?? 0)) : out;
}

/* ---------------------------------- Unlock ---------------------------------- */

/** How far the gaming communities are towards opening tournaments and leaderboards, 0–100. */
export const unlockPercent = (u: { members: number; threshold: number }) => Math.min(100, Math.round((u.members / Math.max(1, u.threshold)) * 100));

/* ------------------------------- Tournaments -------------------------------- */

/** Tournament stages in the order the bracket shows them, each with its rounds. */
export function stagesOf(matches: { stage: string; round: number }[]): { stage: string; rounds: number[] }[] {
  const stages = [...new Set(matches.map((m) => m.stage))];
  return stages.map((stage) => ({ stage, rounds: [...new Set(matches.filter((m) => m.stage === stage).map((m) => m.round))].sort((a, b) => a - b) }));
}
