import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { StartGamingCommunity } from '@/components/gaming/HubClient';
import { DarkEmpty, FIELD, HUB_BG } from '@/components/gaming/HubUI';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Gaming Communities — Gaming Hub', description: 'Gaming communities by game, country and city — for every game, with or without guilds.' };
export const revalidate = 60;

interface List { game: { name: string; slug: string } | null; items: { slug: string; name: string; summary: string | null; game: { name: string; slug: string } | null; members: number; place: string | null; mode: string; joinMode: string }[] }

export default async function GamingCommunitiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['game', 'q', 'country', 'city']);
  const [list, hub] = await Promise.all([apiGet<List>(`/public/gaming/communities${query(params)}`, 30), apiGet<{ games: { id: string; slug: string; name: string }[] }>('/public/gaming/game-settings', 600)]);
  const games = hub?.games ?? [];
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide [overflow-wrap:anywhere]">Gaming Communities</h1>
          <p className="mt-2 max-w-xl text-sm text-white/70">Groups of players by game and place. Different from guilds: anyone can start one, no verification needed — ideal for games without guilds, such as eFootball.</p>
          <form action="/experiences/gaming/communities" className="mt-4 grid gap-2 rounded-2xl border border-white/10 bg-zone-panel/80 p-3 sm:grid-cols-5">
            <label><span className="sr-only">Game</span><select name="game" defaultValue={params.game ?? ''} className={FIELD}><option value="">All games</option>{games.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</select></label>
            <label><span className="sr-only">Search</span><input name="q" defaultValue={params.q} placeholder="Search" className={FIELD} /></label>
            <label><span className="sr-only">Country</span><input name="country" defaultValue={params.country} placeholder="Country" className={FIELD} /></label>
            <label><span className="sr-only">City</span><input name="city" defaultValue={params.city} placeholder="City" className={FIELD} /></label>
            <button className="h-11 rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Search</button>
          </form>
          <div className="mt-5">
            {list?.items.length ? (
              <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {list.items.map((c) => (
                  <li key={c.slug}><Link href={`/experiences/communities/${c.slug}`} className="block h-full rounded-2xl border border-white/10 bg-zone-panel/80 p-3 hover:border-[#2f7bff]/60"><span className="block font-bold">{c.name}</span><span className="block text-xs text-[#7fb2ff]">{c.game?.name}</span>{c.summary && <span className="mt-1 line-clamp-2 block text-xs text-white/65">{c.summary}</span>}<span className="mt-2 block text-xs text-white/60">{c.members} member{c.members === 1 ? '' : 's'}{c.place ? ` · ${c.place}` : ''} · {c.mode === 'ONLINE' ? 'Online' : c.mode === 'IN_PERSON' ? 'In person' : 'Online & in person'}</span><span className="mt-2 inline-block rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold">{c.joinMode === 'APPROVAL' ? 'Ask to join' : 'Join instantly'}</span></Link></li>
                ))}
              </ul>
            ) : <DarkEmpty title="No gaming communities match yet" body="Start the first one below." />}
          </div>
          <section id="start" className="mt-10 scroll-mt-24 max-w-3xl">
            <h2 className="mb-3 text-xl font-bold">Start a gaming community</h2>
            <StartGamingCommunity games={games} preset={params.game} />
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
