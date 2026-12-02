import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { DarkEmpty, FIELD, HUB_BG, MatchCard, type MatchCardData } from '@/components/gaming/HubUI';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = { title: 'Guild competitions — Gaming Hub', description: 'Guild-versus-guild challenges: upcoming, live and completed.' };
export const revalidate = 30;

/** Guild competitions (separate from tournaments). Leaders challenge from their guild page; only published match cards show here. */
export default async function CompetitionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = pick(await searchParams, ['status', 'game']);
  const status = p.status ?? 'upcoming';
  const [data, settings] = await Promise.all([apiGet<{ items: MatchCardData[] }>(`/public/gaming/competitions${query({ status, game: p.game })}`, 30), apiGet<{ games: { slug: string; name: string; supportsGuilds: boolean }[] }>('/public/gaming/game-settings', 600)]);
  const games = (settings?.games ?? []).filter((g) => g.supportsGuilds);
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-4xl py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide">Guild competitions</h1>
          <p className="mt-2 text-sm text-white/70">Guild leaders and authorised elders challenge other guilds from their guild page (Compete). A match appears here once both guilds publish it. Player rosters stay private.</p>
          <nav className="mt-4 flex flex-wrap gap-2" aria-label="Status">
            {(['upcoming', 'live', 'completed'] as const).map((s) => <Link key={s} href={`/experiences/gaming/competitions${query({ status: s, game: p.game })}`} aria-current={status === s ? 'page' : undefined} className={`inline-flex h-10 items-center rounded-full px-4 text-sm font-bold ${status === s ? 'bg-zone-cyan text-zone-bg' : 'bg-white/10 text-white'}`}>{{ upcoming: 'Upcoming', live: 'Live', completed: 'Completed' }[s]}</Link>)}
          </nav>
          <form action="/experiences/gaming/competitions" className="mt-3 flex gap-2"><input type="hidden" name="status" value={status} /><Select name="game" defaultValue={p.game ?? ''} aria-label="Game" className={`${FIELD} w-auto`}><option value="">All guild games</option>{games.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</Select><button className="h-11 rounded-full bg-white/10 px-4 text-sm font-bold">Filter</button></form>
          <div className="mt-5">{data?.items.length ? <div className="grid gap-2.5 sm:grid-cols-2">{data.items.map((m) => <MatchCard key={m.id} match={m} />)}</div> : <DarkEmpty title={status === 'completed' ? 'No completed guild matches yet' : status === 'live' ? 'No guild match is live right now' : 'No public guild challenges scheduled'} body="Challenges appear once both guilds agree and publish the match card." />}</div>
        </div>
      </div>
    </PublicShell>
  );
}
