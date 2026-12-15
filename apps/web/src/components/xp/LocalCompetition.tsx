'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { BASE, Chips, FixtureCard, Hero, ResultCard, flag, useReminders } from './LeaguesHub';
import { Loading, type Fixture } from './LiveSports';
import { sportsSocket } from './LiveScores';
import { Select } from '@/components/ui/Select';

interface Data {
  competition: { slug: string; name: string; kindLabel: string; kind: string; countryCode: string | null; region: string | null; summary: string | null; description: string | null; logo: string | null; status: string; teams: number | null };
  teams: { id: string; name: string; logo: string | null }[];
  fixtures: (Fixture & { matchId: string; homeTeamId: string; awayTeamId: string })[];
  results: (Fixture & { matchId: string })[];
  standings: { rank: number; team: { id: string; name: string; logo: string | null }; played: number; won: number; drawn: number; lost: number; goalDifference: number; points: number }[];
  isOrganiser: boolean;
}

/** A local competition: fixtures, results, table and teams; the organiser manages it here. */
export function LocalCompetition({ slug }: { slug: string }) {
  const [d, setD] = useState<Data | null | 'missing'>(null);
  const [tab, setTab] = useState<'fixtures' | 'results' | 'table' | 'teams'>('fixtures');
  const reminders = useReminders();
  const load = useCallback(() => api.get<Data>(`/public/sports/local/${slug}`).then(setD).catch(() => setD('missing')), [slug]);
  useEffect(() => { void load(); }, [load]);
  // Live: the organiser's score changes reach every viewer instantly.
  useEffect(() => {
    const s = sportsSocket();
    const room = `local:${slug}`;
    const join = () => s.emit('watch', room);
    const onLocal = () => void load();
    s.on('connect', join);
    s.on('local', onLocal);
    if (s.connected) join();
    const poll = setInterval(() => { if (!s.connected) void load(); }, 30_000);
    return () => { clearInterval(poll); s.emit('unwatch', room); s.off('connect', join); s.off('local', onLocal); };
  }, [slug, load]);
  if (d === null) return <div className="px-4 pt-6"><Loading /></div>;
  if (d === 'missing') return <div className="px-4 pt-6 text-center text-ds-ink-muted">This competition is not available.</div>;
  const c = d.competition;
  return (
    <div className="min-h-[100svh] bg-ds-surface-sunken pb-8">
      <Hero title={c.name} blurb={c.summary ?? undefined}>
        <p className="text-sm text-ds-ink-muted">{c.countryCode ? `${flag(c.countryCode)} ${COUNTRIES.find((x) => x.code === c.countryCode)?.name ?? c.countryCode}` : '🌍 Regional'}{c.region ? ` · ${c.region}` : ''} · {c.kindLabel}{c.status === 'COMPLETED' ? ' · Completed' : ''}</p>
      </Hero>
      <div className="mx-auto max-w-3xl px-4">
        <div className="pt-3"><Chips options={[['fixtures', 'Fixtures'], ['results', 'Results'], ['table', 'Table'], ['teams', `Teams (${d.teams.length})`]]} value={tab} onChange={setTab} /></div>
        <div className="mt-3">
          {tab === 'fixtures' && (d.fixtures.length ? <ul className="grid gap-2.5">{d.fixtures.map((f) => <FixtureCard key={f.matchId} f={f} reminders={reminders} />)}</ul> : <Empty text="No fixtures yet." />)}
          {tab === 'results' && (d.results.length ? <ul className="grid gap-2.5">{d.results.map((f) => <ResultCard key={f.matchId} f={f} />)}</ul> : <Empty text="No results yet." />)}
          {tab === 'table' && (d.standings.length ? (
            <div className="overflow-x-auto rounded-2xl bg-ds-surface-raised ring-1 ring-ds-line">
              <table className="w-full min-w-[22rem] text-left text-[0.85rem]"><thead className="bg-ds-surface-sunken text-xs text-ds-ink-muted"><tr><th className="px-2 py-2">#</th><th>Team</th><th className="px-1 text-center">P</th><th className="px-1 text-center">W</th><th className="px-1 text-center">D</th><th className="px-1 text-center">L</th><th className="px-1 text-center">GD</th><th className="px-2 text-center">Pts</th></tr></thead>
                <tbody className="divide-y divide-ds-line">{d.standings.map((r) => <tr key={r.team.id}><td className="px-2 py-2 text-ds-ink-muted">{r.rank}</td><td className="py-2 font-semibold">{r.team.name}</td><td className="px-1 text-center">{r.played}</td><td className="px-1 text-center">{r.won}</td><td className="px-1 text-center">{r.drawn}</td><td className="px-1 text-center">{r.lost}</td><td className="px-1 text-center">{r.goalDifference > 0 ? `+${r.goalDifference}` : r.goalDifference}</td><td className="px-2 text-center font-bold">{r.points}</td></tr>)}</tbody></table>
            </div>
          ) : <Empty text={c.kind === 'KNOCKOUT_CUP' || c.kind === 'CHALLENGE' ? 'A knockout competition has no table.' : 'The table appears once results are entered.'} />)}
          {tab === 'teams' && (d.teams.length ? <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">{d.teams.map((t) => <li key={t.id} className="rounded-2xl bg-ds-surface-raised p-3 text-center text-sm font-bold ring-1 ring-ds-line">{t.name}</li>)}</ul> : <Empty text="No teams yet." />)}
        </div>
        {c.description && <p className="mt-5 whitespace-pre-line rounded-2xl bg-ds-surface-raised p-4 text-sm text-ds-ink ring-1 ring-ds-line">{c.description}</p>}
        {d.isOrganiser && <Organiser data={d} onChange={load} />}
        <p className="mt-5 text-xs text-ds-ink-muted">Fixtures and results are entered by the Enhakkore team.</p>
      </div>
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted ring-1 ring-ds-line">{text}</p>;
const field = 'h-11 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-3 text-sm';
const btn = 'inline-flex h-11 items-center justify-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink hover:bg-ds-primary-hover disabled:opacity-50';

function Organiser({ data, onChange }: { data: Data; onChange: () => Promise<void> }) {
  const slug = data.competition.slug;
  const [msg, setMsg] = useState('');
  const [team, setTeam] = useState('');
  const [m, setM] = useState({ homeTeamId: '', awayTeamId: '', kickoffAt: '', round: '', venue: '' });
  const run = async (fn: () => Promise<unknown>, ok: string) => { setMsg(''); try { await fn(); setMsg(ok); await onChange(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Could not save.'); } };
  return (
    <section className="mt-6 space-y-4 rounded-2xl bg-ds-surface-raised p-4 ring-1 ring-ds-line" aria-label="Organiser tools">
      <h2 className="text-lg font-extrabold">Organiser tools</h2>
      {msg && <p role="status" className="text-sm font-semibold text-ds-success">{msg}</p>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (team.trim()) void run(() => api.post(`/community/sports/competitions/${slug}/teams`, { name: team.trim() }).then(() => setTeam('')), 'Team added.'); }}>
        <input value={team} onChange={(e) => setTeam(e.target.value)} placeholder="Add a team" aria-label="Team name" className={field} /><button className={btn}>Add</button>
      </form>
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/community/sports/competitions/${slug}/matches`, { ...m, kickoffAt: m.kickoffAt ? new Date(m.kickoffAt).toISOString() : '' }), 'Fixture added.'); }}>
        <p className="text-sm font-bold sm:col-span-2">Add a fixture</p>
        <Select value={m.homeTeamId} onChange={(e) => setM({ ...m, homeTeamId: e.target.value })} aria-label="Home team" className={field}><option value="">Home team</option>{data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <Select value={m.awayTeamId} onChange={(e) => setM({ ...m, awayTeamId: e.target.value })} aria-label="Away team" className={field}><option value="">Away team</option>{data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
        <input type="datetime-local" value={m.kickoffAt} onChange={(e) => setM({ ...m, kickoffAt: e.target.value })} aria-label="Kick-off" className={field} />
        <input value={m.round} onChange={(e) => setM({ ...m, round: e.target.value })} placeholder="Round (e.g. Quarter-final)" aria-label="Round" className={field} />
        <input value={m.venue} onChange={(e) => setM({ ...m, venue: e.target.value })} placeholder="Venue" aria-label="Venue" className={`${field} sm:col-span-2`} />
        <button className={`${btn} sm:col-span-2`}>Add fixture</button>
      </form>
      {data.fixtures.length > 0 && (
        <div>
          <p className="text-sm font-bold">Enter results</p>
          <ul className="mt-2 divide-y divide-ds-line">{data.fixtures.map((f) => <ResultEntry key={f.matchId} f={f} onSave={(h, a) => run(() => api.patch(`/community/sports/competitions/${slug}/matches/${f.matchId}`, { homeScore: h, awayScore: a, status: 'FINISHED' }), 'Result saved.')} onLive={() => run(() => api.patch(`/community/sports/competitions/${slug}/matches/${f.matchId}`, { status: 'LIVE' }), 'Marked live.')} onGoal={(side, delta) => run(() => api.post(`/community/sports/competitions/${slug}/matches/${f.matchId}/score`, { side, delta }), delta > 0 ? 'Goal added — viewers see it now.' : 'Score corrected.')} />)}</ul>
        </div>
      )}
      <button type="button" className="text-sm font-semibold text-ds-ink-muted underline" onClick={async () => { if ((await askConfirm('Mark the competition as completed?'))) void run(() => api.patch(`/community/sports/competitions/${slug}`, { status: 'COMPLETED' }), 'Marked completed.'); }}>Mark competition completed</button>
    </section>
  );
}

function ResultEntry({ f, onSave, onLive, onGoal }: { f: Fixture; onSave: (h: number, a: number) => Promise<void>; onLive: () => Promise<void>; onGoal: (side: 'home' | 'away', delta: number) => Promise<void> }) {
  const [h, setH] = useState('');
  const [a, setA] = useState('');
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="min-w-0 flex-1 font-semibold">{f.home.name} vs {f.away.name}</span>
      <input inputMode="numeric" value={h} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} aria-label={`${f.home.name} score`} className="h-10 w-12 rounded-lg border border-ds-line text-center" />
      <span>-</span>
      <input inputMode="numeric" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} aria-label={`${f.away.name} score`} className="h-10 w-12 rounded-lg border border-ds-line text-center" />
      <button type="button" disabled={h === '' || a === ''} onClick={() => void onSave(Number(h), Number(a))} className="h-10 rounded-full bg-ds-primary px-3 text-xs font-bold text-ds-primary-ink disabled:opacity-40">Save result</button>
      {!f.live && <button type="button" onClick={() => void onLive()} className="h-10 rounded-full border px-3 text-xs font-semibold">Live</button>}
      <span className="flex w-full flex-wrap items-center gap-1.5 text-xs">
        <span className="font-bold text-ds-primary-strong">{f.live ? `LIVE ${f.score.home ?? 0}-${f.score.away ?? 0}` : 'Live score:'}</span>
        {(['home', 'away'] as const).map((side) => (
          <span key={side} className="inline-flex items-center gap-1">
            <button type="button" onClick={() => void onGoal(side, 1)} className="h-9 rounded-full bg-ds-primary px-3 font-bold text-ds-primary-ink">+ {side === 'home' ? f.home.name : f.away.name}</button>
            <button type="button" aria-label={`Remove a goal from ${side === 'home' ? f.home.name : f.away.name}`} onClick={() => void onGoal(side, -1)} className="h-9 w-9 rounded-full border font-bold">−</button>
          </span>
        ))}
      </span>
    </li>
  );
}

const KINDS: [string, string, string][] = [
  ['KNOCKOUT_CUP', 'Knockout Cup', 'Teams are knocked out round by round'],
  ['CLUB_TOURNAMENT', 'Club Tournament', 'Clubs play each other; a table decides'],
  ['SCHOOL', 'School/College', 'Between schools, colleges or universities'],
  ['COMMUNITY', 'Community Tournament', 'Neighbourhoods, churches, companies…'],
  ['OPEN', 'Open Competition', 'Any team can enter'],
  ['CHALLENGE', 'Friendly Challenge', 'One match or a short series'],
];

export function CreateCompetition() {
  const router = useRouter();
  const { status } = useSession();
  const [v, setV] = useState({ name: '', kind: 'KNOCKOUT_CUP', sport: 'Football', countryCode: 'TZ', region: '', summary: '', description: '', startsAt: '', teams: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (status === 'anonymous') return <div className="px-4 pt-24 text-center"><p className="font-bold">Sign in to create a competition</p><Link href={`/signin?next=${BASE}/competitions/new`} className="mt-3 inline-flex h-11 items-center rounded-full bg-ds-primary px-5 font-bold text-ds-primary-ink">Sign in</Link></div>;
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post<{ href: string }>('/community/sports/competitions', { ...v, startsAt: v.startsAt ? new Date(v.startsAt).toISOString() : undefined, teams: v.teams.split(/\n|,/).map((t) => t.trim()).filter((t) => t.length > 1) });
      router.push(r.href);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not create it.'); setBusy(false); }
  };
  return (
    <div className="min-h-[100svh] bg-ds-surface-sunken pb-10">
      <Hero title="Create Competition" blurb="Run your club cup, school tournament or community league on Enhakkore." />
      <form className="mx-auto max-w-xl space-y-4 px-4 pt-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="grid gap-1 text-sm font-semibold">Name<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Arusha Community Cup 2027" className={field} /></label>
        <fieldset><legend className="text-sm font-semibold">Type</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-2">{KINDS.map(([k, label, note]) => <label key={k} className={`cursor-pointer rounded-2xl border bg-ds-surface-raised p-3 ${v.kind === k ? 'border-ds-primary ring-2 ring-ds-primary/30' : 'border-ds-line'}`}><input type="radio" name="kind" value={k} checked={v.kind === k} onChange={() => setV({ ...v, kind: k })} className="sr-only" /><span className="block font-bold">{label}</span><span className="block text-xs text-ds-ink-muted">{note}</span></label>)}</div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">Sport<Select value={v.sport} onChange={(e) => setV({ ...v, sport: e.target.value })} className={field}>{['Football', 'Basketball', 'Volleyball', 'Netball', 'Futsal', 'Rugby', 'Cricket', 'Handball', 'Other'].map((s) => <option key={s}>{s}</option>)}</Select></label>
          <label className="grid gap-1 text-sm font-semibold">Country<Select value={v.countryCode} onChange={(e) => setV({ ...v, countryCode: e.target.value })} className={field}><option value="">Regional / several countries</option>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></label>
          <label className="grid gap-1 text-sm font-semibold">City or region<input value={v.region} onChange={(e) => setV({ ...v, region: e.target.value })} className={field} /></label>
          <label className="grid gap-1 text-sm font-semibold">Starts<input type="date" value={v.startsAt} onChange={(e) => setV({ ...v, startsAt: e.target.value })} className={field} /></label>
        </div>
        <label className="grid gap-1 text-sm font-semibold">Short description<input value={v.summary} onChange={(e) => setV({ ...v, summary: e.target.value })} className={field} /></label>
        <label className="grid gap-1 text-sm font-semibold">Rules and details<textarea rows={4} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} className="w-full rounded-xl border border-ds-line bg-ds-surface-raised p-3 text-sm" /></label>
        <label className="grid gap-1 text-sm font-semibold">Teams (one per line — you can add more later)<textarea rows={5} value={v.teams} onChange={(e) => setV({ ...v, teams: e.target.value })} className="w-full rounded-xl border border-ds-line bg-ds-surface-raised p-3 text-sm" /></label>
        {error && <p className="text-sm font-semibold text-ds-danger">{error}</p>}
        <button disabled={busy} className={`${btn} w-full`}>{busy ? 'Creating…' : 'Create competition'}</button>
        <p className="text-xs text-ds-ink-muted">You add fixtures and results from the competition page. The Enhakkore team can hide competitions that break the rules.</p>
      </form>
    </div>
  );
}
