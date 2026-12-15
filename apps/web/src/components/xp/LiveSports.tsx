'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { FilterDropdown, type Option } from './Directory';

/**
 * Teams & Clubs — live sporting information: live scores, fixtures, results,
 * standings, leagues, competitions and teams, from the live sports data
 * provider. Nothing is invented: when the provider is not connected or does
 * not answer, the screen says so. No communities here.
 */

export interface League { slug: string; name: string; shortName: string | null; level: string; country: string | null; logo: string | null }
export interface Fixture { source?: 'PROVIDER' | 'LOCAL'; localSlug?: string; matchId?: string; id: number | string; date: string; status: string; statusText: string; minute: number | null; live: boolean; finished: boolean; league: { id: number; name: string; logo: string; slug: string | null; round: string | null; rank?: number }; home: { id: number; name: string; logo: string }; away: { id: number; name: string; logo: string }; score: { home: number | string | null; away: number | string | null }; venue: string | null; sport?: string }
export interface StandingRow { rank: number; team: { id: number; name: string; logo: string }; played: number; won: number; drawn: number; lost: number; goalDifference: number; points: number; form: string | null }
type Unavailable = { available: false; reason?: string; connected?: boolean };

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' });
const ymd = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

export function NotConnected({ reason }: { reason?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-ds-line bg-ds-surface-sunken p-6 text-center">
      <p className="text-2xl" aria-hidden>📡</p>
      <p className="mt-1 font-bold">Live scores aren’t available right now</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-ds-ink-muted">{reason ?? 'The live sports data service is not connected yet.'} No scores or fixtures are shown until real data is available.</p>
    </div>
  );
}

export function Crest({ src, size = 22 }: { src: string | null | undefined; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" width={size} height={size} className="shrink-0 object-contain" style={{ width: size, height: size }} /> : <span className="inline-block shrink-0 rounded-full bg-ds-surface-sunken" style={{ width: size, height: size }} />;
}

/** One match row, Flashscore-style: time or minute, teams, score. */
export function MatchRow({ f }: { f: Fixture }) {
  const state = f.live ? <span className="font-bold text-ds-primary-strong">{f.status === 'HT' ? 'HT' : `${f.minute ?? ''}′`}</span> : f.finished ? <span className="text-ds-ink-muted">FT</span> : ['PST', 'CANC', 'ABD'].includes(f.status) ? <span className="text-ds-ink-muted">{f.status}</span> : <span className="text-ds-ink">{time(f.date)}</span>;
  const href = f.localSlug ? `/experiences/sports/clubs/c/${f.localSlug}` : `/experiences/sports/clubs/match/${f.id}`;
  const homeWon = f.finished && (f.score.home ?? 0) > (f.score.away ?? 0);
  const awayWon = f.finished && (f.score.away ?? 0) > (f.score.home ?? 0);
  // The whole row opens the match: score, head-to-head, previous games, lineups and the table.
  return (
    <li>
      <Link href={href} aria-label={`${f.home.name} vs ${f.away.name}: match details`} data-testid="match-row" className="flex items-center gap-3 px-3 py-2.5 active:bg-ds-surface-sunken">
        <span className="w-12 shrink-0 text-center text-[0.78rem]">{state}</span>
        <span className="min-w-0 flex-1 space-y-1 text-[0.9rem]">
          <span className={`flex items-center gap-2 ${homeWon ? 'font-bold' : ''}`}><Crest src={f.home.logo} /><span className="truncate">{f.home.name}</span></span>
          <span className={`flex items-center gap-2 ${awayWon ? 'font-bold' : ''}`}><Crest src={f.away.logo} /><span className="truncate">{f.away.name}</span></span>
        </span>
        <span className={`flex min-h-10 w-8 shrink-0 flex-col justify-center space-y-1 text-right text-[0.95rem] font-bold ${f.live ? 'text-ds-primary-strong' : ''}`}><span className="block">{f.score.home ?? ''}</span><span className="block">{f.score.away ?? '›'}</span></span>
      </Link>
    </li>
  );
}

/** Matches grouped by competition. */
export function MatchList({ items, empty }: { items: Fixture[]; empty: string }) {
  const groups = useMemo(() => {
    const m = new Map<string, { league: Fixture['league']; rows: Fixture[] }>();
    for (const f of items) { const k = String(f.league.id); const g = m.get(k) ?? { league: f.league, rows: [] }; g.rows.push(f); m.set(k, g); }
    return [...m.values()];
  }, [items]);
  if (!items.length) return <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">{empty}</p>;
  return (
    <div className="space-y-3">
      {groups.map((g) => (
        <section key={g.league.id} className="overflow-hidden rounded-2xl border border-ds-line bg-ds-surface-raised">
          <header className="flex items-center gap-2 bg-ds-surface-sunken px-3 py-2 text-sm font-bold">
            <Crest src={g.league.logo} size={18} />
            {g.league.slug ? <Link href={`/experiences/sports/clubs/${g.league.slug}`} className="truncate hover:underline">{g.league.name}</Link> : <span className="truncate">{g.league.name}</span>}
          </header>
          <ul className="divide-y divide-ds-line">{g.rows.map((f) => <MatchRow key={f.id} f={f} />)}</ul>
        </section>
      ))}
    </div>
  );
}

export function StandingsTable({ rows }: { rows: StandingRow[] }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-ds-line">
      <table className="w-full min-w-[22rem] text-left text-[0.85rem]">
        <thead className="bg-ds-surface-sunken text-xs text-ds-ink-muted"><tr><th className="px-2 py-2">#</th><th className="py-2">Team</th><th className="px-1 text-center">P</th><th className="px-1 text-center">W</th><th className="px-1 text-center">D</th><th className="px-1 text-center">L</th><th className="px-1 text-center">GD</th><th className="px-2 text-center">Pts</th></tr></thead>
        <tbody className="divide-y divide-ds-line">
          {rows.map((r) => (
            <tr key={r.team.id}>
              <td className="px-2 py-2 text-ds-ink-muted">{r.rank}</td>
              <td className="py-2"><Link href={`/experiences/sports/clubs/team/${r.team.id}`} className="flex items-center gap-2"><Crest src={r.team.logo} size={18} /><span className="max-w-[9rem] truncate font-semibold sm:max-w-none">{r.team.name}</span></Link></td>
              <td className="px-1 text-center">{r.played}</td><td className="px-1 text-center">{r.won}</td><td className="px-1 text-center">{r.drawn}</td><td className="px-1 text-center">{r.lost}</td>
              <td className="px-1 text-center">{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td><td className="px-2 text-center font-bold">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Tab = 'live' | 'fixtures' | 'standings' | 'leagues' | 'teams' | 'competitions';

/** The Teams & Clubs home: search, then Live · Fixtures · Standings · Leagues · Teams · Competitions. */
export function SportsCenter({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  const [tab, setTab] = useState<Tab>('live');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ leagues: League[]; teams: { id: number; name: string; logo: string; country: string }[] } | null>(null);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && ['live', 'fixtures', 'standings', 'leagues', 'teams', 'competitions'].includes(t)) setTab(t as Tab);
  }, []);
  useEffect(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 2) return setFound(null);
    const ls = leagues.filter((l) => `${l.name} ${l.shortName ?? ''}`.toLowerCase().includes(term));
    const timer = setTimeout(() => {
      if (!connected || term.length < 3) return setFound({ leagues: ls, teams: [] });
      void api.get<{ available: boolean; teams?: { id: number; name: string; logo: string; country: string }[] }>(`/public/sports/search?q=${encodeURIComponent(term)}`).then((r) => setFound({ leagues: ls, teams: r.teams ?? [] })).catch(() => setFound({ leagues: ls, teams: [] }));
    }, 300);
    return () => clearTimeout(timer);
  }, [q, leagues, connected]);
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `/experiences/sports/clubs?tab=${t}`); };
  const domestic = leagues.filter((l) => l.level === 'DOMESTIC');
  const continental = leagues.filter((l) => l.level !== 'DOMESTIC');
  return (
    <div className="mx-auto max-w-3xl px-4 pb-10 pt-3 text-ds-ink sm:px-6">
      <label className="flex h-12 items-center gap-2 rounded-full border border-ds-line bg-ds-surface-raised px-4 shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search league, team or competition" aria-label="Search league, team or competition" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-ds-ink-muted" />
      </label>
      {found ? (
        <div className="mt-4 space-y-4">
          {found.leagues.length > 0 && <LeagueList title="Leagues & competitions" items={found.leagues} />}
          {found.teams.length > 0 && (
            <section><h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">Teams</h2>
              <ul className="divide-y divide-ds-line rounded-2xl border border-ds-line">{found.teams.map((t) => <li key={t.id}><Link href={`/experiences/sports/clubs/team/${t.id}`} className="flex min-h-12 items-center gap-3 px-3 text-sm"><Crest src={t.logo} /><span className="flex-1 font-semibold">{t.name}</span><span className="text-xs text-ds-ink-muted">{t.country}</span></Link></li>)}</ul>
            </section>
          )}
          {!found.leagues.length && !found.teams.length && <p className="text-sm text-ds-ink-muted">{connected ? 'Nothing found. Type at least 3 letters for teams.' : 'No competition matches. Team search needs the live data service.'}</p>}
        </div>
      ) : (
        <>
          <div role="tablist" aria-label="Teams & Clubs" className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
            {(['live', 'fixtures', 'standings', 'leagues', 'teams', 'competitions'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go(t)} className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-bold ${tab === t ? 'bg-ds-ink text-ds-surface' : 'bg-ds-surface-sunken text-ds-ink'}`}>
                {t === 'live' && <span className={`h-2 w-2 rounded-full ${tab === t ? 'bg-ds-danger' : 'bg-ds-primary'}`} aria-hidden />}{{ live: 'Live', fixtures: 'Fixtures', standings: 'Standings', leagues: 'Leagues', teams: 'Teams', competitions: 'Competitions' }[t]}
              </button>
            ))}
          </div>
          <div className="mt-4">
            {tab === 'live' && <LiveTab />}
            {tab === 'fixtures' && <FixturesTab leagues={leagues} />}
            {tab === 'standings' && <StandingsTab leagues={domestic} />}
            {tab === 'leagues' && <LeagueList title="Leagues" items={domestic} />}
            {tab === 'competitions' && <LeagueList title="Competitions" items={continental} />}
            {tab === 'teams' && <TeamsTab leagues={leagues} />}
          </div>
          {!connected && tab !== 'leagues' && tab !== 'competitions' && <div className="mt-4"><NotConnected /></div>}
        </>
      )}
    </div>
  );
}

export function LeagueList({ title, items }: { title: string; items: League[] }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">{title}</h2>
      <ul className="divide-y divide-ds-line overflow-hidden rounded-2xl border border-ds-line bg-ds-surface-raised">
        {items.map((l) => (
          <li key={l.slug}>
            <Link href={`/experiences/sports/clubs/${l.slug}`} className="flex min-h-[3.25rem] items-center gap-3 px-3">
              {l.logo ? <Crest src={l.logo} size={26} /> : <span aria-hidden className="text-xl">🏆</span>}
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{l.name}</span><span className="block text-xs text-ds-ink-muted">{l.shortName ? `${l.shortName} · ` : ''}{l.level === 'DOMESTIC' ? 'League' : 'Continental competition'}</span></span>
              <span aria-hidden className="text-ds-ink-muted">›</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function useSports<T>(path: string | null, refreshSeconds = 0) {
  const [data, setData] = useState<(T & { available: true }) | Unavailable | null>(null);
  const load = useCallback(() => { if (path) void api.get<(T & { available: true }) | Unavailable>(path).then(setData).catch(() => setData({ available: false, reason: 'The live sports service did not answer.' })); }, [path]);
  useEffect(() => {
    setData(null);
    load();
    if (!refreshSeconds) return;
    const t = setInterval(load, refreshSeconds * 1000);
    return () => clearInterval(t);
  }, [load, refreshSeconds]);
  return data;
}

function LiveTab() {
  const d = useSports<{ items: Fixture[] }>('/public/sports/live', 60);
  if (!d) return <Loading />;
  if (!d.available) return d.connected === false ? null : <NotConnected reason={d.reason} />;
  return <><p className="mb-2 text-xs text-ds-ink-muted">Updates every minute.</p><MatchList items={d.items} empty="No live matches in the followed competitions right now." /></>;
}

export function FixturesTab({ leagues }: { leagues: League[] }) {
  const days = useMemo(() => Array.from({ length: 10 }, (_, i) => { const d = new Date(Date.now() + (i - 3) * 86_400_000); return { value: ymd(d), label: i === 3 ? 'Today' : i === 2 ? 'Yesterday' : i === 4 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }) }; }), []);
  const [date, setDate] = useState(days[3]!.value);
  const [league, setLeague] = useState('');
  const d = useSports<{ items: Fixture[] }>(`/public/sports/fixtures?date=${date}${league ? `&league=${league}` : ''}`, date === days[3]!.value ? 60 : 0);
  const options: Option[] = leagues.map((l) => ({ value: l.slug, label: l.shortName ? `${l.shortName} — ${l.name}` : l.name }));
  return (
    <div>
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 pb-2">
        {days.map((x) => <button key={x.value} type="button" aria-pressed={date === x.value} onClick={() => setDate(x.value)} className={`inline-flex h-10 shrink-0 items-center rounded-full px-3 text-[0.8rem] font-semibold ${date === x.value ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-sunken'}`}>{x.label}</button>)}
      </div>
      <div className="mb-3"><FilterDropdown label="Competition" value={league} options={options} onChange={setLeague} placeholder="Search competitions" wide /></div>
      {!d ? <Loading /> : !d.available ? (d.connected === false ? null : <NotConnected reason={d.reason} />) : <MatchList items={d.items} empty={`No matches ${league ? 'in this competition ' : ''}on ${dayLabel(`${date}T12:00:00Z`)}.`} />}
    </div>
  );
}

export function StandingsTab({ leagues }: { leagues: League[] }) {
  const [slug, setSlug] = useState(leagues.find((l) => l.slug === 'tanzania-premier-league')?.slug ?? leagues[0]?.slug ?? '');
  const d = useSports<{ groups: { name: string; rows: StandingRow[] }[] }>(slug ? `/public/sports/standings/${slug}` : null);
  return (
    <div>
      <div className="mb-3"><FilterDropdown label="League" value={slug} options={leagues.map((l) => ({ value: l.slug, label: l.name }))} onChange={(v) => v && setSlug(v)} placeholder="Search leagues" wide /></div>
      {!d ? <Loading /> : !d.available ? (d.connected === false ? null : <NotConnected reason={d.reason} />) : d.groups.length ? d.groups.map((g) => <div key={g.name} className="mb-4">{d.groups.length > 1 && <h3 className="mb-1 font-bold">{g.name}</h3>}<StandingsTable rows={g.rows} /></div>) : <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">No table published for this league yet.</p>}
    </div>
  );
}

export function TeamsTab({ leagues }: { leagues: League[] }) {
  const [slug, setSlug] = useState(leagues.find((l) => l.slug === 'tanzania-premier-league')?.slug ?? leagues[0]?.slug ?? '');
  const d = useSports<{ teams: { id: number; name: string; logo: string }[] }>(slug ? `/public/sports/leagues/${slug}` : null);
  return (
    <div>
      <div className="mb-3"><FilterDropdown label="League" value={slug} options={leagues.map((l) => ({ value: l.slug, label: l.name }))} onChange={(v) => v && setSlug(v)} placeholder="Search leagues" wide /></div>
      {!d ? <Loading /> : !d.available ? (d.connected === false ? null : <NotConnected reason={d.reason} />) : <TeamGrid teams={d.teams} />}
    </div>
  );
}

export function TeamGrid({ teams }: { teams: { id: number; name: string; logo: string }[] }) {
  if (!teams.length) return <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">No teams listed yet.</p>;
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {teams.map((t) => (
        <li key={t.id}><Link href={`/experiences/sports/clubs/team/${t.id}`} className="flex h-28 flex-col items-center justify-center gap-2 rounded-2xl border border-ds-line p-2 text-center text-[0.78rem] font-semibold"><Crest src={t.logo} size={40} /><span className="line-clamp-2">{t.name}</span></Link></li>
      ))}
    </ul>
  );
}

export function Loading() {
  return <div className="space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-2xl bg-ds-surface-sunken" />)}</div>;
}

/** A competition: Fixtures · Results · Standings · Teams. */
export function LeagueView({ slug }: { slug: string }) {
  const d = useSports<{ league: League & { season: number | null }; upcoming: Fixture[]; results: Fixture[]; standings: { name: string; rows: StandingRow[] }[]; teams: { id: number; name: string; logo: string }[] }>(`/public/sports/leagues/${slug}`);
  const [tab, setTab] = useState<'fixtures' | 'results' | 'standings' | 'teams'>('fixtures');
  return (
    <div className="mx-auto max-w-3xl px-4 pb-10 pt-3 text-ds-ink sm:px-6">
      {!d ? <Loading /> : !d.available ? <NotConnected reason={d.reason} /> : (
        <>
          <div className="flex items-center gap-3">
            {d.league.logo && <Crest src={d.league.logo} size={44} />}
            <div><h1 className="text-xl font-extrabold">{d.league.name}</h1><p className="text-sm text-ds-ink-muted">{d.league.season ? `Season ${d.league.season}/${String(d.league.season + 1).slice(2)}` : ''}</p></div>
          </div>
          <div role="tablist" className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">
            {(['fixtures', 'results', 'standings', 'teams'] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-bold ${tab === t ? 'bg-ds-ink text-ds-surface' : 'bg-ds-surface-sunken'}`}>{{ fixtures: 'Fixtures', results: 'Results', standings: 'Standings', teams: 'Teams' }[t]}</button>)}
          </div>
          <div className="mt-4">
            {tab === 'fixtures' && <DatedList items={d.upcoming} empty="No upcoming fixtures published." />}
            {tab === 'results' && <DatedList items={d.results} empty="No results yet this season." />}
            {tab === 'standings' && (d.standings.length ? d.standings.map((g) => <div key={g.name} className="mb-4">{d.standings.length > 1 && <h3 className="mb-1 font-bold">{g.name}</h3>}<StandingsTable rows={g.rows} /></div>) : <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">No table for this competition.</p>)}
            {tab === 'teams' && <TeamGrid teams={d.teams} />}
          </div>
        </>
      )}
    </div>
  );
}

/** Matches grouped by day (league and team pages). */
export function DatedList({ items, empty }: { items: Fixture[]; empty: string }) {
  const days = useMemo(() => {
    const m = new Map<string, Fixture[]>();
    for (const f of items) { const k = dayLabel(f.date); m.set(k, [...(m.get(k) ?? []), f]); }
    return [...m.entries()];
  }, [items]);
  if (!items.length) return <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">{empty}</p>;
  return (
    <div className="space-y-3">
      {days.map(([day, rows]) => (
        <section key={day} className="overflow-hidden rounded-2xl border border-ds-line">
          <header className="bg-ds-surface-sunken px-3 py-2 text-sm font-bold">{day}</header>
          <ul className="divide-y divide-ds-line">{rows.map((f) => <MatchRow key={f.id} f={f} />)}</ul>
        </section>
      ))}
    </div>
  );
}

/** A team's sporting profile: competitions, next matches, recent results, squad. */
export function TeamView({ id }: { id: string }) {
  const d = useSports<{ team: { id: number; name: string; logo: string; country: string; founded: number | null; venue: string | null }; competitions: { id: number; name: string; logo: string; slug: string | null }[]; upcoming: Fixture[]; results: Fixture[]; squad: { id: number; name: string; age: number | null; number: number | null; position: string; photo: string }[] }>(`/public/sports/teams/${id}`);
  const [tab, setTab] = useState<'matches' | 'results' | 'squad'>('matches');
  if (!d) return <div className="mx-auto max-w-3xl px-4 pt-3"><Loading /></div>;
  if (!d.available) return <div className="mx-auto max-w-3xl px-4 pt-3"><NotConnected reason={d.reason} /></div>;
  const positions = ['Goalkeeper', 'Defender', 'Midfielder', 'Attacker'];
  return (
    <div className="mx-auto max-w-3xl px-4 pb-10 pt-3 text-ds-ink sm:px-6">
      <div className="flex items-center gap-4">
        <Crest src={d.team.logo} size={64} />
        <div><h1 className="text-2xl font-extrabold">{d.team.name}</h1><p className="text-sm text-ds-ink-muted">{[d.team.country, d.team.founded ? `Founded ${d.team.founded}` : null, d.team.venue].filter(Boolean).join(' · ')}</p></div>
      </div>
      {d.competitions.length > 0 && (
        <ul className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">
          {d.competitions.map((c) => <li key={c.id} className="shrink-0">{c.slug ? <Link href={`/experiences/sports/clubs/${c.slug}`} className="inline-flex h-10 items-center gap-2 rounded-full border border-ds-line px-3 text-sm font-semibold"><Crest src={c.logo} size={18} />{c.name}</Link> : <span className="inline-flex h-10 items-center gap-2 rounded-full border border-ds-line px-3 text-sm"><Crest src={c.logo} size={18} />{c.name}</span>}</li>)}
        </ul>
      )}
      <div role="tablist" className="mt-4 flex gap-2">
        {(['matches', 'results', 'squad'] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`inline-flex h-10 items-center rounded-full px-4 text-sm font-bold ${tab === t ? 'bg-ds-ink text-ds-surface' : 'bg-ds-surface-sunken'}`}>{{ matches: 'Upcoming', results: 'Results', squad: 'Squad' }[t]}</button>)}
      </div>
      <div className="mt-4">
        {tab === 'matches' && <DatedList items={d.upcoming} empty="No upcoming matches published." />}
        {tab === 'results' && <DatedList items={d.results} empty="No recent results." />}
        {tab === 'squad' && (d.squad.length ? positions.map((pos) => {
          const ps = d.squad.filter((p) => p.position === pos);
          return ps.length ? <section key={pos} className="mb-4"><h3 className="mb-1 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">{pos}s</h3><ul className="divide-y divide-ds-line rounded-2xl border border-ds-line">{ps.map((p) => <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={p.photo} alt="" className="h-9 w-9 rounded-full bg-ds-surface-sunken object-cover" /><span className="flex-1 font-semibold">{p.name}</span><span className="text-xs text-ds-ink-muted">{p.number ? `#${p.number}` : ''}{p.age ? ` · ${p.age}` : ''}</span></li>)}</ul></section> : null;
        }) : <p className="rounded-2xl bg-ds-surface-sunken p-6 text-center text-sm text-ds-ink-muted">No squad list available for this team.</p>)}
      </div>
    </div>
  );
}
