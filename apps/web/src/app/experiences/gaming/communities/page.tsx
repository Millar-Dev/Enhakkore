import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { StartGamingCommunity } from '@/components/gaming/HubClient';
import { DarkEmpty, FIELD, GameCommunityCard, HUB_BG, type GameCommunityData } from '@/components/gaming/HubUI';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = { title: 'Gaming Communities — Gaming Hub', description: 'Gaming communities by game, country and city — for every game, with or without guilds.' };
export const revalidate = 60;

interface List { game: { name: string; slug: string } | null; genres?: string[]; items: (GameCommunityData & { place: string | null; mode: string })[] }

export default async function GamingCommunitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['game', 'q', 'country', 'city', 'genre']);
  const [list, hub] = await Promise.all([apiGet<List>(`/public/gaming/communities${query(params)}`, 30), apiGet<{ games: { id: string; slug: string; name: string }[] }>('/public/gaming/game-settings', 600)]);
  const games = hub?.games ?? [];
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide [overflow-wrap:anywhere]">Gaming Communities</h1>
          <p className="mt-2 max-w-xl text-sm text-white/70">One worldwide community for every game, with groups inside — join one, or create a group for your squad or your city. No verification needed.</p>
          {list?.genres && list.genres.length > 1 && (
            <div className="no-scrollbar -mx-5 mt-4 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0">
              <Link href="/experiences/gaming/communities" className={`inline-flex min-h-9 shrink-0 items-center rounded-full px-3 text-xs font-bold ${!params.genre ? 'bg-zone-cyan text-zone-bg' : 'border border-white/20 text-white/85'}`}>All</Link>
              {list.genres.map((g) => <Link key={g} href={`/experiences/gaming/communities?genre=${encodeURIComponent(g)}`} className={`inline-flex min-h-9 shrink-0 items-center rounded-full px-3 text-xs font-bold ${params.genre === g ? 'bg-zone-cyan text-zone-bg' : 'border border-white/20 text-white/85'}`}>{g}</Link>)}
            </div>
          )}
          <form action="/experiences/gaming/communities" className="mt-4 grid gap-2 rounded-2xl border border-white/10 bg-zone-panel/80 p-3 sm:grid-cols-5">
            <label><span className="sr-only">Game</span><Select name="game" defaultValue={params.game ?? ''} className={FIELD}><option value="">All games</option>{games.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</Select></label>
            <label><span className="sr-only">Search</span><input name="q" defaultValue={params.q} placeholder="Search" className={FIELD} /></label>
            <label><span className="sr-only">Country</span><input name="country" defaultValue={params.country} placeholder="Country" className={FIELD} /></label>
            <label><span className="sr-only">City</span><input name="city" defaultValue={params.city} placeholder="City" className={FIELD} /></label>
            <button className="h-11 rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Search</button>
          </form>
          <div className="mt-5">
            {list?.items.length ? (
              <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {list.items.map((c) => <li key={c.slug}><GameCommunityCard c={c} /></li>)}
              </ul>
            ) : <DarkEmpty title="No gaming communities match yet" body="Request it, or start a local one below." />}
            <p className="mt-3 text-sm text-white/70">Your game isn’t listed? <Link href="/experiences/suggest?section=GAMING&scope=world" className="font-bold text-zone-cyan underline">Request a community</Link> — the team reviews every request.</p>
          </div>
          <section id="start" className="mt-10 scroll-mt-24 max-w-3xl">
            <h2 className="mb-1 text-xl font-bold">Start a local gaming community</h2>
            <p className="mb-3 text-sm text-white/60">For a group with its own page — your city’s players or your league. To chat with players of one game, join its community above and create a group inside it.</p>
            <StartGamingCommunity games={games} preset={params.game} />
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
