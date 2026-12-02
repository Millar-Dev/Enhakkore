import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { UnlockGate } from '@/components/gaming/UnlockGate';
import { DarkEmpty, FIELD, GuildLogo, HUB_BG } from '@/components/gaming/HubUI';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = { title: 'Leaderboards — Gaming Hub', description: 'Guild rankings from verified results only.' };
export const revalidate = 60;

interface Board {
  game: { name: string; slug: string; modes: { key: string; label: string }[] } | null;
  mode: string | null;
  rules: { win: number; draw: number; loss: number; note: string };
  items: { position: number; played: number; wins: number; draws: number; losses: number; points: number; guild: { name: string; slug: string; logoUrl: string | null; game: { name: string; slug: string } | null } }[];
}

export default async function LeaderboardsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['game', 'mode']);
  const [board, hub] = await Promise.all([apiGet<Board>(`/public/gaming/leaderboards${query(params)}`, 30), apiGet<{ games: { slug: string; name: string; supportsGuilds: boolean }[] }>('/public/gaming/game-settings', 600)]);
  const games = (hub?.games ?? []).filter((g) => g.supportsGuilds);
  return (
    <PublicShell>
      <UnlockGate title="Leaderboards">
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-4xl py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide [overflow-wrap:anywhere]">Leaderboards</h1>
          <p className="mt-2 text-sm text-white/70">{board?.game ? `${board.game.name}${board.mode ? ` · ${board.game.modes.find((m) => m.key === board.mode)?.label ?? board.mode}` : ''}` : 'Overall — every guild game'}</p>
          <form action="/experiences/gaming/leaderboards" className="mt-4 flex flex-wrap gap-2">
            <label><span className="sr-only">Game</span><Select name="game" defaultValue={params.game ?? ''} className={`${FIELD} w-auto`}><option value="">Overall (all games)</option>{games.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</Select></label>
            {board?.game && board.game.modes.length > 0 && <label><span className="sr-only">Mode</span><Select name="mode" defaultValue={params.mode ?? ''} className={`${FIELD} w-auto`}><option value="">All modes</option>{board.game.modes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></label>}
            <button className="h-11 rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Show</button>
          </form>
          <div className="mt-5">
            {board?.items.length ? (
              <div className="overflow-x-auto rounded-2xl border border-white/10">
                <table className="w-full min-w-[32rem] text-sm">
                  <caption className="sr-only">Guild rankings</caption>
                  <thead className="bg-white/5 text-left text-xs uppercase tracking-wide text-white/60"><tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Guild</th><th className="px-3 py-2 text-center">P</th><th className="px-3 py-2 text-center">W</th><th className="px-3 py-2 text-center">D</th><th className="px-3 py-2 text-center">L</th><th className="px-3 py-2 text-right">Pts</th></tr></thead>
                  <tbody>
                    {board.items.map((r) => (
                      <tr key={r.guild.slug} className="border-t border-white/10">
                        <td className="px-3 py-2 font-display text-lg text-zone-cyan">{r.position}</td>
                        <td className="px-3 py-2"><Link href={`/experiences/gaming/groups/${r.guild.slug}`} className="flex items-center gap-2 font-semibold hover:underline"><GuildLogo name={r.guild.name} logoUrl={r.guild.logoUrl} size={32} /><span>{r.guild.name}<span className="block text-xs font-normal text-white/55">{r.guild.game?.name}</span></span></Link></td>
                        <td className="px-3 py-2 text-center">{r.played}</td><td className="px-3 py-2 text-center">{r.wins}</td><td className="px-3 py-2 text-center">{r.draws}</td><td className="px-3 py-2 text-center">{r.losses}</td>
                        <td className="px-3 py-2 text-right font-bold">{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <DarkEmpty title="No ranked results yet" body="Guilds appear here once a guild match has a result both sides confirmed, or the gaming team verified." />}
          </div>
          {board && (
            <section className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-4 text-sm text-white/75">
              <h2 className="font-bold text-white">How the ranking works</h2>
              <p className="mt-1">Win {board.rules.win} points · draw {board.rules.draw} · loss {board.rules.loss}. {board.rules.note}</p>
              <p className="mt-1">One side reporting a score never counts on its own; disputed results wait for the gaming team. Each in-game guild can only be registered once, so a guild cannot rank twice.</p>
            </section>
          )}
        </div>
      </div>
      </UnlockGate>
    </PublicShell>
  );
}
