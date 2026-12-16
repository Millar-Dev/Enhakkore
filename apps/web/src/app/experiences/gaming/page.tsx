import type { Metadata } from 'next';
import Link from 'next/link';
import { TOURNAMENT_FORMAT_LABELS, formatInZone } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { cx } from '@/components/ui';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';
import { getSite } from '@/lib/site';
import { SmartImage } from '@/components/public/SmartImage';
import { LocationSelector } from '@/components/public/LocationSelector';
import { DarkEmpty, GameCommunityCard, GameTile, GuildCard, HUB_BG, LockedTile, MatchCard, SectionHead, type GameCommunityData, type GameTileData, type GuildCardData, type MatchCardData } from '@/components/gaming/HubUI';

export const metadata: Metadata = {
  title: 'Gaming Hub',
  description: 'Gaming Hub — game communities, tournaments, verified guilds, gaming communities, Match Finder, sessions and leaderboards for Free Fire, PUBG Mobile, eFootball and more.',
};
export const revalidate = 60;

export interface TournamentCard {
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
  entryCount: number;
  registrationOpen: boolean;
  status: string;
  results: string | null;
  isDemo?: boolean;
  game: { name: string; slug: string; icon: string | null; group: string | null } | null;
}

interface Data {
  items: TournamentCard[];
  games: { name: string; slug: string; icon: string | null; group: string | null }[];
}

/** A large tournament card: picture, the facts and a clear register button. */
function Feature({ item }: { item: TournamentCard }) {
  return (
    <Link href={`/experiences/gaming/${item.slug}`} className="card-lift group block w-[84vw] max-w-[24rem] shrink-0 snap-start overflow-hidden rounded-2xl border border-white/10 bg-zone-panel text-white md:w-auto md:max-w-none">
      <div className="relative aspect-[16/9] overflow-hidden bg-zone-panel">
        {item.coverImage && <SmartImage src={item.coverImage} alt="" fill sizes="(max-width:768px) 84vw, 33vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.05]" />}
        <div className="absolute inset-0 bg-gradient-to-t from-zone-panel via-transparent to-transparent" />
        <div className="absolute left-3 top-3 flex gap-1">
          {item.isDemo && <span className="rounded-full bg-ds-surface-raised/90 px-2 py-0.5 text-[0.625rem] font-bold uppercase text-zone-bg">Demo</span>}
        </div>
        <div className="absolute inset-x-3 bottom-2 flex items-end justify-between gap-2">
          <p className="line-clamp-2 text-lg font-bold leading-tight">{item.title}</p>
          <span className="shrink-0 rounded-full bg-ds-success px-2.5 py-0.5 text-[0.6875rem] font-bold">FREE</span>
        </div>
      </div>
      <div className="p-3">
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[0.8125rem] text-white/75">
          {item.startsAt && <span>📅 {formatInZone(item.startsAt, item.timezone, 'date')}</span>}
          <span>👥 {TOURNAMENT_FORMAT_LABELS[item.format] ?? item.format}{item.teamSize > 1 ? ` (${item.teamSize})` : ''}</span>
          {item.slots ? <span>🏆 {item.slots} {item.teamSize > 1 ? 'teams' : 'players'}</span> : null}
        </p>
        <span className="mt-3 flex h-11 items-center justify-center rounded-full bg-zone-cyan text-sm font-bold text-acacia-700">{item.isDemo ? 'See example →' : item.registrationOpen ? 'Register now →' : 'View tournament →'}</span>
      </div>
    </Link>
  );
}

interface Hub {
  stats: { players: number; verifiedGuilds: number };
  games: (GameTileData & { featured: boolean; enabled: boolean })[];
  guilds: GuildCardData[];
  communities: GameCommunityData[];
  unlock?: { members: number; threshold: number; unlocked: boolean };
  guildMatches: MatchCardData[];
  sessions: { slug: string; title: string; game: string; platform: string; startsAt: string; capacity: number; players: number; mode: string }[];
  leaderboard: { position: number; points: number; wins: number; draws: number; losses: number; guild: { name: string; slug: string; logoUrl: string | null; game: { name: string } | null } }[];
}

/** Everything else in the hub, as small links (the three main tiles come first). */
const MORE = [
  { href: '/experiences/gaming/guilds', label: '🛡️ Guilds' },
  { href: '/experiences/gaming/match-finder', label: '⚔️ Match Finder' },
  { href: '/experiences/gaming/sessions', label: '🎮 Sessions' },
  { href: '/experiences/gaming/games', label: '🕹️ All games' },
  { href: '/experiences/gaming/nearby', label: '📍 Nearby' },
  { href: '/experiences/gaming/groups', label: 'Squads & teams' },
  { href: '/account/gaming', label: '🪪 My gaming profile' },
];

export default async function GamingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['q', 'game', 'kind', 'country', 'city']);
  const { settings } = await getSite();
  const [current, past, hub] = await Promise.all([
    apiGet<Data>(`/public/tournaments${query(params)}`, 60),
    apiGet<Data>(`/public/tournaments${query({ ...params, when: 'past' })}`, 120),
    apiGet<Hub>('/public/gaming/hub', 60),
  ]);
  const games = current?.games ?? [];
  const items = current?.items ?? [];
  const online = items.filter((item) => item.kind === 'ONLINE');
  const consoleSessions = items.filter((item) => item.kind === 'CONSOLE');
  const href = (changes: Record<string, string | undefined>) => `/experiences/gaming${query({ ...params, ...changes })}`;
  const hubGames = hub?.games ?? [];
  const unlock = hub?.unlock;
  const locked = !!unlock && !unlock.unlocked;
  const covers = new Map(hubGames.map((g) => [g.slug, g.coverImage]));
  const groupOf = new Map(hubGames.map((g) => [g.slug, g.group ?? null]));
  const genres = [...new Set(hubGames.map((g) => g.group).filter((g): g is string => !!g))];
  const popular = [...hubGames].sort((a, b) => Number(b.featured) - Number(a.featured) || (b.players ?? 0) - (a.players ?? 0));

  return (
    <PublicShell>
      <div className={`${HUB_BG} text-white`}>
        {/* Hero: gaming artwork, the promise, and the two ways in. */}
        <section className="relative isolate overflow-hidden">
          <SmartImage src={settings.gaming.heroImage} alt="" fill priority sizes="100vw" className="object-cover object-[center_30%] opacity-60" />
          <div className="absolute inset-0 bg-[radial-gradient(80%_70%_at_85%_20%,rgba(212,176,122,.28),transparent_60%),linear-gradient(to_top,#07090f,rgba(5,6,13,.55)_55%,rgba(5,6,13,.2))] md:bg-[radial-gradient(70%_80%_at_80%_30%,rgba(212,176,122,.28),transparent_60%),linear-gradient(to_right,#05060d_10%,rgba(5,6,13,.6)_55%,transparent)]" />
          <div className="shell relative flex min-h-[min(30rem,70svh)] flex-col justify-end py-8 md:min-h-[30rem] md:justify-center md:py-16">
            <h1 className="mt-1 font-display text-[clamp(2.1rem,9vw,4.4rem)] uppercase leading-[0.98] tracking-wide">Gaming <span className="bg-gradient-to-r from-zone-cyan to-zone-pink bg-clip-text text-transparent">Hub</span></h1>
            <p className="mt-3 max-w-lg text-base text-white/85 md:text-lg">Compete. Connect. Build. Play together.</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href="#communities" className="inline-flex h-10 items-center justify-center rounded-full bg-zone-cyan px-4 text-sm font-bold text-zone-bg">Find your game’s community →</Link>
              <Link href="/account/gaming?tab=cards&new=1" className="inline-flex h-10 items-center justify-center rounded-full border border-white/40 px-4 text-sm font-semibold hover:bg-white/10">Create game profile</Link>
            </div>
            {hub && (hub.stats.players > 0 || hub.stats.verifiedGuilds > 0) && (
              <p className="mt-4 text-xs text-white/60">{hub.stats.players} gaming card{hub.stats.players === 1 ? '' : 's'} · {hub.stats.verifiedGuilds} verified guild{hub.stats.verifiedGuilds === 1 ? '' : 's'}</p>
            )}
          </div>
        </section>

        {/* Communities first; tournaments and leaderboards open when the communities are big enough. */}
        <nav aria-label="Gaming Hub" className="shell -mt-2 pb-4">
          <ul className="grid grid-cols-3 gap-2.5">
            <li>
              <Link href="/experiences/gaming/communities" className="flex h-full min-h-[6.5rem] flex-col justify-between rounded-2xl border border-white/10 bg-gradient-to-br from-[#e3c891]/35 to-zone-panel p-3 transition hover:-translate-y-0.5 hover:border-zone-cyan/60">
                <span className="text-2xl" aria-hidden>👥</span>
                <span><span className="block text-sm font-bold leading-tight">Communities</span><span className="block text-[0.6875rem] text-white/60">One per game, worldwide</span></span>
              </Link>
            </li>
            {[
              { href: '/experiences/gaming/tournaments', icon: '🏆', title: 'Tournaments', note: 'Compete for real', tone: 'from-zone-lime/25' },
              { href: '/experiences/gaming/leaderboards', icon: '📊', title: 'Leaderboard', note: 'Verified results only', tone: 'from-zone-pink/25' },
            ].map((a) => (
              <li key={a.href}>
                {locked ? <LockedTile icon={a.icon} title={a.title} members={unlock!.members} threshold={unlock!.threshold} /> : (
                  <Link href={a.href} className={`flex h-full min-h-[6.5rem] flex-col justify-between rounded-2xl border border-white/10 bg-gradient-to-br ${a.tone} to-zone-panel p-3 transition hover:-translate-y-0.5 hover:border-zone-cyan/60`}>
                    <span className="text-2xl" aria-hidden>{a.icon}</span>
                    <span><span className="block text-sm font-bold leading-tight">{a.title}</span><span className="block text-[0.6875rem] text-white/60">{a.note}</span></span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {locked && <p className="mt-2 text-xs text-white/60">Tournaments and leaderboards open when the gaming communities reach {unlock!.threshold.toLocaleString()} members — {unlock!.members.toLocaleString()} so far. Join your game’s community and bring your squad.</p>}
          <div className="no-scrollbar -mx-5 mt-3 flex gap-2 overflow-x-auto px-5 text-xs md:mx-0 md:flex-wrap md:px-0">
            {[...MORE, ...(locked ? [] : [{ href: '/experiences/gaming/tournaments/new', label: '➕ Create a tournament' }, { href: '/experiences/gaming/organisers/apply', label: '✓ Esports organisers' }]), { href: '/experiences/gaming/guilds/register', label: 'Register a guild' }].map((l) => <Link key={l.href} href={l.href} className="inline-flex min-h-10 shrink-0 items-center rounded-full border border-white/15 px-3 font-semibold text-white/85 hover:border-zone-cyan">{l.label}</Link>)}
          </div>
        </nav>

        {/* One community per game, worldwide. */}
        <section id="communities" className="shell scroll-mt-20 py-4">
          <SectionHead kicker="Find your people" title="Game communities" href="/experiences/gaming/communities" />
          {genres.length > 1 && (
            <div className="no-scrollbar -mx-5 mb-3 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0">
              <Link href="/experiences/gaming/communities" className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-zone-cyan px-3 text-xs font-bold text-zone-bg">All</Link>
              {genres.map((g) => <Link key={g} href={`/experiences/gaming/communities?genre=${encodeURIComponent(g)}`} className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-white/20 px-3 text-xs font-semibold text-white/85 hover:border-zone-cyan">{g}</Link>)}
            </div>
          )}
          {hub?.communities.length ? (
            <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{hub.communities.map((c) => <li key={c.slug}><GameCommunityCard c={{ ...c, coverImage: c.coverImage ?? covers.get(c.game?.slug ?? '') ?? null, game: c.game ? { ...c.game, group: groupOf.get(c.game.slug) ?? null } : null }} /></li>)}</ul>
          ) : <DarkEmpty title="Game communities are being set up" body="Each game gets one worldwide community. Refresh in a moment." />}
          <p className="mt-3 text-sm text-white/70">Your game isn’t here? <Link href="/experiences/suggest?section=GAMING&scope=world" className="font-bold text-zone-cyan underline">Request a community</Link></p>
        </section>

        {/* Popular games: each opens its own game hub. */}
        <section id="games" className="shell scroll-mt-20 py-6">
          <SectionHead kicker="Choose your game" title="Popular games" href="/experiences/gaming/games" />
          {popular.length ? (
            <ul className="no-scrollbar -mx-5 flex snap-x scroll-px-5 gap-3 overflow-x-auto px-5 pb-2 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 lg:grid-cols-6">
              {popular.map((g) => <li key={g.slug} className="w-[38vw] max-w-[11rem] shrink-0 snap-start md:w-auto md:max-w-none"><GameTile game={g} /></li>)}
            </ul>
          ) : (
            <DarkEmpty title="Games are loading" body="If this stays empty, refresh the page in a moment." />
          )}
        </section>

        {!locked && (<>
        {/* Upcoming competitions. */}
        <section id="tournaments" className="shell scroll-mt-20 py-6">
          <SectionHead kicker="Compete" title="Upcoming competitions" href="/experiences/gaming/tournaments" />
          {items.length ? (
            <div className="no-scrollbar -mx-5 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 pb-1 md:mx-0 md:grid md:grid-cols-2 md:gap-5 md:overflow-visible md:px-0 xl:grid-cols-3">
              {items.slice(0, 6).map((item) => <Feature key={item.id} item={item} />)}
            </div>
          ) : (
            <DarkEmpty title="No tournaments are open right now" body="New tournaments appear here as soon as they are published." action={<Link href="/experiences/gaming/tournaments/new" className="text-sm font-semibold text-zone-cyan underline">Create a tournament</Link>} />
          )}
        </section>
        </>)}

        <div className="shell grid gap-8 py-6 lg:grid-cols-2">
          <section>
            <SectionHead kicker="Verified" title="Featured guilds" href="/experiences/gaming/guilds" />
            {hub?.guilds.length ? <div className="grid gap-2.5">{hub.guilds.map((g) => <GuildCard key={g.slug} guild={g} />)}</div> : <DarkEmpty title="No verified guilds yet" body="Lead a guild in Free Fire, PUBG Mobile or another guild game? Register it — the gaming team checks it before it is listed." action={<Link href="/experiences/gaming/guilds/register" className="text-sm font-semibold text-zone-cyan underline">Register an existing guild</Link>} />}
          </section>
          <section>
            <SectionHead kicker="Guild vs guild" title="Upcoming guild challenges" href="/experiences/gaming/competitions" />
            {hub?.guildMatches.length ? <div className="grid gap-2.5 sm:grid-cols-2">{hub.guildMatches.map((m) => <MatchCard key={m.id} match={m} />)}</div> : <DarkEmpty title="No public guild challenges scheduled" body="A challenge shows here once both guilds agree to publish it." />}
          </section>
          {!locked && <section>
            <SectionHead kicker="Rankings" title="Guild leaderboard" href="/experiences/gaming/leaderboards" />
            {hub?.leaderboard.length ? (
              <ol className="grid gap-2">
                {hub.leaderboard.map((r) => (
                  <li key={r.guild.slug}><Link href={`/experiences/gaming/groups/${r.guild.slug}`} className="flex items-center gap-3 rounded-xl border border-white/10 bg-zone-panel/80 px-3 py-2 hover:border-zone-cyan/60"><span className="w-6 text-center font-display text-lg text-zone-cyan">{r.position}</span><span className="min-w-0 flex-1 truncate font-semibold">{r.guild.name}</span><span className="text-xs text-white/60">{r.guild.game?.name}</span><span className="text-sm font-bold">{r.points} pts</span></Link></li>
                ))}
              </ol>
            ) : <DarkEmpty title="No ranked results yet" body="Rankings use only guild-match results both sides confirmed, or the team verified." />}
          </section>}
        </div>

        {hub?.sessions.length ? (
          <section className="shell py-6">
            <SectionHead kicker="Play together" title="Gaming sessions" href="/experiences/gaming/sessions" />
            <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {hub.sessions.map((s) => (
                <li key={s.slug}><Link href={`/experiences/gaming/sessions/${s.slug}`} className="block rounded-2xl border border-white/10 bg-zone-panel/80 p-3 hover:border-ds-success/60"><span className="block font-bold">{s.title}</span><span className="block text-xs text-white/60">{s.game} · {s.platform} · {new Date(s.startsAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span className="mt-1 block text-xs text-zone-lime">{s.players}/{s.capacity} players</span></Link></li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* All tournaments, with filters. */}
        {!locked && (
        <section className="shell py-8 md:py-12">
          <SectionHead kicker="Browse" title="All tournaments" />
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <LocationSelector country={params.country} city={params.city} tone="dark" compact />
            <form action="/experiences/gaming" role="search" className="flex h-11 min-w-[14rem] flex-1 items-center gap-2 rounded-full border border-white/15 bg-zone-field pl-4 pr-1 md:max-w-xl">
              <input name="q" defaultValue={params.q} placeholder="Search a game — e.g. Free Fire" className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40" aria-label="Search tournaments" />
              {params.country && <input type="hidden" name="country" value={params.country} />}
              {params.city && <input type="hidden" name="city" value={params.city} />}
              <button className="h-9 shrink-0 rounded-full bg-zone-cyan px-4 text-xs font-bold text-zone-bg">Search</button>
            </form>
          </div>
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto overscroll-x-contain px-5 pb-1 md:mx-0 md:flex-wrap md:px-0">
            <Link href={href({ game: undefined })} className={cx('inline-flex min-h-10 shrink-0 items-center rounded-full border px-3 text-sm', !params.game ? 'border-zone-cyan bg-zone-cyan font-bold text-zone-bg' : 'border-white/20 text-white/85')}>All games</Link>
            {games.map((game) => (
              <Link key={game.slug} href={href({ game: game.slug })} className={cx('inline-flex min-h-10 shrink-0 items-center rounded-full border px-3 text-sm', params.game === game.slug ? 'border-zone-cyan bg-zone-cyan font-bold text-zone-bg' : 'border-white/20 text-white/85')}>{game.name}</Link>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              { value: undefined, label: 'Everything' },
              { value: 'online', label: 'Online tournaments' },
              { value: 'console', label: 'PS & console sessions' },
            ].map((option) => (
              <Link key={option.label} href={href({ kind: option.value })} className={cx('inline-flex min-h-10 items-center rounded-full border px-3 text-sm', params.kind === option.value ? 'border-zone-pink bg-zone-pink/20 font-semibold' : 'border-white/20 text-white/80')}>{option.label}</Link>
            ))}
          </div>
          {(!params.kind || params.kind === 'online') && (
            <div id="online" className="mt-8 scroll-mt-24">
              <h3 className="mb-3 text-lg font-bold">Online tournaments</h3>
              {online.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{online.map((item) => <Feature key={item.id} item={item} />)}</div> : <DarkEmpty title="No online tournaments open right now" body="New tournaments are announced here and on our Instagram and TikTok." />}
            </div>
          )}
          {(!params.kind || params.kind === 'console') && (
            <div className="mt-10">
              <h3 className="mb-3 text-lg font-bold">PlayStation & console sessions</h3>
              {consoleSessions.length ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{consoleSessions.map((item) => <Feature key={item.id} item={item} />)}</div> : <DarkEmpty title="No console sessions scheduled" body="EA SPORTS FC, eFootball, Tekken, Mortal Kombat and NBA 2K nights appear here when they are planned." />}
            </div>
          )}
          {past?.items.length ? (
            <div className="mt-10">
              <h3 className="mb-3 text-lg font-bold">Past tournaments</h3>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{past.items.map((item) => <Feature key={item.id} item={item} />)}</div>
            </div>
          ) : null}
          <p className="mt-10 text-center text-sm text-white/60">
            Want to run a tournament with Enhakkore? <Link href="/partner" className="font-semibold text-zone-cyan underline">Talk to us about gaming partnerships</Link>. Rules and disputes: <Link href="/legal/gaming" className="font-semibold text-zone-cyan underline">gaming rules</Link>.
          </p>
        </section>
        )}
      </div>
    </PublicShell>
  );
}
