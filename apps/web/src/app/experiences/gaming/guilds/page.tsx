import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { DarkEmpty, FIELD, GuildCard, HUB_BG, type GuildCardData } from '@/components/gaming/HubUI';
import { apiGet, query } from '@/lib/api';
import { pick } from '@/lib/public';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = { title: 'Guild Directory — Gaming Hub', description: 'Verified in-game guilds on Enhakkore: search by name, game or Guild ID, and filter by mode, age, country and recruitment.' };
export const revalidate = 60;

interface Directory { total: number; page: number; pages: number; items: GuildCardData[] }
interface Game { id: string; name: string; slug: string; supportsGuilds: boolean; modes: { key: string; label: string }[] }

const AGES = [
  { value: '', label: 'Any age' },
  { value: 'NEW', label: 'Newly formed (under 1 year)' },
  { value: 'Y1_2', label: '1–2 years' },
  { value: 'Y3_5', label: '3–5 years' },
  { value: 'Y5P', label: '5+ years' },
];
const SORTS = [
  { value: 'ranking', label: 'Ranking' },
  { value: 'established', label: 'Most established' },
  { value: 'members', label: 'Most members' },
  { value: 'active', label: 'Recently active' },
];

export default async function GuildDirectory({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['q', 'game', 'mode', 'age', 'country', 'city', 'recruiting', 'sort', 'page']);
  const [data, hub, countries] = await Promise.all([
    apiGet<Directory>(`/public/gaming/guilds${query(params)}`, 30),
    apiGet<{ games: Game[] }>('/public/gaming/game-settings', 600),
    apiGet<{ id: string; name: string }[]>('/public/countries', 3600),
  ]);
  const guildGames = (hub?.games ?? []).filter((g) => g.supportsGuilds);
  const selected = guildGames.find((g) => g.slug === params.game);
  const page = Number(params.page) || 1;
  const href = (changes: Record<string, string | undefined>) => `/experiences/gaming/guilds${query({ ...params, ...changes })}`;
  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide [overflow-wrap:anywhere]">Guild Directory</h1>
              <p className="mt-2 max-w-xl text-sm text-white/70">Every guild here exists in its game and was checked by the Enhakkore gaming team. Games without guilds (such as eFootball) have Gaming Communities instead.</p>
            </div>
            <Link href="/experiences/gaming/guilds/register" className="inline-flex h-11 items-center rounded-full bg-zone-cyan px-5 text-sm font-bold text-zone-bg">Register an existing guild</Link>
          </div>

          <form action="/experiences/gaming/guilds" role="search" className="mt-5 grid gap-2 rounded-2xl border border-white/10 bg-zone-panel/80 p-3 md:grid-cols-4">
            <label className="md:col-span-2"><span className="sr-only">Search guilds</span><input name="q" defaultValue={params.q} placeholder="Guild name, game or Guild ID" className={FIELD} /></label>
            <label><span className="sr-only">Game</span>
              <Select name="game" defaultValue={params.game ?? ''} className={FIELD}>
                <option value="">All guild games</option>
                {guildGames.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}
              </Select>
            </label>
            <label><span className="sr-only">Competition mode</span>
              <Select name="mode" defaultValue={params.mode ?? ''} className={FIELD} disabled={!selected}>
                <option value="">{selected ? 'Any mode' : 'Mode (choose a game)'}</option>
                {selected?.modes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </Select>
            </label>
            <label><span className="sr-only">Guild age</span>
              <Select name="age" defaultValue={params.age ?? ''} className={FIELD}>{AGES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</Select>
            </label>
            <label><span className="sr-only">Country</span>
              <Select name="country" defaultValue={params.country ?? ''} className={FIELD}>
                <option value="">Any country</option>
                {(countries ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </label>
            <label><span className="sr-only">City or region</span><input name="city" defaultValue={params.city} placeholder="City or region" className={FIELD} /></label>
            <label><span className="sr-only">Sort</span>
              <Select name="sort" defaultValue={params.sort ?? 'ranking'} className={FIELD}>{SORTS.map((s) => <option key={s.value} value={s.value}>Sort: {s.label}</option>)}</Select>
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm text-white/85"><input type="checkbox" name="recruiting" value="true" defaultChecked={params.recruiting === 'true'} className="h-5 w-5" /> Recruiting now</label>
            <div className="flex gap-2 md:col-span-3 md:justify-end">
              <Link href="/experiences/gaming/guilds" className="inline-flex h-11 items-center rounded-full border border-white/20 px-4 text-sm">Clear</Link>
              <button className="h-11 rounded-full bg-zone-cyan px-6 text-sm font-bold text-zone-bg">Search</button>
            </div>
          </form>

          <p className="mt-4 text-sm text-white/60" aria-live="polite">{data ? `${data.total} verified guild${data.total === 1 ? '' : 's'}` : 'The directory could not be loaded. Try again in a moment.'}</p>
          {data?.items.length ? (
            <ul className="mt-3 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">{data.items.map((g) => <li key={g.slug}><GuildCard guild={g} /></li>)}</ul>
          ) : data ? (
            <div className="mt-3"><DarkEmpty title="No verified guilds match" body="Try fewer filters — or register your own guild if it is not listed yet." /></div>
          ) : null}
          {data && data.pages > 1 && (
            <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
              {page > 1 && <Link href={href({ page: String(page - 1) })} className="inline-flex h-11 items-center rounded-full border border-white/20 px-4 text-sm">← Previous</Link>}
              <span className="text-sm text-white/60">Page {page} of {data.pages}</span>
              {page < data.pages && <Link href={href({ page: String(page + 1) })} className="inline-flex h-11 items-center rounded-full border border-white/20 px-4 text-sm">Next →</Link>}
            </nav>
          )}
        </div>
      </div>
    </PublicShell>
  );
}
