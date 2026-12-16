import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PublicShell } from '@/components/layout/PublicShell';
import { DarkEmpty, GameArt, GameEmblem, GuildCard, HUB_BG, MatchCard, SectionHead, type GuildCardData, type MatchCardData } from '@/components/gaming/HubUI';
import { apiGet } from '@/lib/api';

export const revalidate = 60;

interface GameHub {
  game: { id: string; name: string; slug: string; group: string | null; description: string | null; coverImage: string | null; supportsGuilds: boolean; modes: { key: string; label: string }[]; playerIdLabel: string; players: number };
  tournaments: { slug: string; title: string; category: string; status: string; startsAt: string | null; coverImage: string | null; entries: number; slots: number | null }[];
  guilds: GuildCardData[];
  communities: { slug: string; name: string; summary: string | null; members: number; joinMode: string }[];
  guildMatches: MatchCardData[];
  sessions: { slug: string; title: string; platform: string; startsAt: string; capacity: number; players: number }[];
  leaderboard: { position: number; points: number; wins: number; draws: number; losses: number; guild: { name: string; slug: string } }[];
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const data = await apiGet<GameHub>(`/public/gaming/games/${(await params).slug}`, 60);
  return { title: data ? `${data.game.name} — Gaming Hub` : 'Game' };
}

export default async function GamePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await apiGet<GameHub>(`/public/gaming/games/${slug}`, 60);
  if (!data) notFound();
  const { game } = data;
  const tabs = [
    { href: '#tournaments', label: 'Tournaments' },
    ...(game.supportsGuilds ? [{ href: '#guilds', label: 'Guilds' }] : []),
    { href: '#communities', label: 'Communities' },
    { href: `/experiences/gaming/match-finder?game=${game.slug}`, label: 'Match Finder' },
    { href: '#sessions', label: 'Sessions' },
    ...(game.supportsGuilds ? [{ href: `/experiences/gaming/leaderboards?game=${game.slug}`, label: 'Leaderboard' }] : []),
  ];
  return (
    <PublicShell>
      <div className={`${HUB_BG} text-white`}>
        <section className="relative">
          <GameArt name={game.name} slug={game.slug} coverImage={game.coverImage} className="h-56 md:h-72" />
          <div className="shell relative -mt-24 pb-4">
            <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
            <h1 className="zone-glow mt-1 flex items-center gap-3 font-display text-[clamp(2rem,8vw,3.5rem)] uppercase leading-none tracking-wide"><GameEmblem slug={game.slug} name={game.name} size={56} className="hidden sm:inline-flex" /><span className="min-w-0 [overflow-wrap:anywhere]">{game.name}</span></h1>
            <p className="mt-2 text-sm text-white/70">{game.players} player card{game.players === 1 ? '' : 's'}{game.supportsGuilds ? ` · ${data.guilds.length} verified guild${data.guilds.length === 1 ? '' : 's'}` : ' · No guilds in this game — join a Gaming Community instead'}</p>
            {game.modes.length > 0 && <p className="mt-2 flex flex-wrap gap-1.5">{game.modes.map((m) => <span key={m.key} className="rounded-full border border-zone-pink/50 bg-zone-pink/15 px-2.5 py-0.5 text-xs">{m.label}</span>)}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href={`/account/gaming?tab=cards&new=1&game=${game.id}`} className="inline-flex h-11 items-center rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Create my {game.name} card</Link>
              <Link href={`/experiences/gaming/match-finder?game=${game.slug}`} className="inline-flex h-11 items-center rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">Find players</Link>
              {game.supportsGuilds && <Link href={`/experiences/gaming/guilds/register?game=${game.id}`} className="inline-flex h-11 items-center rounded-full border border-white/30 px-5 text-sm font-semibold hover:bg-white/10">Register your guild</Link>}
            </div>
          </div>
          <nav aria-label={`${game.name} sections`} className="sticky top-14 z-10 border-y border-white/10 bg-zone-bg/95 backdrop-blur">
            <div className="shell no-scrollbar flex gap-1 overflow-x-auto py-2">
              {tabs.map((t) => <Link key={t.label} href={t.href} className="inline-flex min-h-10 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-white/80 hover:bg-white/10 hover:text-white">{t.label}</Link>)}
            </div>
          </nav>
        </section>

        <div className="shell grid gap-10 py-8">
          <section id="tournaments" className="scroll-mt-32">
            <SectionHead kicker={game.name} title="Tournaments" href={`/experiences/gaming?game=${game.slug}#online`} />
            {data.tournaments.length ? (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.tournaments.map((t) => (
                  <li key={t.slug}><Link href={`/experiences/gaming/${t.slug}`} className="block rounded-2xl border border-white/10 bg-zone-panel/80 p-3 hover:border-zone-cyan/60"><span className="block font-bold">{t.title}</span><span className="block text-xs text-white/60">{t.startsAt ? new Date(t.startsAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Date to be announced'} · {t.entries}{t.slots ? `/${t.slots}` : ''} registered</span><span className="mt-1 inline-block rounded-full bg-zone-cyan/15 px-2 py-0.5 text-[0.6875rem] font-semibold text-zone-cyan">{t.status === 'REGISTRATION_OPEN' ? 'Registration open' : t.status === 'IN_PROGRESS' ? 'Live' : 'Registration closed'}</span></Link></li>
                ))}
              </ul>
            ) : <DarkEmpty title={`No ${game.name} tournaments open right now`} action={<Link href="/experiences/gaming/tournaments/new" className="text-sm font-semibold text-zone-cyan underline">Create one</Link>} />}
          </section>

          {game.supportsGuilds && (
            <section id="guilds" className="grid scroll-mt-32 gap-8 lg:grid-cols-2">
              <div>
                <SectionHead kicker="Verified" title={`${game.name} guilds`} href={`/experiences/gaming/guilds?game=${game.slug}`} />
                {data.guilds.length ? <div className="grid gap-2.5">{data.guilds.map((g) => <GuildCard key={g.slug} guild={g} />)}</div> : <DarkEmpty title="No verified guilds yet" body="Guild Leaders and authorised Elders can register an existing in-game guild." action={<Link href={`/experiences/gaming/guilds/register?game=${game.id}`} className="text-sm font-semibold text-zone-cyan underline">Register a guild</Link>} />}
              </div>
              <div>
                <SectionHead kicker="Guild vs guild" title="Upcoming guild competitions" />
                {data.guildMatches.length ? <div className="grid gap-2.5 sm:grid-cols-2">{data.guildMatches.map((m) => <MatchCard key={m.id} match={m} />)}</div> : <DarkEmpty title="No public guild challenges scheduled" />}
                <div className="mt-6">
                  <SectionHead title="Leaderboard" href={`/experiences/gaming/leaderboards?game=${game.slug}`} />
                  {data.leaderboard.length ? (
                    <ol className="grid gap-1.5">{data.leaderboard.map((r) => <li key={r.guild.slug}><Link href={`/experiences/gaming/groups/${r.guild.slug}`} className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2 hover:bg-white/10"><span className="w-6 text-center font-display text-zone-cyan">{r.position}</span><span className="flex-1 truncate font-semibold">{r.guild.name}</span><span className="text-xs text-white/60">{r.wins}W {r.draws}D {r.losses}L</span><span className="font-bold">{r.points}</span></Link></li>)}</ol>
                  ) : <DarkEmpty title="No ranked results yet" body="Only results both guilds confirmed, or the team verified, count." />}
                </div>
              </div>
            </section>
          )}

          <section id="communities" className="scroll-mt-32">
            <SectionHead kicker="Together" title={`${game.name} communities`} href={`/experiences/gaming/communities?game=${game.slug}`} />
            {data.communities.length ? (
              <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{data.communities.map((c) => <li key={c.slug}><Link href={`/experiences/communities/${c.slug}`} className="block rounded-2xl border border-white/10 bg-zone-panel/80 p-3 hover:border-ds-primary/60"><span className="block font-bold">{c.name}</span>{c.summary && <span className="line-clamp-2 block text-xs text-white/60">{c.summary}</span>}<span className="mt-1 block text-xs text-ds-primary-strong">{c.members} member{c.members === 1 ? '' : 's'} · {c.joinMode === 'APPROVAL' ? 'Ask to join' : 'Join instantly'}</span></Link></li>)}</ul>
            ) : <DarkEmpty title={`No ${game.name} communities yet`} action={<Link href={`/experiences/gaming/communities?game=${game.slug}#start`} className="text-sm font-semibold text-zone-cyan underline">Start one</Link>} />}
          </section>

          <section id="sessions" className="scroll-mt-32">
            <SectionHead kicker="Play together" title="Gaming sessions" href="/experiences/gaming/sessions" />
            {data.sessions.length ? (
              <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{data.sessions.map((s) => <li key={s.slug}><Link href={`/experiences/gaming/sessions/${s.slug}`} className="block rounded-2xl border border-white/10 bg-zone-panel/80 p-3 hover:border-ds-success/60"><span className="block font-bold">{s.title}</span><span className="block text-xs text-white/60">{s.platform} · {new Date(s.startsAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span className="block text-xs text-zone-lime">{s.players}/{s.capacity} players</span></Link></li>)}</ul>
            ) : <DarkEmpty title={`No ${game.name} sessions planned`} action={<Link href="/experiences/gaming/sessions" className="text-sm font-semibold text-zone-cyan underline">Host a session</Link>} />}
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
