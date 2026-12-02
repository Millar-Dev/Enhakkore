import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { DarkEmpty, FIELD, GameTile, HUB_BG, type GameTileData } from '@/components/gaming/HubUI';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = { title: 'Games — Gaming Hub', description: 'Every game on the Enhakkore Gaming Hub.' };
export const revalidate = 120;

/** Games Directory: search, filter by type and guild support, open a game's own hub. */
export default async function GamesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const p = pick(await searchParams, ['q', 'type', 'guilds', 'sort']);
  const hub = await apiGet<{ games: (GameTileData & { enabled: boolean })[] }>('/public/gaming/hub', 120);
  const all = (hub?.games ?? []).filter((g) => g.enabled !== false);
  const types = [...new Set(all.map((g) => g.group).filter((x): x is string => !!x))].sort();
  let games = all.filter((g) => (!p.q || g.name.toLowerCase().includes(p.q.toLowerCase())) && (!p.type || g.group === p.type) && (!p.guilds || (p.guilds === 'yes' ? g.supportsGuilds : !g.supportsGuilds)));
  if (p.sort === 'popular') games = [...games].sort((a, b) => (b.players ?? 0) - (a.players ?? 0));
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide">Games</h1>
          <form action="/experiences/gaming/games" className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto_auto]">
            <input name="q" defaultValue={p.q ?? ''} placeholder="Search games" aria-label="Search games" className={FIELD} />
            <Select name="type" defaultValue={p.type ?? ''} aria-label="Game type" className={`${FIELD} sm:w-auto`}><option value="">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</Select>
            <Select name="guilds" defaultValue={p.guilds ?? ''} aria-label="Guild support" className={`${FIELD} sm:w-auto`}><option value="">Any</option><option value="yes">Has guilds</option><option value="no">No guilds</option></Select>
            <Select name="sort" defaultValue={p.sort ?? ''} aria-label="Sort" className={`${FIELD} sm:w-auto`}><option value="">A–Z</option><option value="popular">Most players</option></Select>
            <button className="h-11 rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Show</button>
          </form>
          <div className="mt-5">
            {games.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{games.map((g) => <GameTile key={g.slug} game={g} />)}</div> : <DarkEmpty title="No games match" body="Try another search or filter." />}
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
