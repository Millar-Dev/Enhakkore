'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { DEFAULT_SCORE_SPORTS, SCORE_SPORTS } from '@enhakkore/shared';
import { REALTIME_URL, api } from '@/lib/api';
import { BASE, Chips, Hero, Initials } from './LeaguesHub';
import { Crest, Loading, NotConnected, type Fixture } from './LiveSports';

/**
 * Real-time scores, like a live-score app: the page opens a live channel and
 * the server pushes every change (score, minute, status) as it happens; a
 * scored goal flashes and shows a short banner. If the live channel drops,
 * the page falls back to refreshing every 20 seconds.
 */

let shared: Socket | null = null;
export function sportsSocket() {
  shared ??= io(`${REALTIME_URL}/sports`, { path: '/realtime', transports: ['websocket', 'polling'] });
  return shared;
}

export interface LiveUpdate { sport: string; items: Fixture[]; changed: (number | string)[]; goals: { id: number | string; home: string; away: string; score: { home: number | null; away: number | null } }[]; ended: string[]; at: string }

/** Watches a live room; returns live items, changed ids (for the flash) and goal banners. */
export function useLiveRoom(room: string | null, load: () => Promise<Fixture[] | null>, opts: { merge?: boolean } = {}) {
  const merge = !!opts.merge;
  const [items, setItems] = useState<Fixture[] | null | undefined>(undefined);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [goal, setGoal] = useState<LiveUpdate['goals'][number] | null>(null);
  const [connected, setConnected] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const loader = useRef(load);
  loader.current = load;

  useEffect(() => {
    let live = true;
    void loader.current().then((r) => { if (live) { setItems(r); setUpdatedAt(new Date()); } });
    if (!room) return () => { live = false; };
    const s = sportsSocket();
    const join = () => { s.emit('watch', room); setConnected(true); };
    const onScores = (u: LiveUpdate) => {
      if (`live:${u.sport}` !== room) return;
      setUpdatedAt(new Date(u.at));
      setItems((cur) => {
        // A day's list keeps every game and takes the pushed changes; a live-only list is replaced.
        if (u.sport === 'local' || merge) {
          const map = new Map((cur ?? []).map((f) => [String(f.id), f]));
          for (const f of u.items) if (u.sport === 'local' || map.has(String(f.id))) map.set(String(f.id), f);
          return [...map.values()];
        }
        return u.items;
      });
      if (u.changed.length) {
        setFlash(new Set(u.changed.map(String)));
        setTimeout(() => setFlash(new Set()), 2500);
      }
      if (u.goals[0] && u.sport === 'football') { setGoal(u.goals[0]); setTimeout(() => setGoal(null), 6000); }
    };
    s.on('connect', join);
    s.on('disconnect', () => setConnected(false));
    s.on('scores', onScores);
    if (s.connected) join();
    // Fallback while the live channel is down.
    const poll = setInterval(() => { if (!s.connected) void loader.current().then((r) => { if (live && r) { setItems(r); setUpdatedAt(new Date()); } }); }, 20_000);
    return () => { live = false; clearInterval(poll); s.emit('unwatch', room); s.off('connect', join); s.off('scores', onScores); };
  }, [room, merge]);
  return { items, flash, goal, connected, updatedAt };
}

export function GoalBanner({ goal }: { goal: LiveUpdate['goals'][number] | null }) {
  if (!goal) return null;
  return (
    <div role="status" className="fixed inset-x-3 top-[calc(4.25rem+env(safe-area-inset-top))] z-[70] mx-auto max-w-md animate-[enh-fade_0.25s_ease-out] rounded-2xl bg-[#16a34a] px-4 py-3 text-white shadow-2xl">
      <p className="text-xs font-extrabold uppercase tracking-widest">⚽ Goal!</p>
      <p className="font-bold">{goal.home} {goal.score.home ?? 0} – {goal.score.away ?? 0} {goal.away}</p>
    </div>
  );
}

/** One live row: minute, teams, score; flashes when it changes; opens the match page. */
export function LiveRow({ f, flash, sport = 'football' }: { f: Fixture; flash: boolean; sport?: string }) {
  const href = f.localSlug ? `${BASE}/c/${f.localSlug}` : sport === 'football' ? `${BASE}/match/${f.id}` : `${BASE}/sport/${sport}`;
  const minute = f.live ? (sport !== 'football' ? (f.status === 'LIVE' ? 'Live' : f.status) : f.status === 'HT' ? 'HT' : f.minute ? `${f.minute}′` : f.status) : f.finished ? 'FT' : /^(PST|POSTPONED|CANC|CANCELLED|ABD|ABANDONED|SUSP|SUSPENDED|AWD|WO)$/i.test(f.status) ? (/^P/i.test(f.status) ? 'Postp.' : /^C/i.test(f.status) ? 'Canc.' : f.status.slice(0, 5)) : new Date(f.date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
  return (
    <li>
      <Link href={href} className={`flex items-center gap-3 px-3 py-2.5 transition-colors duration-700 ${flash ? 'bg-[#dcfce7]' : 'bg-white'}`} suppressHydrationWarning>
        <span className={`w-12 shrink-0 text-center text-[0.8rem] font-bold ${f.live ? 'text-[#E31C5F]' : 'text-[#717171]'}`}>{f.live && <span className="mr-0.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[#E31C5F] align-middle" />}{minute}</span>
        <span className="min-w-0 flex-1 space-y-1 text-[0.9rem]">
          <span className="flex items-center gap-2">{f.home.logo ? <Crest src={f.home.logo} size={20} /> : <Initials name={f.home.name} size={20} />}<span className="truncate">{f.home.name}</span></span>
          <span className="flex items-center gap-2">{f.away.logo ? <Crest src={f.away.logo} size={20} /> : <Initials name={f.away.name} size={20} />}<span className="truncate">{f.away.name}</span></span>
        </span>
        <span className={`w-7 shrink-0 space-y-1 text-right text-[0.98rem] font-extrabold tabular-nums ${f.live ? 'text-[#E31C5F]' : ''}`}><span className="block">{f.score.home ?? ''}</span><span className="block">{f.score.away ?? ''}</span></span>
      </Link>
    </li>
  );
}

/** Live matches grouped by competition, updating in real time. */
export function LiveBoard({ sport }: { sport: string }) {
  const load = useCallback(async () => {
    const path = sport === 'football' ? '/public/sports/live' : sport === 'local' ? '/public/sports/schedule?mode=fixtures&range=today' : `/public/sports/s/${sport}/live`;
    const r = await api.get<{ available?: boolean; items?: Fixture[]; reason?: string }>(path).catch(() => null);
    if (sport === 'local') return (r?.items ?? []).filter((f) => f.source === 'LOCAL');
    return r && r.available !== false ? r.items ?? [] : null;
  }, [sport]);
  const { items, flash, goal, connected, updatedAt } = useLiveRoom(`live:${sport}`, load);
  const groups = new Map<string, Fixture[]>();
  for (const f of items ?? []) groups.set(f.league.name, [...(groups.get(f.league.name) ?? []), f]);
  return (
    <div>
      <GoalBanner goal={goal} />
      <p className="mb-2 flex items-center gap-2 text-xs text-[#717171]" suppressHydrationWarning>
        <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-[#16a34a]' : 'bg-[#d97706]'}`} />{connected ? 'Live — updates arrive as they happen' : 'Reconnecting… refreshing every 20 seconds'}{updatedAt ? ` · ${updatedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}
      </p>
      {items === undefined ? <Loading /> : items === null ? <NotConnected reason={sport === 'football' ? undefined : 'Live scores for this sport need the live data service (and this sport in its plan).'} /> : !items.length ? (
        <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171] ring-1 ring-black/5">No live matches right now. This list updates by itself when games start.</p>
      ) : (
        <div className="space-y-3">{[...groups.entries()].map(([name, rows]) => (
          <section key={name} className="overflow-hidden rounded-2xl ring-1 ring-black/5">
            <header className="flex items-center gap-2 bg-[#f2f2f2] px-3 py-2 text-sm font-bold">{rows[0]!.league.logo ? <Crest src={rows[0]!.league.logo} size={18} /> : '🏆'}{name}</header>
            <ul className="divide-y divide-[#f0f0f0]">{rows.map((f) => <LiveRow key={String(f.id)} f={f} flash={flash.has(String(f.id))} sport={sport} />)}</ul>
          </section>
        ))}</div>
      )}
    </div>
  );
}

const SPORTS: [string, string][] = SCORE_SPORTS.map((x) => [x.key, `${x.emoji} ${x.label}`]);

/** Live now, across every sport. */
export function LiveNow({ initialSport = 'football' }: { initialSport?: string }) {
  const [sport, setSport] = useState(initialSport);
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Live Now" blurb="Scores update the moment they change." />
      <div className="mx-auto max-w-3xl px-4">
        <div className="pt-3"><Chips options={SPORTS} value={sport} onChange={setSport} /></div>
        <div className="mt-3"><LiveBoard key={sport} sport={sport} /></div>
      </div>
    </div>
  );
}

/** Another sport: live, today's games by day, and tables for followed leagues. */
export function SportPage({ sport, label }: { sport: string; label: string }) {
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(Date.now() + (i - 2) * 86_400_000 + 3 * 3600_000); return { value: d.toISOString().slice(0, 10), label: i === 2 ? 'Today' : i === 1 ? 'Yesterday' : i === 3 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }) }; });
  const [date, setDate] = useState(days[2]!.value);
  const [games, setGames] = useState<{ available: boolean; items?: Fixture[]; reason?: string } | null>(null);
  const [leagues, setLeagues] = useState<{ slug: string; name: string; id: number | null }[]>([]);
  const [league, setLeague] = useState('');
  const [table, setTable] = useState<{ available: boolean; groups?: { name: string; rows: { rank: number; team: { id: number; name: string; logo: string }; played: number; won: number; lost: number; points: number | null }[] }[] } | null>(null);
  useEffect(() => { void api.get<{ available: boolean; items?: typeof leagues }>(`/public/sports/s/${sport}/leagues`).then((r) => { setLeagues(r.items ?? []); setLeague(r.items?.[0]?.slug ?? ''); }).catch(() => undefined); }, [sport]);
  useEffect(() => { setGames(null); void api.get<typeof games>(`/public/sports/s/${sport}/games?date=${date}&all=1`).then(setGames).catch(() => setGames({ available: false, reason: 'The service did not answer.' })); }, [sport, date]);
  useEffect(() => { if (!league) return; setTable(null); void api.get<NonNullable<typeof table>>(`/public/sports/s/${sport}/standings/${league}`).then(setTable).catch(() => setTable({ available: false })); }, [sport, league]);
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title={label} blurb="Live scores, games and tables." />
      <div className="mx-auto max-w-3xl px-4">
        <h2 className="mt-5 text-[1.15rem] font-extrabold">Live now</h2>
        <div className="mt-2"><LiveBoard sport={sport} /></div>
        <h2 className="mt-6 text-[1.15rem] font-extrabold">Games</h2>
        <div className="no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4">{days.map((d) => <button key={d.value} type="button" aria-pressed={date === d.value} onClick={() => setDate(d.value)} className={`inline-flex h-10 shrink-0 items-center rounded-full px-3 text-[0.8rem] font-semibold ${date === d.value ? 'bg-[#16a34a] text-white' : 'bg-white ring-1 ring-black/5'}`}>{d.label}</button>)}</div>
        <div className="mt-3">{!games ? <Loading /> : !games.available ? <NotConnected reason={games.reason} /> : games.items?.length ? <ul className="divide-y divide-[#f0f0f0] overflow-hidden rounded-2xl ring-1 ring-black/5">{games.items.map((f) => <LiveRow key={String(f.id)} f={f} flash={false} sport={sport} />)}</ul> : <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">No games on this day.</p>}</div>
        {leagues.length > 0 && (
          <>
            <h2 className="mt-6 text-[1.15rem] font-extrabold">Standings</h2>
            <div className="mt-2"><Chips options={leagues.map((l) => [l.slug, l.name] as [string, string])} value={league} onChange={setLeague} /></div>
            <div className="mt-3">{!table ? <Loading /> : !table.available || !table.groups?.length ? <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">No table available.</p> : table.groups.map((g) => (
              <div key={g.name} className="mb-3 overflow-x-auto rounded-2xl bg-white ring-1 ring-black/5"><table className="w-full min-w-[20rem] text-left text-[0.85rem]"><caption className="bg-[#f7f7f7] px-3 py-2 text-left text-sm font-bold">{g.name}</caption><thead className="text-xs text-[#717171]"><tr><th className="px-2 py-1">#</th><th>Team</th><th className="text-center">P</th><th className="text-center">W</th><th className="text-center">L</th><th className="px-2 text-center">Pts</th></tr></thead><tbody className="divide-y divide-[#f0f0f0]">{g.rows.map((r) => <tr key={r.team.id}><td className="px-2 py-2 text-[#717171]">{r.rank}</td><td className="flex items-center gap-2 py-2 font-semibold"><Crest src={r.team.logo} size={18} />{r.team.name}</td><td className="text-center">{r.played}</td><td className="text-center">{r.won}</td><td className="text-center">{r.lost}</td><td className="px-2 text-center font-bold">{r.points ?? "–"}</td></tr>)}</tbody></table></div>
            ))}</div>
          </>
        )}
      </div>
    </div>
  );
}

interface MatchData {
  fixture: Fixture;
  events: { minute: number; extra: number | null; teamId: number; team: string; player: string | null; assist: string | null; type: string; detail: string }[];
  lineups: { teamId: number; team: string; logo: string; formation: string | null; coach: string | null; startXI: { name: string; number: number | null; pos: string | null }[]; substitutes: { name: string; number: number | null; pos: string | null }[] }[];
  statistics: { teamId: number; team: string; items: { type: string; value: number | string | null }[] }[];
}

/** One football match, Flashscore-style, updating live: score, minute, timeline, statistics, lineups. */
export function MatchCentre({ id }: { id: string }) {
  const [d, setD] = useState<MatchData | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'summary' | 'stats' | 'lineups'>('summary');
  const [flash, setFlash] = useState(false);
  const prev = useRef('');
  useEffect(() => {
    let live = true;
    const apply = (m: MatchData) => {
      const key = `${m.fixture.score.home}-${m.fixture.score.away}`;
      if (prev.current && prev.current !== key) { setFlash(true); setTimeout(() => setFlash(false), 2500); }
      prev.current = key;
      setD(m);
    };
    void api.get<MatchData & { available: boolean; reason?: string }>(`/public/sports/match/${id}`).then((r) => { if (!live) return; if (r.available === false) setError(r.reason ?? 'Not available.'); else apply(r); }).catch(() => setError('The match could not be loaded.'));
    const s = sportsSocket();
    const room = `match:football:${id}`;
    const join = () => s.emit('watch', room);
    s.on('connect', join);
    s.on('match', apply);
    if (s.connected) join();
    const poll = setInterval(() => { if (!s.connected) void api.get<MatchData>(`/public/sports/match/${id}`).then(apply).catch(() => undefined); }, 20_000);
    return () => { live = false; clearInterval(poll); s.emit('unwatch', room); s.off('connect', join); s.off('match', apply); };
  }, [id]);
  if (error) return <div className="px-4 pt-24"><NotConnected reason={error} /></div>;
  if (!d) return <div className="px-4 pt-24"><Loading /></div>;
  const f = d.fixture;
  const icon = (e: MatchData['events'][number]) => (e.type === 'Goal' ? (e.detail === 'Own Goal' ? '⚽ (og)' : e.detail === 'Penalty' ? '⚽ (pen)' : e.detail === 'Missed Penalty' ? '❌ pen' : '⚽') : e.type === 'Card' ? (e.detail.includes('Red') ? '🟥' : '🟨') : e.type === 'subst' ? '🔄' : e.type === 'Var' ? '📺' : '•');
  const homeId = f.home.id;
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <section className="relative overflow-hidden bg-[#06210f] px-4 pb-5 pt-[calc(4.25rem+env(safe-area-inset-top))] text-white">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_120%,#1f8f3a_0%,transparent_60%),linear-gradient(180deg,#0b1d12,#0c3a1b)]" />
        <div className="relative mx-auto max-w-3xl text-center">
          <Link href={f.league.slug ? `${BASE}/${f.league.slug}` : `${BASE}/fixtures`} className="text-xs font-semibold text-white/80">{f.league.name}{f.league.round ? ` · ${f.league.round}` : ''}</Link>
          <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <Link href={`${BASE}/team/${f.home.id}`} className="flex flex-col items-center gap-2"><span className="rounded-2xl bg-white p-2"><Crest src={f.home.logo} size={48} /></span><span className="text-sm font-bold">{f.home.name}</span></Link>
            <div>
              {f.live || f.finished || f.score.home != null ? <p className={`text-[2.4rem] font-extrabold tabular-nums transition-colors duration-700 ${flash ? 'text-[#4ade80]' : ''}`}>{f.score.home ?? 0} – {f.score.away ?? 0}</p> : <p className="text-[2rem] font-extrabold tracking-wider text-white/90">VS</p>}
              <p className={`text-sm font-bold ${f.live ? 'text-[#ff6b8a]' : 'text-white/80'}`} suppressHydrationWarning>{f.live ? `● ${f.status === 'HT' ? 'Half-time' : `${f.minute ?? ''}′`}` : f.finished ? 'Full-time' : new Date(f.date).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' })}</p>
            </div>
            <Link href={`${BASE}/team/${f.away.id}`} className="flex flex-col items-center gap-2"><span className="rounded-2xl bg-white p-2"><Crest src={f.away.logo} size={48} /></span><span className="text-sm font-bold">{f.away.name}</span></Link>
          </div>
          {f.venue && <p className="mt-2 text-xs text-white/70">📍 {f.venue}</p>}
        </div>
      </section>
      <div className="mx-auto max-w-3xl px-4">
        <div className="pt-3"><Chips options={[['summary', 'Summary'], ['stats', 'Statistics'], ['lineups', 'Lineups']]} value={tab} onChange={setTab} /></div>
        {tab === 'summary' && (d.events.length ? (
          <ul className="mt-3 divide-y divide-[#f0f0f0] overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">{d.events.map((e, i) => (
            <li key={i} className={`flex items-center gap-2 px-3 py-2.5 text-sm ${e.teamId === homeId ? '' : 'flex-row-reverse text-right'}`}>
              <span className="w-10 shrink-0 text-center font-bold text-[#717171]">{e.minute}{e.extra ? `+${e.extra}` : ''}′</span>
              <span aria-hidden className="shrink-0">{icon(e)}</span>
              <span className="min-w-0 flex-1"><span className="font-semibold">{e.player ?? ''}</span>{e.assist ? <span className="text-[#717171]"> {e.type === 'subst' ? '↔' : '(' } {e.assist}{e.type === 'subst' ? '' : ')'}</span> : null}</span>
            </li>
          ))}</ul>
        ) : <p className="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">{f.live || f.finished ? 'No goals, cards or substitutions yet.' : 'The match has not started.'}</p>)}
        {tab === 'stats' && (d.statistics.length === 2 ? (
          <ul className="mt-3 space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">{d.statistics[0]!.items.map((it, i) => {
            const a = it.value ?? 0; const b = d.statistics[1]!.items[i]?.value ?? 0;
            const na = parseFloat(String(a)) || 0; const nb = parseFloat(String(b)) || 0; const tot = na + nb || 1;
            return <li key={it.type}><div className="flex justify-between text-sm font-bold"><span>{String(a)}</span><span className="text-xs font-semibold text-[#717171]">{it.type}</span><span>{String(b)}</span></div><div className="mt-1 flex h-1.5 gap-1"><span className="rounded-full bg-[#16a34a]" style={{ width: `${(na / tot) * 100}%` }} /><span className="rounded-full bg-[#9ca3af]" style={{ width: `${(nb / tot) * 100}%` }} /></div></li>;
          })}</ul>
        ) : <p className="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">Statistics appear once the match is under way.</p>)}
        {tab === 'lineups' && (d.lineups.length ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">{d.lineups.map((l) => (
            <section key={l.teamId} className="rounded-2xl bg-white p-3 ring-1 ring-black/5">
              <h3 className="flex items-center gap-2 font-bold"><Crest src={l.logo} size={20} />{l.team} {l.formation && <span className="text-xs font-semibold text-[#717171]">{l.formation}</span>}</h3>
              <ul className="mt-2 space-y-1 text-sm">{l.startXI.map((p, i) => <li key={i} className="flex gap-2"><span className="w-6 text-right font-bold text-[#717171]">{p.number ?? ''}</span>{p.name}<span className="text-xs text-[#717171]">{p.pos ?? ''}</span></li>)}</ul>
              {l.substitutes.length > 0 && <><p className="mt-3 text-xs font-bold uppercase text-[#717171]">Substitutes</p><ul className="mt-1 space-y-1 text-sm text-[#484848]">{l.substitutes.map((p, i) => <li key={i} className="flex gap-2"><span className="w-6 text-right">{p.number ?? ''}</span>{p.name}</li>)}</ul></>}
              {l.coach && <p className="mt-2 text-xs text-[#717171]">Coach: {l.coach}</p>}
            </section>
          ))}</div>
        ) : <p className="mt-3 rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">Lineups are published about an hour before kick-off.</p>)}
        <p className="mt-4 text-center text-xs text-[#717171]">Updates arrive by themselves while this page is open.</p>
      </div>
    </div>
  );
}

const PICK_KEY = 'enh.scoreSports';
function readPicked(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PICK_KEY) ?? 'null') as unknown;
    if (Array.isArray(v)) { const ok = v.filter((k): k is string => typeof k === 'string' && SCORE_SPORTS.some((x) => x.key === k)); if (ok.length) return ok; }
  } catch { /* storage blocked: defaults */ }
  return [...DEFAULT_SCORE_SPORTS];
}
function savePicked(keys: string[]) {
  try { localStorage.setItem(PICK_KEY, JSON.stringify(keys)); } catch { /* not kept on this device */ }
}

/** Choose the sports shown on the scores board (kept on this device). */
function SportPicker({ picked, available, onSave, onClose }: { picked: string[]; available: Set<string>; onSave: (keys: string[]) => void; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>(picked);
  const toggle = (k: string) => setSel((cur) => (cur.includes(k) ? (cur.length > 1 ? cur.filter((x) => x !== k) : cur) : [...cur, k]));
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Choose your sports" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-3xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#ddd] sm:hidden" />
        <h3 className="text-lg font-extrabold">Your sports</h3>
        <p className="mt-0.5 text-sm text-[#717171]">Pick the sports you want scores for. You can change this any time.</p>
        <ul className="mt-3 grid grid-cols-2 gap-2">
          {SCORE_SPORTS.filter((x) => available.has(x.key)).map((x) => {
            const on = sel.includes(x.key);
            return (
              <li key={x.key}>
                <button type="button" aria-pressed={on} onClick={() => toggle(x.key)} className={`flex h-14 w-full items-center gap-2 rounded-2xl px-3 text-left text-sm font-bold ring-1 transition ${on ? 'bg-[#e9f9ee] text-[#14532d] ring-[#16a34a]' : 'bg-white text-[#222] ring-black/10'}`}>
                  <span aria-hidden className="text-xl">{x.emoji}</span><span className="min-w-0 flex-1 leading-tight">{x.label}</span>
                  <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full text-[0.7rem] ${on ? 'bg-[#16a34a] text-white' : 'ring-1 ring-black/20'}`}>{on ? '✓' : ''}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onClose} className="h-12 flex-1 rounded-full bg-[#f2f2f2] text-sm font-bold">Cancel</button>
          <button type="button" onClick={() => onSave(SCORE_SPORTS.map((x) => x.key).filter((k) => sel.includes(k)))} className="h-12 flex-1 rounded-full bg-[#16a34a] text-sm font-bold text-white">Save</button>
        </div>
      </div>
    </div>
  );
}

/**
 * The scores board, like a live-score app: the sports someone picked as tabs
 * (one sport at a time, so games never mix), a day strip, All / Live /
 * Finished / Scheduled, and Top leagues or every league. Games are grouped by
 * league (the biggest first), live games first in each. Today's list updates
 * in real time.
 */
export function ScoresBoard() {
  const days = Array.from({ length: 15 }, (_, i) => {
    const d = new Date(Date.now() + 3 * 3600_000 + (i - 7) * 86_400_000);
    return { value: d.toISOString().slice(0, 10), label: i === 7 ? 'Today' : i === 6 ? 'Yesterday' : i === 8 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) };
  });
  const today = days[7]!.value;
  const [picked, setPicked] = useState<string[]>([...DEFAULT_SCORE_SPORTS]);
  const [available, setAvailable] = useState<Set<string>>(new Set(SCORE_SPORTS.map((x) => x.key)));
  const [sport, setSport] = useState<string>(DEFAULT_SCORE_SPORTS[0]!);
  const [picking, setPicking] = useState(false);
  const [date, setDate] = useState(today);
  const [filter, setFilter] = useState<'all' | 'live' | 'finished' | 'scheduled'>('all');
  const [scope, setScope] = useState<'top' | 'all'>('top');
  const [reason, setReason] = useState<string | undefined>();
  useEffect(() => { const p = readPicked(); setPicked(p); setSport(p[0]!); }, []);
  useEffect(() => {
    void api.get<{ items?: { key: string }[] }>('/public/sports/sports').then((r) => {
      if (!r.items?.length) return;
      const ok = new Set(r.items.map((x) => x.key));
      setAvailable(ok);
      setPicked((cur) => { const next = cur.filter((k) => ok.has(k)); return next.length ? next : ['football']; });
    }).catch(() => undefined);
  }, []);
  useEffect(() => { if (!picked.includes(sport)) setSport(picked[0] ?? 'football'); }, [picked, sport]);
  const load = useCallback(async () => {
    const path = sport === 'football' ? `/public/sports/fixtures?date=${date}&all=1` : `/public/sports/s/${sport}/games?date=${date}&all=1`;
    const r = await api.get<{ available?: boolean; items?: Fixture[]; reason?: string }>(path).catch(() => null);
    if (!r || r.available === false) { setReason(r?.reason); return null; }
    return r.items ?? [];
  }, [sport, date]);
  const { items, flash, goal, connected } = useLiveRoom(date === today ? `live:${sport}` : null, load, { merge: true });
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => { stripRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, []);
  const all = items ?? [];
  const top = all.filter((f) => f.league.slug);
  // No game in the top leagues that day: show every league rather than an empty board.
  const useAll = scope === 'all' || !top.length;
  const pool = useAll ? all : top;
  const shown = pool.filter((f) => (filter === 'live' ? f.live : filter === 'finished' ? f.finished : filter === 'scheduled' ? !f.live && !f.finished : true));
  const groups = new Map<string, Fixture[]>();
  for (const f of [...shown].sort((a, b) => (a.league.rank ?? 1000) - (b.league.rank ?? 1000) || a.league.name.localeCompare(b.league.name))) {
    const key = `${f.league.id}|${f.league.name}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  for (const [k, rows] of groups) groups.set(k, rows.sort((a, b) => Number(b.live) - Number(a.live) || a.date.localeCompare(b.date)));
  const liveCount = pool.filter((f) => f.live).length;
  const meta = SCORE_SPORTS.find((x) => x.key === sport);
  const choose = (keys: string[]) => { setPicked(keys); savePicked(keys); setPicking(false); if (!keys.includes(sport)) setSport(keys[0]!); };
  return (
    <div>
      {sport === 'football' && <GoalBanner goal={goal} />}
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1" role="tablist" aria-label="Sports">
        {picked.map((k) => {
          const x = SCORE_SPORTS.find((s) => s.key === k)!;
          return <button key={k} type="button" role="tab" aria-selected={sport === k} onClick={() => { setSport(k); setFilter('all'); }} className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.82rem] font-semibold shadow-sm ${sport === k ? 'bg-[#16a34a] text-white' : 'bg-white text-[#222] ring-1 ring-black/5'}`}><span aria-hidden>{x.emoji}</span>{x.label}</button>;
        })}
        <button type="button" onClick={() => setPicking(true)} className="inline-flex h-10 shrink-0 items-center gap-1 rounded-full bg-white px-3.5 text-[0.82rem] font-bold text-[#16a34a] shadow-sm ring-1 ring-[#16a34a]/40">＋ Sports</button>
      </div>
      <div ref={stripRef} className="no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 py-1">{days.map((d) => <button key={d.value} type="button" aria-pressed={date === d.value} onClick={() => setDate(d.value)} className={`inline-flex h-10 shrink-0 items-center rounded-full px-3 text-[0.8rem] font-semibold ${date === d.value ? 'bg-[#222] text-white' : 'bg-white ring-1 ring-black/5'}`} suppressHydrationWarning>{d.label}</button>)}</div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {(['all', 'live', 'finished', 'scheduled'] as const).map((k) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`inline-flex h-9 items-center gap-1 rounded-full px-3 text-xs font-bold ${filter === k ? 'bg-[#222] text-white' : 'bg-[#ececec] text-[#222]'}`}>{k === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-[#E31C5F]" />}{{ all: 'All', live: `Live${liveCount ? ` (${liveCount})` : ''}`, finished: 'Finished', scheduled: 'Scheduled' }[k]}</button>)}
        <span className="ml-auto inline-flex rounded-full bg-[#ececec] p-0.5 text-xs font-bold">
          {(['top', 'all'] as const).map((k) => <button key={k} type="button" aria-pressed={scope === k} onClick={() => setScope(k)} className={`h-8 rounded-full px-3 ${scope === k ? 'bg-white shadow-sm' : 'text-[#555]'}`}>{k === 'top' ? 'Top leagues' : 'All leagues'}</button>)}
        </span>
      </div>
      {date === today && items && <p className="mt-2 flex items-center gap-2 text-xs text-[#717171]"><span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-[#16a34a]' : 'bg-[#d97706]'}`} />{connected ? 'Live — scores update by themselves' : 'Reconnecting… refreshing every 20 seconds'}</p>}
      {scope === 'top' && items && all.length > 0 && !top.length && <p className="mt-2 text-xs text-[#717171]">No games in the top leagues on this day — showing every league.</p>}
      <div className="mt-3">
        {items === undefined ? <Loading /> : items === null ? <NotConnected reason={reason} /> : !shown.length ? (
          <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171] ring-1 ring-black/5">{filter === 'live' ? `No live ${meta?.label.toLowerCase() ?? ''} games right now. This list updates by itself when games start.` : `No ${meta?.label.toLowerCase() ?? ''} games on this day.`}</p>
        ) : (
          <div className="space-y-3">{[...groups.entries()].map(([key, rows]) => {
            const l = rows[0]!.league;
            const head = <>{l.logo ? <Crest src={l.logo} size={18} /> : <span aria-hidden>{meta?.emoji ?? '🏆'}</span>}<span className="min-w-0 flex-1 truncate">{l.name}</span>{rows.some((f) => f.live) && <span className="rounded-full bg-[#fde8ee] px-2 py-0.5 text-[0.65rem] font-extrabold text-[#E31C5F]">LIVE</span>}</>;
            return (
              <section key={key} className="overflow-hidden rounded-2xl ring-1 ring-black/5">
                {sport === 'football' && l.slug ? <Link href={`${BASE}/${l.slug}`} className="flex items-center gap-2 bg-[#f2f2f2] px-3 py-2 text-sm font-bold">{head}<span aria-hidden className="text-[#717171]">›</span></Link> : <header className="flex items-center gap-2 bg-[#f2f2f2] px-3 py-2 text-sm font-bold">{head}</header>}
                <ul className="divide-y divide-[#f0f0f0]">{rows.map((f) => <LiveRow key={String(f.id)} f={f} flash={flash.has(String(f.id))} sport={sport} />)}</ul>
              </section>
            );
          })}</div>
        )}
      </div>
      {picking && <SportPicker picked={picked} available={available} onSave={choose} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** Kept for older links: the scores board. */
export const MatchesByDay = ScoresBoard;
