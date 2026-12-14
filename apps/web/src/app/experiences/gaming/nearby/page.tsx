'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { PublicShell } from '@/components/layout/PublicShell';
import { DarkEmpty, FIELD, GHOST_BTN, GOLD_BTN, GuildCard, HUB_BG, type GuildCardData } from '@/components/gaming/HubUI';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';

type Tab = 'players' | 'guilds' | 'sessions' | 'events';
interface Player { id: string; name: string; username: string | null; avatarUrl: string | null; city: string | null; distance: string; games: { name: string; slug: string; gameUsername: string | null }[] }
interface Item { slug: string; title: string; game?: string; startsAt: string; location: string | null; href: string }

/**
 * Nearby Finder. Opt-in: players appear only after switching on nearby
 * gaming and sharing an approximate position (rounded to about 500 m, kept two
 * hours). Others see a distance band and a city — never a position.
 */
export default function NearbyPage() {
  const { status } = useSession();
  const [tab, setTab] = useState<Tab>('players');
  const [game, setGame] = useState('');
  const [games, setGames] = useState<{ slug: string; name: string }[]>([]);
  const [data, setData] = useState<{ items: (Player | GuildCardData | Item)[]; needs?: string } | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    setData(null);
    void api.get<{ items: (Player | GuildCardData | Item)[]; needs?: string }>(`/gaming/nearby?tab=${tab}${game ? `&game=${game}` : ''}`).then(setData).catch((e) => setData({ items: [], needs: e instanceof ApiError ? e.message : 'error' }));
  }, [tab, game]);
  useEffect(() => { void api.get<{ items: { slug: string; name: string }[] }>('/public/gaming/games').then((r) => setGames(r.items)).catch(() => undefined); }, []);
  useEffect(() => { if (status === 'authenticated') load(); }, [status, load]);

  const optIn = async () => { try { await api.put('/social/me', { nearbyGaming: true }); load(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Could not switch it on.'); } };
  const share = () => {
    if (!navigator.geolocation) return setMsg('This browser cannot share a location. Set your city in your profile instead.');
    setMsg('Finding your approximate position…');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try { const r = await api.post<{ ok: boolean; reason?: string }>('/social/location', { lat: pos.coords.latitude, lng: pos.coords.longitude }); setMsg(r.ok === false && r.reason ? r.reason : 'Approximate position shared for two hours.'); load(); } catch { setMsg('Could not share it.'); }
    }, () => setMsg('Location permission was not given. You can still browse guilds, sessions and events in your city.'), { enableHighAccuracy: false, timeout: 15_000, maximumAge: 300_000 });
  };

  return (
    <PublicShell>
      <div className={`${HUB_BG} min-h-[70vh] text-white`}>
        <div className="shell max-w-4xl py-6 md:py-10">
          <Link href="/experiences/gaming" className="text-xs font-semibold text-white/70 hover:text-white">← Gaming Hub</Link>
          <h1 className="mt-1 font-display text-[clamp(1.9rem,7vw,3rem)] uppercase leading-none tracking-wide">Nearby</h1>
          <p className="mt-2 text-sm text-white/70">Players, guilds, gaming sessions and events around you. Only players in your own age group who chose to appear are shown, with a distance band — never an exact location.</p>
          {status !== 'authenticated' ? (
            <div className="mt-5"><DarkEmpty title="Sign in to find players near you" action={<Link href="/signin?next=/experiences/gaming/nearby" className={GOLD_BTN}>Sign in</Link>} /></div>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap gap-2" role="tablist">
                {(['players', 'guilds', 'sessions', 'events'] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`inline-flex h-10 items-center rounded-full px-4 text-sm font-bold ${tab === t ? 'bg-zone-cyan text-zone-bg' : 'bg-white/10'}`}>{{ players: 'Players', guilds: 'Guilds', sessions: 'Gaming Sessions', events: 'Events' }[t]}</button>)}
                <Select value={game} onChange={(e) => setGame(e.target.value)} aria-label="Game" className={`${FIELD} w-auto`}><option value="">All games</option>{games.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}</Select>
              </div>
              {msg && <p role="status" className="mt-3 text-sm text-zone-cyan">{msg}</p>}
              <div className="mt-5">
                {!data ? <p className="text-sm text-white/70">Looking…</p> : data.needs === 'opt_in' ? (
                  <DarkEmpty title="You are not visible to nearby players" body="Switch on nearby gaming to see players near you — they will be able to see you too (distance band and city only). You can switch it off any time in Settings." action={<button type="button" onClick={() => void optIn()} className={GOLD_BTN}>Switch on nearby gaming</button>} />
                ) : data.needs === 'location' ? (
                  <DarkEmpty title="Share your approximate position" body="It is rounded to an area of about 500 m (1.5 km for under-16s) and forgotten after two hours." action={<button type="button" onClick={share} className={GOLD_BTN}>Share approximate position</button>} />
                ) : data.needs === 'visible' ? (
                  <DarkEmpty title="Your profile is hidden" body="Nearby players is mutual: you only see players who can also see you. Make your profile visible to members in your privacy settings to use it." action={<Link href="/account/profile" className={GHOST_BTN}>Open profile</Link>} />
                ) : data.needs === 'adult' || data.needs === 'birthday' ? (
                  <DarkEmpty title={data.needs === 'birthday' ? 'Add your date of birth first' : 'Nearby players is not available'} body={data.needs === 'birthday' ? 'Nearby players only shows people in your own age group (under 16, or 16 and over), so it needs your date of birth. Add it in your profile.' : 'You can still join guilds, sessions and tournaments.'} action={data.needs === 'birthday' ? <Link href="/account/profile" className={GHOST_BTN}>Open profile</Link> : undefined} />
                ) : data.needs === 'city' ? (
                  <DarkEmpty title="Add your city" body="Guilds, sessions and events are matched to the city in your profile." action={<Link href="/account/profile" className={GHOST_BTN}>Open profile</Link>} />
                ) : !data.items.length ? (
                  <DarkEmpty title={tab === 'players' ? 'No players nearby right now' : `No ${tab} in your city yet`} body={tab === 'players' ? 'Only players who switched on nearby gaming and shared a recent position appear.' : 'Try another game, or check back later.'} />
                ) : tab === 'players' ? (
                  <ul className="grid gap-2 sm:grid-cols-2">{(data.items as Player[]).map((p) => (
                    <li key={p.id} className="zone-card flex items-center gap-3 p-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="h-12 w-12 rounded-full object-cover" /> : <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/10 font-bold">{p.name.slice(0, 1)}</span>}
                      <span className="min-w-0 flex-1"><span className="block font-bold">{p.username ? `@${p.username}` : p.name}</span><span className="block text-xs text-white/70">{p.distance}{p.city ? ` · ${p.city}` : ''}</span><span className="block truncate text-xs text-zone-cyan">{p.games.map((g) => g.name).join(' · ')}</span></span>
                      <Link href={`/experiences/gaming/match-finder${p.games[0] ? `?game=${p.games[0].slug}` : ''}`} className="rounded-full bg-zone-cyan px-3 py-2 text-xs font-bold text-zone-bg">Challenge</Link>
                    </li>
                  ))}</ul>
                ) : tab === 'guilds' ? (
                  <div className="grid gap-3 sm:grid-cols-2">{(data.items as GuildCardData[]).map((g) => <GuildCard key={g.slug} guild={g} />)}</div>
                ) : (
                  <ul className="grid gap-2">{(data.items as Item[]).map((x) => <li key={x.slug}><Link href={x.href} className="zone-card block p-3"><span className="block font-bold">{x.title}</span><span className="block text-xs text-white/70">{new Date(x.startsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}{x.location ? ` · ${x.location}` : ''}{x.game ? ` · ${x.game}` : ''}</span></Link></li>)}</ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </PublicShell>
  );
}
