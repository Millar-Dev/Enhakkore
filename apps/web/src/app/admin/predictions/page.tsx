'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PREDICTION_MARKETS, SELECTION_STATUS_LABELS, marketSpec, needsLine, pickChoices, selectionLabel, type MarketSpec } from '@enhakkore/shared';
import { MARKET_ICON } from '@/components/xp/MarketPicker';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { askConfirm, askText, tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { SlipBuilder } from '@/components/admin/SlipBuilder';
import { SimpleSlipBuilder } from '@/components/admin/SimpleSlipBuilder';
import { ImagePick } from '@/components/admin/ImagePick';
import { SlipSettlement } from '@/components/admin/SlipSettlement';
import { AudienceChip, Codes, StatusChip, when, type PPost, type PSelection } from '@/components/xp/Predictions';
import { can } from '@/lib/admin';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { useApi, useQueryParam } from '@/lib/useApi';

/**
 * Manage Predictions. Two ways to publish (upload a bet slip, or build a
 * prediction from a real fixture), the posts list, Results Verification (with
 * proposals from real data, disputes and second-person review of changes) and
 * analytics. Nothing is invented here: codes and odds are typed exactly as the
 * bookmaker shows them; fixtures come from the data provider.
 */

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'publish', label: '+ Publish' },
  { key: 'posts', label: 'Posts' },
  { key: 'settlement', label: 'Bet Slip Settlement' },
  { key: 'verify', label: 'Results verification' },
  { key: 'analytics', label: 'Analytics' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const PICK_LABEL: Record<string, string> = { HOME: 'Home win', DRAW: 'Draw', AWAY: 'Away win', HOME_DRAW: 'Home or draw', AWAY_DRAW: 'Away or draw', HOME_AWAY: 'Home or away', OVER: 'Over', UNDER: 'Under', YES: 'Yes', NO: 'No', ANYTIME: 'Anytime', FIRST: 'First goalscorer', LAST: 'Last goalscorer', CUSTOM: 'Custom' };

interface ViewSum { views: number; viewers: number }
interface Overview { community: { id: string; slug: string; name: string; members: number } | null; views: { today: ViewSum; week: ViewSum; allTime: ViewSum }; posts: { kind: string; status: string; count: number }[]; pendingSelections: number; proposals: number; underReview: number; changeRequests: number; timeUp?: number; fixtureSearch: boolean }
interface Fx { id: number | string; date: string; league: { id: number; name: string; logo: string }; home: { id: number; name: string; logo: string }; away: { id: number; name: string; logo: string }; venue: string | null; finished?: boolean }

export default function AdminPredictionsPage() {
  const param = useQueryParam('tab');
  const [tab, setTab] = useState<Tab>('overview');
  useEffect(() => { if (param && TABS.some((t) => t.key === param)) setTab(param as Tab); }, [param]);
  return (
    <AdminShell title="Manage Predictions" permission="predictions.view" actions={<Link href="/experiences/predictions" className={btn.secondary} target="_blank">View public page</Link>}>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="tablist">
        {TABS.map((t) => <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`chip shrink-0 ${tab === t.key ? 'chip-active' : ''}`}>{t.label}</button>)}
      </div>
      {tab === 'overview' && <OverviewTab onTab={setTab} />}
      {tab === 'publish' && <Publish onDone={() => setTab('posts')} />}
      {tab === 'posts' && <Posts />}
      {tab === 'settlement' && <SlipSettlement />}
      {tab === 'verify' && <Verification />}
      {tab === 'analytics' && <Analytics />}
    </AdminShell>
  );
}


/* ------------------------------- Fixture picker ------------------------------- */

function FixturePicker({ onPick }: { onPick: (f: Fx) => void }) {
  const [q, setQ] = useState('');
  const [comps, setComps] = useState<{ id: number; name: string; followed: boolean }[]>([]);
  const [league, setLeague] = useState('');
  const [date, setDate] = useState('');
  const [team, setTeam] = useState('');
  const [items, setItems] = useState<Fx[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => void api.get<{ items: typeof comps }>(`/cc/predictions/competitions?q=${encodeURIComponent(q)}`).then((r) => setComps(r.items)).catch((e) => setErr(errorText(e, 'Competitions could not be loaded.'))), 250);
    return () => clearTimeout(t);
  }, [q]);
  const search = async (params: string) => {
    setItems(null); setErr(null);
    try { setItems((await api.get<{ items: Fx[] }>(`/cc/predictions/fixtures?${params}`)).items); } catch (e) { setErr(errorText(e, 'Fixtures could not be loaded.')); setItems([]); }
  };
  useEffect(() => { if (league) void search(`league=${league}`); }, [league]);
  return (
    <div className="space-y-2 rounded-2xl bg-[#fbf9f5] p-3 ring-1 ring-black/5">
      <p className="text-sm font-bold">1 · Sport: Football <span className="font-normal text-ink-muted">(more sports can be added later)</span></p>
      <p className="text-sm font-bold">2 · Find the match</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="field" placeholder="Search competitions (e.g. Premier League)" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="field" aria-label="Competition" value={league} onChange={(e) => setLeague(e.target.value)}><option value="">Choose a competition…</option>{comps.map((c) => <option key={c.id} value={c.id}>{c.name}{c.followed ? ' ★' : ''}</option>)}</Select>
        <div className="flex gap-2"><input className="field" type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} /><button type="button" className={btn.secondary} onClick={() => date && search(`date=${date}`)}>By date</button></div>
        <div className="flex gap-2"><input className="field" placeholder="Team name" value={team} onChange={(e) => setTeam(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && team.trim().length >= 3) void search(`q=${encodeURIComponent(team.trim())}`); }} /><button type="button" className={btn.secondary} onClick={() => team.trim().length >= 3 ? search(`q=${encodeURIComponent(team.trim())}`) : tell('Type at least 3 letters of the team.')}>Find</button></div>
      </div>
      {err && <p className="text-sm text-danger">{err}</p>}
      {items === null ? (league || date || team ? <p className="text-sm text-ink-muted">Loading fixtures…</p> : null) : items.length ? (
        <ul className="max-h-80 divide-y divide-[#eee] overflow-y-auto rounded-xl bg-white ring-1 ring-black/5" data-testid="fixture-list">
          {items.map((f) => (
            <li key={f.id}><button type="button" onClick={() => onPick(f)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#f7f4ee]">
              <span className="w-28 shrink-0 text-xs text-ink-muted">{when(f.date)}</span>
              <span className="min-w-0 flex-1 truncate font-semibold">{f.home.name} vs {f.away.name}</span>
              <span className="hidden truncate text-xs text-ink-muted sm:block">{f.league.name}</span>
              <span className="text-safari-700">Select ›</span>
            </button></li>
          ))}
        </ul>
      ) : <p className="text-sm text-ink-muted">No upcoming fixtures found.</p>}
    </div>
  );
}

/* ------------------------------- Who can see Predictions ------------------------------- */

/** Predictions are open to everyone; an admin may turn on an age limit and choose the age. */
function AccessPanel() {
  const { user } = useSession();
  const { data, error } = useApi<{ ageGate: boolean; minAge: number }>('/cc/predictions/access');
  const [v, setV] = useState<{ ageGate: boolean; minAge: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setV(data); }, [data]);
  const editable = can(user, 'predictions.publish');
  const save = async (next: { ageGate: boolean; minAge: number }) => {
    setBusy(true);
    try { setV(await api.put<{ ageGate: boolean; minAge: number }>('/cc/predictions/access', next)); void tell(next.ageGate ? `Age limit on: ${next.minAge}+ only.` : 'Predictions are open to everyone.'); } catch (e) { void tell(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  return (
    <Panel title="Who can see Predictions">
      {error ? <p className="text-sm text-danger">{error}</p> : !v ? <p className="text-sm">Loading…</p> : (
        <div className="space-y-2" data-testid="access-panel">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="h-4 w-4" checked={v.ageGate} disabled={!editable || busy} onChange={(e) => void save({ ...v, ageGate: e.target.checked })} data-testid="age-gate" />
            Age limit {v.ageGate ? 'on' : 'off'}
          </label>
          <label className="flex items-center gap-2 text-sm">Minimum age
            <Select className="field w-28" aria-label="Minimum age" value={String(v.minAge)} disabled={!editable || busy} onChange={(e) => void save({ ...v, minAge: Number(e.target.value) })}>{[13, 16, 18, 21, 25].map((a) => <option key={a} value={a}>{a}+</option>)}</Select>
          </label>
          <p className="text-xs text-ink-muted">{v.ageGate ? `Visitors confirm they are ${v.minAge}+ before seeing predictions, bet slips and the chat; signed-in members younger than ${v.minAge} (by their date of birth) are kept out.` : 'Anyone can see predictions, bet slips and the chat. Turn the age limit on to restrict them.'}{!editable && ' Changing this needs the publish permission.'}</p>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------- Overview ------------------------------- */

function OverviewTab({ onTab }: { onTab: (t: Tab) => void }) {
  const { data, error } = useApi<Overview>('/cc/predictions/overview');
  const count = (kind: string, status?: string) => (data?.posts ?? []).filter((p) => p.kind === kind && (!status || p.status === status)).reduce((a, p) => a + p.count, 0);
  if (error) return <Panel><p className="text-sm text-danger">{error}</p></Panel>;
  if (!data) return <Panel><p className="text-sm">Loading…</p></Panel>;
  const tile = (label: string, value: string | number, t?: Tab) => (
    <button key={label} type="button" onClick={() => t && onTab(t)} className="rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-black/5 hover:ring-black/20">
      <span className="block text-2xl font-extrabold">{typeof value === 'number' ? value.toLocaleString() : value}</span><span className="text-xs font-semibold text-ink-muted">{label}</span>
    </button>
  );
  return (
    <div className="space-y-4">
      <Panel title="Audience">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {tile('Chat community members', data.community?.members ?? 0)}
          {tile('Views today', data.views.today.views, 'analytics')}
          {tile('Views in the last 7 days', data.views.week.views, 'analytics')}
          {tile('People who viewed (7 days)', data.views.week.viewers, 'analytics')}
        </div>
        <p className="mt-2 text-xs text-ink-muted">All-time: {data.views.allTime.views.toLocaleString()} views by {data.views.allTime.viewers.toLocaleString()} people. Refreshes within 30 minutes are not counted again.</p>
      </Panel>
      <AccessPanel />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tile('Published slips', count('SLIP', 'PUBLISHED'), 'posts')}
        {tile('Published predictions', count('PREDICTION', 'PUBLISHED'), 'posts')}
        {tile('Active tips', count('TIP', 'PUBLISHED'), 'posts')}
        {tile('Drafts', count('SLIP', 'DRAFT') + count('PREDICTION', 'DRAFT'), 'posts')}
        {tile('Bet slips awaiting verification', data.timeUp ?? 0, 'settlement')}
        {tile('Pending selections', data.pendingSelections, 'verify')}
        {tile('Results to check', data.proposals, 'verify')}
        {tile('Under review', data.underReview, 'verify')}
        {tile('Change requests', data.changeRequests, 'verify')}
      </div>
      <button type="button" className={btn.green} onClick={() => onTab('publish')}>+ New prediction or bet slip</button>
    </div>
  );
}

/* ------------------------------- Pick builder ------------------------------- */

/** One pick (selection) on a match: category → option → line, in the betting format. */
interface PickDraft {
  key: string; market: string; pick: string; line: string; scope: 'MATCH' | 'HOME' | 'AWAY'; playerId: string; playerName: string; label: string;
  odds: string; bookmaker: string; analysis: string; imageUrl: string;
}
/** A match in the post: picked from the data provider, or typed by hand. */
interface MatchDraft { key: string; fixture: Fx | null; home: string; away: string; league: string; kickoff: string; picks: PickDraft[] }

const rid = () => Math.random().toString(36).slice(2);
const defaultLine = (m: string) => { const l = marketSpec(m)?.lines; return l?.length ? String(l[Math.min(2, l.length - 1)]) : ''; };
const newPick = (market = 'MATCH_RESULT'): PickDraft => ({ key: rid(), market, pick: marketSpec(market)!.picks[0]!, line: defaultLine(market), scope: 'MATCH', playerId: '', playerName: '', label: '', odds: '', bookmaker: '', analysis: '', imageUrl: '' });
const matchHome = (m: MatchDraft) => m.fixture?.home.name ?? (m.home.trim() || 'Home');
const matchAway = (m: MatchDraft) => m.fixture?.away.name ?? (m.away.trim() || 'Away');
const pickWords = (m: MatchDraft, p: PickDraft) => p.label || selectionLabel({ market: p.market, pick: p.pick, line: p.line ? Number(p.line) : null, scope: p.scope, playerName: p.playerName, home: matchHome(m), away: matchAway(m) });

function pickOut(m: MatchDraft, p: PickDraft) {
  return {
    eventId: m.fixture ? String(m.fixture.id) : null,
    manual: m.fixture ? null : { home: m.home.trim(), away: m.away.trim(), league: m.league.trim() || null, kickoffAt: new Date(m.kickoff).toISOString() },
    market: p.market, pick: p.pick, line: needsLine(p.market, p.pick) && p.line ? Number(p.line) : null, scope: p.scope,
    playerId: p.playerId || null, playerName: p.playerName || null, label: p.label || null,
    odds: p.odds ? Number(p.odds) : null, bookmaker: p.bookmaker || null, analysis: p.analysis || null, imageUrl: p.imageUrl || null,
  };
}


function Chip({ on, onClick, children, testid }: { on: boolean; onClick: () => void; children: ReactNode; testid?: string }) {
  return <button type="button" aria-pressed={on} data-testid={testid} onClick={onClick} className={`chip ${on ? 'chip-active' : ''}`}>{children}</button>;
}

function PickEditor({ m, p, onChange, onRemove }: { m: MatchDraft; p: PickDraft; onChange: (p: PickDraft) => void; onRemove: () => void }) {
  const spec = marketSpec(p.market)!;
  const set = (patch: Partial<PickDraft>) => onChange({ ...p, ...patch });
  const setMarket = (market: string) => onChange({ ...p, market, pick: marketSpec(market)!.picks[0]!, line: defaultLine(market), scope: 'MATCH', playerId: '', playerName: '', label: '' });
  const home = matchHome(m); const away = matchAway(m);
  const pickName = (k: string) => {
    const c = pickChoices(p.market, home, away).find((x) => x.pick === k);
    if (!c) return PICK_LABEL[k] ?? k;
    return c.code === c.hint ? c.code : `${c.code} · ${c.hint}`;
  };
  const [players, setPlayers] = useState<{ id: string; name: string; position: string }[] | null>(null);
  useEffect(() => {
    if (p.market !== 'PLAYER_SCORE' || !m.fixture) return;
    setPlayers(null);
    const f = m.fixture;
    void Promise.all([f.home.id, f.away.id].map((id) => api.get<{ items: { id: string; name: string; position: string }[] }>(`/cc/predictions/players?team=${id}`).then((r) => r.items).catch(() => [])))
      .then(([h, a]) => setPlayers([...(h ?? []).map((x) => ({ ...x, position: `${f.home.name} · ${x.position}` })), ...(a ?? []).map((x) => ({ ...x, position: `${f.away.name} · ${x.position}` }))]));
  }, [p.market, m.fixture]);
  const ou = needsLine(p.market, p.pick);
  return (
    <div className="rounded-2xl border border-[#eee] bg-white p-3" data-testid="pick-editor">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="min-w-0 text-sm font-bold"><span className="text-ink-muted">Pick:</span> <span className="text-safari-700" data-testid="pick-preview">{pickWords(m, p) || '…'}</span>{p.odds && <span className="ml-1 rounded bg-[#f4efe6] px-1.5 text-xs">@ {p.odds}</span>}</p>
        <button type="button" className={btn.smallDanger} onClick={onRemove}>Remove</button>
      </div>
      <p className="mb-1 text-xs font-bold uppercase tracking-wide text-ink-muted">1 · Category</p>
      <div className="flex flex-wrap gap-1.5">
        {PREDICTION_MARKETS.map((mk) => <Chip key={mk.key} on={p.market === mk.key} onClick={() => setMarket(mk.key)} testid={`market-${mk.key}`}>{MARKET_ICON[mk.key]} {mk.label}</Chip>)}
      </div>
      {p.market !== 'OTHER' && (
        <>
          <p className="mb-1 mt-3 text-xs font-bold uppercase tracking-wide text-ink-muted">2 · {p.market === 'PLAYER_SCORE' ? 'When' : 'Your pick'}</p>
          <div className="flex flex-wrap gap-1.5">{spec.picks.map((k) => <Chip key={k} on={p.pick === k} onClick={() => set({ pick: k })} testid={`pick-${k}`}>{pickName(k)}</Chip>)}</div>
        </>
      )}
      {ou && (
        <>
          <p className="mb-1 mt-3 text-xs font-bold uppercase tracking-wide text-ink-muted">3 · Line</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {(spec.lines ?? []).map((l) => <Chip key={l} on={p.line === String(l)} onClick={() => set({ line: String(l) })} testid={`line-${l}`}>{p.market === 'HANDICAP' ? `${home} ${l > 0 ? '+' : ''}${l}` : `${p.pick === 'OVER' ? 'Over' : 'Under'} ${l}`}</Chip>)}
            <input className="field h-9 w-24" inputMode="decimal" aria-label="Other line" placeholder="Other" value={(spec.lines ?? []).map(String).includes(p.line) ? '' : p.line} onChange={(e) => set({ line: e.target.value.replace(p.market === 'HANDICAP' ? /[^0-9-]/g : /[^0-9.]/g, '') })} />
          </div>
        </>
      )}
      {spec.teamScope && (
        <>
          <p className="mb-1 mt-3 text-xs font-bold uppercase tracking-wide text-ink-muted">Counts for</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={p.scope === 'MATCH'} onClick={() => set({ scope: 'MATCH' })}>Whole match</Chip>
            <Chip on={p.scope === 'HOME'} onClick={() => set({ scope: 'HOME' })}>{home} only</Chip>
            <Chip on={p.scope === 'AWAY'} onClick={() => set({ scope: 'AWAY' })}>{away} only</Chip>
          </div>
        </>
      )}
      {p.market === 'PLAYER_SCORE' && (
        <div className="mt-3">
          {m.fixture && players === null ? <p className="text-xs text-ink-muted">Loading squads…</p> : m.fixture && players?.length ? (
            <Select className="field" aria-label="Player" value={p.playerId} onChange={(e) => { const x = players.find((y) => y.id === e.target.value); set({ playerId: x?.id ?? '', playerName: x?.name ?? '' }); }}><option value="">Choose the player…</option>{players.map((x) => <option key={x.id} value={x.id}>{x.name} — {x.position}</option>)}</Select>
          ) : <input className="field" placeholder="Player name" aria-label="Player name" value={p.playerName} onChange={(e) => set({ playerName: e.target.value })} />}
        </div>
      )}
      {p.market === 'OTHER' && <input className="field mt-3" placeholder="Write the pick, e.g. Simba to win both halves" aria-label="Pick wording" value={p.label} onChange={(e) => set({ label: e.target.value })} />}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <input className="field" inputMode="decimal" aria-label="Odds" placeholder="Odds, e.g. 1.85" value={p.odds} onChange={(e) => set({ odds: e.target.value.replace(/[^0-9.]/g, '') })} />
        <input className="field" aria-label="Bookmaker" placeholder="Bookmaker (e.g. BetPawa)" value={p.bookmaker} onChange={(e) => set({ bookmaker: e.target.value })} />
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-semibold text-ink-muted">Analysis and image (optional)</summary>
        <textarea className="field mt-2 min-h-16" placeholder="Why this pick?" value={p.analysis} onChange={(e) => set({ analysis: e.target.value })} />
        <div className="mt-2"><ImagePick value={p.imageUrl} onChange={(u) => set({ imageUrl: u })} /></div>
      </details>
    </div>
  );
}

/** A match with its picks. */
function MatchBlock({ m, onChange, onRemove, index }: { m: MatchDraft; onChange: (m: MatchDraft) => void; onRemove: () => void; index: number }) {
  const set = (patch: Partial<MatchDraft>) => onChange({ ...m, ...patch });
  return (
    <div className="rounded-2xl bg-[#fbf9f5] p-3 ring-1 ring-black/5" data-testid="match-block">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-extrabold">Match {index + 1}{m.fixture ? `: ${m.fixture.home.name} vs ${m.fixture.away.name}` : ''}</p>
        <button type="button" className={btn.smallDanger} onClick={onRemove}>Remove match</button>
      </div>
      {m.fixture ? (
        <p className="mb-2 text-xs text-ink-muted">{when(m.fixture.date)} · {m.fixture.league.name}</p>
      ) : (
        <div className="mb-2 grid gap-2 sm:grid-cols-2">
          <input className="field" aria-label="Home team" placeholder="Home team (e.g. Simba)" value={m.home} onChange={(e) => set({ home: e.target.value })} />
          <input className="field" aria-label="Away team" placeholder="Away team (e.g. Yanga)" value={m.away} onChange={(e) => set({ away: e.target.value })} />
          <input className="field" aria-label="League" list="pred-leagues" placeholder="League (e.g. NBC Premier League)" value={m.league} onChange={(e) => set({ league: e.target.value })} />
          <label className="text-xs font-semibold text-ink-muted">Kick-off<input className="field mt-1" type="datetime-local" aria-label="Kick-off" value={m.kickoff} onChange={(e) => set({ kickoff: e.target.value })} /></label>
        </div>
      )}
      <div className="space-y-2">
        {m.picks.map((p) => <PickEditor key={p.key} m={m} p={p} onChange={(n) => set({ picks: m.picks.map((x) => (x.key === p.key ? n : x)) })} onRemove={() => set({ picks: m.picks.filter((x) => x.key !== p.key) })} />)}
      </div>
      <button type="button" className={`${btn.small} mt-2`} onClick={() => set({ picks: [...m.picks, newPick(m.picks.length ? 'GOALS' : 'MATCH_RESULT')] })}>+ Add a pick for this match</button>
    </div>
  );
}

const COMMON_LEAGUES = ['NBC Premier League', 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UEFA Champions League', 'UEFA Europa League', 'CAF Champions League', 'CAF Confederation Cup', 'FA Cup', 'Championship', 'Eredivisie', 'Primeira Liga', 'Saudi Pro League', 'MLS', 'Kenyan Premier League', 'Uganda Premier League', 'International friendly'];

/* ------------------------------- Publish (three ways) ------------------------------- */

type Way = 'simple' | 'image' | 'fixture' | 'builder' | 'manual';
/** Four standalone ways to publish a bet slip (the admin picks one), then a single-match prediction. */
const WAYS: { key: Way; icon: string; title: string; body: string }[] = [
  { key: 'simple', icon: '🧾', title: '1 · Build a bet slip', body: 'Date, Team vs Team, market, option and odds, row by row.' },
  { key: 'image', icon: '📷', title: '2 · Upload Bet Slip', body: 'The slip screenshot with its booking codes and dates.' },
  { key: 'fixture', icon: '📋', title: '3 · Pick from fixtures', body: 'Choose real matches from the sports data, then add picks.' },
  { key: 'builder', icon: '🎟️', title: '4 · Create Bet Slip', body: 'Every bookmaker market (1X2, HT/FT, handicaps, correct score, corners…); odds and codes typed in.' },
  { key: 'manual', icon: '✍️', title: 'One match prediction', body: 'Not a slip: type Team vs Team, then add picks with analysis.' },
];

const localNow = (addHours = 0) => { const d = new Date(Date.now() + addHours * 3600_000); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

function Publish({ onDone }: { onDone: () => void }) {
  const [way, setWay] = useState<Way | null>('simple');
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5" role="tablist" aria-label="How to publish">
        {WAYS.map((w) => (
          <button key={w.key} type="button" role="tab" aria-selected={way === w.key} data-testid={`way-${w.key}`} onClick={() => setWay(w.key)} className={`rounded-2xl p-4 text-left shadow-sm ring-1 transition ${way === w.key ? 'bg-safari-50 ring-2 ring-safari-600' : 'bg-white ring-black/5 hover:ring-black/20'}`}>
            <span aria-hidden className="text-2xl">{w.icon}</span>
            <span className="mt-1 block font-extrabold">{w.title}</span>
            <span className="block text-xs text-ink-muted">{w.body}</span>
          </button>
        ))}
      </div>
      {way === 'builder' ? <SlipBuilder onDone={onDone} /> : way === 'simple' ? <SimpleSlipBuilder onDone={onDone} /> : way && <Composer key={way} way={way} onDone={onDone} />}
      <datalist id="pred-leagues">{COMMON_LEAGUES.map((l) => <option key={l} value={l} />)}</datalist>
    </div>
  );
}

function Composer({ way, onDone }: { way: Way; onDone: () => void }) {
  const { user } = useSession();
  const [kind, setKind] = useState<'single' | 'slip'>(way === 'image' ? 'slip' : 'single');
  const [matches, setMatches] = useState<MatchDraft[]>(way === 'manual' ? [{ key: rid(), fixture: null, home: '', away: '', league: '', kickoff: localNow(2), picks: [newPick()] }] : []);
  const [picking, setPicking] = useState(way === 'fixture');
  const [f, setF] = useState({ title: '', description: '', imageUrl: '', betpawa: false, sportybet: false, betpawaCode: '', sportybetCode: '', stake: '', currency: 'TZS', totalOdds: '', validFrom: localNow(0), validUntil: localNow(24) });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const slip = kind === 'slip';
  const addManual = () => setMatches((l) => [...l, { key: rid(), fixture: null, home: '', away: '', league: l.at(-1)?.league ?? '', kickoff: l.at(-1)?.kickoff ?? localNow(2), picks: [newPick()] }]);
  const addFixture = (fx: Fx) => { setMatches((l) => [...(slip ? l : []), { key: rid(), fixture: fx, home: '', away: '', league: '', kickoff: '', picks: [newPick()] }]); setPicking(false); };
  const allPicks = matches.flatMap((m) => m.picks.map((p) => ({ m, p })));
  const autoOdds = allPicks.length && allPicks.every(({ p }) => Number(p.odds) > 1) ? Math.round(allPicks.reduce((a, { p }) => a * Number(p.odds), 1) * 100) / 100 : null;

  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    for (const [i, m] of matches.entries()) {
      if (!m.fixture && (!m.home.trim() || !m.away.trim())) return void tell(`Type both teams for match ${i + 1}.`);
      if (!m.fixture && !m.kickoff) return void tell(`Give the kick-off for match ${i + 1}.`);
      if (!m.picks.length) return void tell(`Add at least one pick for match ${i + 1}.`);
      for (const p of m.picks) {
        if (needsLine(p.market, p.pick) && !p.line) return void tell(`Choose the line for “${marketSpec(p.market)?.label}” in match ${i + 1}.`);
        if (p.market === 'PLAYER_SCORE' && !p.playerName.trim()) return void tell(`Name the player in match ${i + 1}.`);
        if (p.market === 'OTHER' && !p.label.trim()) return void tell(`Write the pick for match ${i + 1}.`);
      }
    }
    const selections = matches.flatMap((m) => m.picks.map((p) => pickOut(m, p)));
    setBusy(true);
    try {
      if (slip) {
        if (way === 'image' && !f.imageUrl) { setBusy(false); return void tell('Upload the bet slip image.'); }
        if (!f.imageUrl && !selections.length) { setBusy(false); return void tell('Add the matches on the slip, or upload its image.'); }
        const bookmakers = [f.betpawa && 'BETPAWA', f.sportybet && 'SPORTYBET'].filter(Boolean);
        const first = matches[0];
        const title = f.title.trim() || (first ? `${matches.length > 1 ? `${matches.length}-match slip` : 'Bet slip'}: ${matchHome(first)} vs ${matchAway(first)}${matches.length > 1 ? ' +' : ''}` : `Bet slip · ${new Date(f.validFrom || Date.now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`);
        await api.post('/cc/predictions/slips', {
          title, imageUrl: f.imageUrl || null, bookmakers, betpawaCode: f.betpawa ? f.betpawaCode : null, sportybetCode: f.sportybet ? f.sportybetCode : null,
          description: f.description || null, stake: f.stake ? Number(f.stake) : null, totalOdds: f.totalOdds ? Number(f.totalOdds) : autoOdds, currency: f.currency || null,
          validFrom: f.validFrom ? new Date(f.validFrom).toISOString() : null, validUntil: f.validUntil ? new Date(f.validUntil).toISOString() : null, status, selections,
        });
      } else {
        if (!selections.length) { setBusy(false); return void tell(way === 'fixture' ? 'Pick a match first.' : 'Add a pick.'); }
        await api.post('/cc/predictions/predictions', { title: f.title || null, description: f.description || null, imageUrl: f.imageUrl || null, status, selections });
      }
      void tell(status === 'PUBLISHED' ? 'Published — it is live now.' : 'Saved as a draft.');
      onDone();
    } catch (e) { void tell(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      {way !== 'image' && (
        <Panel title="What are you posting?">
          <div className="flex flex-wrap gap-2">
            <Chip on={!slip} onClick={() => { setKind('single'); setMatches((l) => l.slice(0, 1)); }} testid="kind-single">⚽ One match prediction</Chip>
            <Chip on={slip} onClick={() => setKind('slip')} testid="kind-slip">🎟️ Bet slip (several matches)</Chip>
          </div>
        </Panel>
      )}

      {way === 'image' && (
        <Panel title="Bet slip image">
          <ImagePick value={f.imageUrl} onChange={(u) => set('imageUrl', u)} label="Upload the slip image" />
          <p className="mt-1 text-xs text-ink-muted">Members tap the image to see it full screen.</p>
        </Panel>
      )}

      <Panel title={way === 'image' ? 'Matches on the slip (optional — lets each one be tracked)' : slip ? 'Matches on the slip' : 'The match'}>
        <div className="space-y-3">
          {matches.map((m, i) => <MatchBlock key={m.key} index={i} m={m} onChange={(n) => setMatches((l) => l.map((x) => (x.key === m.key ? n : x)))} onRemove={() => setMatches((l) => l.filter((x) => x.key !== m.key))} />)}
        </div>
        {picking && <div className="mt-3"><FixturePicker onPick={addFixture} /></div>}
        {(slip || !matches.length) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {way === 'fixture' ? <button type="button" className={btn.small} onClick={() => setPicking((v) => !v)}>{picking ? 'Close fixture search' : '+ Add a match from fixtures'}</button>
              : <button type="button" className={btn.small} data-testid="add-match" onClick={addManual}>+ Add {matches.length ? 'another' : 'a'} match</button>}
          </div>
        )}
      </Panel>

      {slip && (
        <Panel title="Slip details">
          <div className="grid gap-3">
            <div>
              <p className="mb-1 text-sm font-semibold">Booking codes (optional)</p>
              <div className="flex flex-wrap gap-2">
                <Chip on={f.betpawa} onClick={() => set('betpawa', !f.betpawa)}>BetPawa</Chip>
                <Chip on={f.sportybet} onClick={() => set('sportybet', !f.sportybet)}>SportyBet</Chip>
              </div>
            </div>
            {f.betpawa && <input className="field font-mono uppercase" placeholder="BetPawa booking code — exactly as BetPawa shows it" value={f.betpawaCode} onChange={(e) => set('betpawaCode', e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} aria-label="BetPawa booking code" />}
            {f.sportybet && <input className="field font-mono uppercase" placeholder="SportyBet booking code — exactly as SportyBet shows it" value={f.sportybetCode} onChange={(e) => set('sportybetCode', e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} aria-label="SportyBet booking code" />}
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs font-semibold text-ink-muted">Valid from<input className="field mt-1" type="datetime-local" aria-label="Valid from" value={f.validFrom} onChange={(e) => set('validFrom', e.target.value)} /></label>
              <label className="text-xs font-semibold text-ink-muted">Valid until<input className="field mt-1" type="datetime-local" aria-label="Valid until" value={f.validUntil} onChange={(e) => set('validUntil', e.target.value)} /></label>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input className="field" inputMode="decimal" aria-label="Total odds" placeholder={autoOdds ? `Total odds ${autoOdds}` : 'Total odds'} value={f.totalOdds} onChange={(e) => set('totalOdds', e.target.value.replace(/[^0-9.]/g, ''))} />
              <input className="field" inputMode="decimal" aria-label="Stake" placeholder="Stake (optional)" value={f.stake} onChange={(e) => set('stake', e.target.value.replace(/[^0-9.]/g, ''))} />
              <input className="field" aria-label="Currency" placeholder="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
            </div>
            {way !== 'image' && <div><p className="mb-1 text-sm font-semibold">Slip image (optional)</p><ImagePick value={f.imageUrl} onChange={(u) => set('imageUrl', u)} label="Upload slip image" /></div>}
          </div>
        </Panel>
      )}

      <Panel title="Publish">
        <div className="grid gap-2">
          <input className="field" aria-label="Title" placeholder={slip ? 'Title (optional, e.g. Weekend 4-fold)' : 'Title (optional — defaults to the match)'} value={f.title} onChange={(e) => set('title', e.target.value)} />
          <textarea className="field min-h-16" placeholder="Notes or analysis (optional)" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </div>
        {allPicks.length > 0 && <p className="mt-2 text-xs text-ink-muted">{allPicks.length} pick{allPicks.length === 1 ? '' : 's'}{autoOdds ? ` · combined odds ${autoOdds}` : ''}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {can(user, 'predictions.publish') && <button type="button" disabled={busy} data-testid="publish-now" className={btn.green} onClick={() => save('PUBLISHED')}>{busy ? 'Publishing…' : 'Publish now'}</button>}
          <button type="button" disabled={busy} className={btn.secondary} onClick={() => save('DRAFT')}>Save draft</button>
        </div>
      </Panel>
    </div>
  );
}

/* ------------------------------- Posts ------------------------------- */

function Posts() {
  const { user } = useSession();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, error, reload } = useApi<{ items: PPost[] }>(`/cc/predictions/posts?kind=${kind}&status=${status}&q=${encodeURIComponent(q)}`);
  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) void tell(ok); await reload(); } catch (e) { void tell(errorText(e, 'That did not work.')); } };
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_12rem_12rem]">
        <input className="field" placeholder="Search titles, teams, picks" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Kind" className="field" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option><option value="SLIP">Bet slips</option><option value="PREDICTION">Predictions</option><option value="TIP">Tips</option></Select>
        <Select aria-label="Status" className="field" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="HIDDEN">Hidden</option><option value="ARCHIVED">Archived</option></Select>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!data ? <p className="text-sm">Loading…</p> : !data.items.length ? <Panel><p className="text-sm text-ink-muted">Nothing yet.</p></Panel> : data.items.map((p) => (
        <Panel key={p.id}>
          <div className="flex flex-wrap items-start gap-3">
            {p.imageUrl && <img src={p.imageUrl} alt="" className="h-20 w-16 rounded-lg object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase text-ink-muted">{p.kind === 'SLIP' ? 'Bet slip' : p.kind === 'TIP' ? 'Tip' : 'Prediction'} · by {p.createdByName ?? '—'} · {when(p.createdAt)}</p>
              <p className="font-extrabold">{p.title}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2"><StatusPill status={p.status} /><StatusChip status={p.outcome} small />{p.totalOdds != null && <span className="text-xs">Odds {p.totalOdds.toFixed(2)}</span>}</div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {p.status === 'PUBLISHED' && <Link className={btn.small} href={`/experiences/predictions/p/${p.id}`} target="_blank">View</Link>}
              {can(user, 'predictions.publish') && p.status !== 'PUBLISHED' && <button type="button" className={btn.small} onClick={() => act(() => api.post(`/cc/predictions/posts/${p.id}/status`, { status: 'PUBLISHED' }), 'Published.')}>Publish</button>}
              {can(user, 'predictions.publish') && p.status === 'PUBLISHED' && <button type="button" className={btn.small} onClick={() => act(() => api.post(`/cc/predictions/posts/${p.id}/status`, { status: 'HIDDEN' }))}>Hide</button>}
              {can(user, 'predictions.publish') && p.status !== 'ARCHIVED' && <button type="button" className={btn.smallDanger} onClick={async () => { if (await askConfirm('Archive this post? It stays in the record but is no longer shown.')) await act(() => api.post(`/cc/predictions/posts/${p.id}/status`, { status: 'ARCHIVED' })); }}>Archive</button>}
              {can(user, 'predictions.edit') && <button type="button" className={btn.small} onClick={() => act(() => api.post('/cc/predictions/check-results', { postId: p.id }), 'Checked against the live match data: finished matches are settled automatically.')}>Check results</button>}
            </div>
          </div>
          {p.kind !== 'TIP' && p.status !== 'DRAFT' && can(user, 'predictions.edit') && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="mark-result">
              <span className="mr-1 text-xs font-bold text-ink-muted">Result:</span>
              {(['WON', 'LOST'] as const).map((r) => (
                <button key={r} type="button" data-testid={`mark-${r.toLowerCase()}`} aria-pressed={p.outcome === r} disabled={p.outcome === r}
                  className={`inline-flex h-9 items-center rounded-full px-4 text-sm font-bold disabled:opacity-100 ${p.outcome === r ? (r === 'WON' ? 'bg-[#217a4d] text-white' : 'bg-[#b42318] text-white') : r === 'WON' ? 'bg-[#eaf5ef] text-[#217a4d]' : 'bg-[#fdf0ee] text-[#b42318]'}`}
                  onClick={async () => {
                    const settled = ['WON', 'LOST', 'VOID'].includes(p.outcome);
                    const reason = settled ? await askText(`It is already ${p.outcome.toLowerCase()}. Why change it to ${r.toLowerCase()}?`, '') : '';
                    if (settled && !reason) return;
                    await act(() => api.post(`/cc/predictions/posts/${p.id}/settle`, { status: r, ...(reason ? { evidence: reason } : {}) }), r === 'WON' ? 'Marked won: it shows in History under Won.' : 'Marked lost: it shows in History under Lost.');
                  }}>{r === 'WON' ? '✅ Won' : '❌ Lost'}</button>
              ))}
              <span className="text-[0.72rem] text-ink-muted">{p.selections.length ? 'Matches from the live data settle by themselves; this marks the whole slip.' : 'Shown in History as won or lost.'}</span>
            </div>
          )}
          {p.audience && p.status !== 'DRAFT' && <div className="mt-2 max-w-md"><AudienceChip post={p} /></div>}
          {p.kind === 'SLIP' && (
            <div className="mt-3 max-w-md">
              <Codes post={p} />
              {can(user, 'predictions.edit') && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" className={btn.small} onClick={async () => { if (await askConfirm('Did you just load these codes on the bookmaker and see the selections?')) await act(() => api.post(`/cc/predictions/posts/${p.id}/codes-check`, { validity: 'VALID' })); }}>I checked: codes load</button>
                  <button type="button" className={btn.small} onClick={() => act(() => api.post(`/cc/predictions/posts/${p.id}/codes-check`, { validity: 'EXPIRED' }))}>I checked: expired</button>
                  <button type="button" className={btn.small} onClick={async () => {
                    const bp = p.codes.betpawa !== null || p.codes.sportybet === null ? await askText('BetPawa code (type NONE to remove it)', p.codes.betpawa ?? '') : undefined;
                    const sb = p.codes.sportybet !== null || p.codes.betpawa === null ? await askText('SportyBet code (type NONE to remove it)', p.codes.sportybet ?? '') : undefined;
                    if (bp === null || sb === null) return;
                    await act(() => api.patch(`/cc/predictions/posts/${p.id}`, { ...(bp !== undefined ? { betpawaCode: /^none$/i.test(bp.trim()) ? null : bp.trim() } : {}), ...(sb !== undefined ? { sportybetCode: /^none$/i.test(sb.trim()) ? null : sb.trim() } : {}) }));
                  }}>Edit codes</button>
                </div>
              )}
            </div>
          )}
          {p.selections.length > 0 && (
            <ul className="mt-3 divide-y divide-[#f4efe6] text-sm">
              {p.selections.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1"><span className="text-xs text-ink-muted">{s.match ? `${s.match.home.name} vs ${s.match.away.name} · ${when(s.match.kickoffAt)}` : s.matchText} · {s.marketLabel}</span><br /><strong>{s.label}</strong></span>
                  {s.odds != null && <span className="text-xs">@ {s.odds.toFixed(2)}{s.bookmaker ? ` (${s.bookmaker})` : ''}</span>}
                  <StatusChip status={s.status} small />
                  {can(user, 'predictions.edit') && s.status === 'PENDING' && <button type="button" className={btn.small} onClick={async () => {
                    const v = await askText(`New odds for “${s.label}” (the old odds stay in the history)`, s.odds?.toString() ?? '');
                    if (!v) return;
                    const n = Number(v); if (!(n >= 1.01)) return void tell('Odds must be 1.01 or more.');
                    await act(() => api.patch(`/cc/predictions/posts/${p.id}`, { odds: [{ selectionId: s.id, odds: n, bookmaker: s.bookmaker }] }));
                  }}>Odds</button>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ))}
    </div>
  );
}

/* ------------------------------- Results verification ------------------------------- */

type VItem = PSelection & { post: { id: string; kind: string; title: string; status: string; outcome: string; imageUrl: string | null }; history: { id: string; kind: string; fromStatus: string | null; toStatus: string | null; actorName: string | null; evidence: string | null; source: string | null; state: string | null; createdAt: string; reviewedName: string | null }[] };
interface VData { items: VItem[]; wholeSlips: { id: string; title: string; imageUrl: string | null; outcome: string; publishedAt: string | null; validUntil?: string | null }[]; requests: { id: string; fromStatus: string; toStatus: string; actorName: string; evidence: string | null; createdAt: string; mine: boolean; selection: { label: string; status: string } | null; post: { title: string } }[] }

const SETTLE_OPTIONS = ['WON', 'LOST', 'VOID', 'POSTPONED', 'UNDER_REVIEW'] as const;

function Verification() {
  const { user } = useSession();
  const [filter, setFilter] = useState<'expired' | 'proposed' | 'pending' | 'review' | 'settled' | 'all'>('proposed');
  const { data, error, reload } = useApi<VData>(`/cc/predictions/verification?filter=${filter}`);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ waitingForReview?: boolean } | unknown>) => {
    setBusy(true);
    try { const r = (await fn()) as { waitingForReview?: boolean } | undefined; if (r && r.waitingForReview) void tell('This result was already settled, so your change was sent for review by the owner or a second admin.'); await reload(); } catch (e) { void tell(errorText(e, 'That did not work.')); } finally { setBusy(false); }
  };
  const settle = async (path: string, status: string, current: string) => {
    const evidence = await askText(`${current === 'PENDING' || current === 'POSTPONED' ? 'Evidence' : 'Reason for changing the settled result'} — e.g. final score 2–1 (FT), corners 11 from the provider, or where you checked`);
    if (evidence === null) return;
    const source = await askText('Source — e.g. TheSportsDB, official league site (Cancel to skip)', '');
    await run(() => api.post(path, { status, evidence: evidence || null, source: source || null }));
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(['proposed', 'pending', 'review', 'settled', 'all'] as const).map((k) => <button key={k} type="button" data-testid={`vf-${k}`} className={`chip ${filter === k ? 'chip-active' : ''}`} onClick={() => setFilter(k)}>{{ expired: '⏰ Time up', proposed: 'Proposed from data', pending: 'Waiting', review: 'Under review', settled: 'Settled', all: 'All' }[k]}</button>)}
        {can(user, 'predictions.edit') && <button type="button" disabled={busy} className={btn.small} onClick={() => run(async () => { const r = await api.post<{ settled?: number; checked?: number; unavailable?: number }>('/cc/predictions/check-results', {}); void tell(`Checked ${r.checked ?? 0} selection(s): ${r.settled ?? 0} settled automatically from the live data${r.unavailable ? `, ${r.unavailable} need a person` : ''}.`); })}>Check finished matches now</button>}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {data?.requests.length ? (
        <Panel title="Change requests (need the owner or a second admin)">
          <ul className="space-y-2 text-sm">
            {data.requests.map((r) => (
              <li key={r.id} className="rounded-xl bg-[#fbf6ec] p-3">
                <p><strong>{r.post.title}</strong>{r.selection ? ` — ${r.selection.label}` : ''}: {r.fromStatus} → <strong>{r.toStatus}</strong></p>
                <p className="text-xs text-ink-muted">Asked by {r.actorName} · {when(r.createdAt)}{r.evidence ? ` · “${r.evidence}”` : ''}</p>
                {can(user, 'predictions.publish') && (!r.mine || user?.role === 'ADMIN') ? (
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={busy} className={btn.small} onClick={async () => { if (await askConfirm(`Approve changing this result to ${r.toStatus}?`)) await run(() => api.post(`/cc/predictions/requests/${r.id}/approve`, {})); }}>Approve</button>
                    <button type="button" disabled={busy} className={btn.smallDanger} onClick={async () => { const note = await askText('Why reject it?', ''); if (note !== null) await run(() => api.post(`/cc/predictions/requests/${r.id}/reject`, { note: note || null })); }}>Reject</button>
                  </div>
                ) : <p className="mt-1 text-xs text-ink-muted">{r.mine ? 'You asked for this — another admin or the owner must decide.' : 'Needs predictions.publish to decide.'}</p>}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {!data ? <p className="text-sm">Loading…</p> : (
        <>
          {data.items.length === 0 && !data.wholeSlips.length && <Panel><p className="text-sm text-ink-muted">Nothing here.</p></Panel>}
          {data.items.map((s) => (
            <Panel key={s.id}>
              <p className="text-xs text-ink-muted">{s.post.kind}{s.match && s.post.title === `${s.match.home.name} vs ${s.match.away.name}` ? '' : ` · ${s.post.title}`} · {s.match ? `${s.match.home.name} vs ${s.match.away.name} · ${when(s.match.kickoffAt)}${s.match.score.home != null ? ` · ${s.match.score.home}–${s.match.score.away}` : ''}` : s.matchText}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2"><strong>{s.marketLabel}: {s.label}</strong><StatusChip status={s.status} small />{s.settledByName && <span className="text-xs text-ink-muted">by {s.settledByName}{s.settledAt ? ` · ${when(s.settledAt)}` : ''}</span>}</div>
              {s.proposedStatus && (
                <div className="mt-2 rounded-xl bg-[#fbf6ec] p-3 text-sm">
                  <p>Proposed from data: <strong>{SELECTION_STATUS_LABELS[s.proposedStatus as keyof typeof SELECTION_STATUS_LABELS] ?? s.proposedStatus}</strong> — {s.proposedValue}</p>
                  <p className="text-xs text-ink-muted">{s.proposedSource} · {when(s.proposedAt)}</p>
                  {can(user, 'predictions.edit') && ['PENDING', 'POSTPONED'].includes(s.status) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} className={btn.small} onClick={() => run(() => api.post(`/cc/predictions/selections/${s.id}/settle`, { status: s.proposedStatus, acceptProposal: true }))}>Approve proposal</button>
                      <button type="button" disabled={busy} className={btn.smallDanger} onClick={async () => { const ev = await askText('Why is the proposal wrong? (it goes Under review)'); if (ev) await run(() => api.post(`/cc/predictions/selections/${s.id}/dispute`, { evidence: ev })); }}>Dispute</button>
                    </div>
                  )}
                </div>
              )}
              {s.evidence && <p className="mt-1 text-xs text-ink-muted">Evidence: {s.evidence}</p>}
              {can(user, 'predictions.edit') && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="self-center text-xs font-semibold text-ink-muted">Set result:</span>
                  {SETTLE_OPTIONS.filter((o) => o !== s.status).map((o) => <button key={o} type="button" disabled={busy} className={btn.small} onClick={() => settle(`/cc/predictions/selections/${s.id}/settle`, o, s.status)}>{SELECTION_STATUS_LABELS[o]}</button>)}
                </div>
              )}
              {s.history.length > 0 && (
                <details className="mt-2 text-xs">
                  <summary className="cursor-pointer font-semibold">Audit trail ({s.history.length})</summary>
                  <ul className="mt-1 space-y-1 text-ink-muted">{s.history.map((h) => <li key={h.id}>{when(h.createdAt)} · {h.kind.replace('_', ' ').toLowerCase()} · {h.fromStatus ?? '—'} → {h.toStatus ?? '—'} · {h.actorName ?? 'Automatic check'}{h.state ? ` · ${h.state.toLowerCase()}` : ''}{h.reviewedName ? ` (reviewed by ${h.reviewedName})` : ''}{h.evidence ? ` · “${h.evidence}”` : ''}{h.source ? ` · ${h.source}` : ''}</li>)}</ul>
                </details>
              )}
            </Panel>
          ))}
          {data.wholeSlips.length > 0 && (
            <Panel title={filter === 'expired' ? 'Slips whose time is up — mark each Won or Lost' : 'Slips settled as a whole (no selections)'}>
              <ul className="space-y-2">
                {data.wholeSlips.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                    {p.imageUrl && <a href={p.imageUrl} target="_blank" rel="noreferrer"><img src={p.imageUrl} alt="" className="h-12 w-10 rounded object-cover" /></a>}
                    <span className="min-w-0 flex-1 font-semibold">{p.title}{p.validUntil && <span className="block text-xs font-normal text-ink-muted">Time up {when(p.validUntil)}</span>}</span><StatusChip status={p.outcome} small />
                    {can(user, 'predictions.edit') && SETTLE_OPTIONS.filter((o) => o !== p.outcome).map((o) => <button key={o} type="button" disabled={busy} className={btn.small} onClick={() => settle(`/cc/predictions/posts/${p.id}/settle`, o, p.outcome)}>{SELECTION_STATUS_LABELS[o]}</button>)}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------- Analytics ------------------------------- */

interface AData {
  range: { from: string; to: string };
  totals: { pageViews: number; uniqueViewers: number; slipViews: number; slipViewers: number; predictionViews: number; predictionViewers: number; tipViews: number; tipViewers: number };
  mostViewedPredictions: { id: string; type: string; title: string; views: number; uniqueViewers: number }[];
  mostViewedSlips: { id: string; type: string; title: string; views: number; uniqueViewers: number }[];
  daily: { day: string; views: number; uniqueViewers: number }[];
  weekly: { week: string; views: number; uniqueViewers: number }[];
  published: { total: number; slips: number; predictions: number; tips: number };
  results: { won: number; lost: number; void: number; pending: number; underReview: number; accuracy: number | null };
  publishers: { id: string; name: string }[];
  note: string;
}

function Analytics() {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(today);
  const [kind, setKind] = useState('');
  const [publisher, setPublisher] = useState('');
  const [q, setQ] = useState('');
  const { data, error } = useApi<AData>(`/cc/predictions/analytics?from=${from}&to=${to}&kind=${kind}&publisher=${publisher}&q=${encodeURIComponent(q)}`);
  const max = useMemo(() => Math.max(1, ...(data?.daily ?? []).map((d) => d.views)), [data]);
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-5">
        <label className="text-xs font-semibold text-ink-muted">From<input className="field mt-1" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-semibold text-ink-muted">To<input className="field mt-1" type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-xs font-semibold text-ink-muted">Content<Select className="field mt-1" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All</option><option value="SLIP">Bet slips</option><option value="PREDICTION">Predictions</option><option value="TIP">Tips</option></Select></label>
        <label className="text-xs font-semibold text-ink-muted">Publisher<Select className="field mt-1" value={publisher} onChange={(e) => setPublisher(e.target.value)}><option value="">Everyone</option>{(data?.publishers ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-ink-muted">Match / competition<input className="field mt-1" placeholder="e.g. Arsenal" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {!data ? <p className="text-sm">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Total views', data.totals.pageViews], ['Unique viewers', data.totals.uniqueViewers],
              ['Slip views', `${data.totals.slipViews} (${data.totals.slipViewers} people)`], ['Tip views', `${data.totals.tipViews} (${data.totals.tipViewers} people)`],
              ['Published', `${data.published.total} (${data.published.slips} slips · ${data.published.predictions} predictions · ${data.published.tips} tips)`],
              ['Won / Lost', `${data.results.won} / ${data.results.lost}`], ['Void / Pending', `${data.results.void} / ${data.results.pending}`],
              ['Accuracy', data.results.accuracy != null ? `${data.results.accuracy}%` : '—'],
            ].map(([l, v]) => <div key={String(l)} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5"><span className="block text-lg font-extrabold">{v}</span><span className="text-xs font-semibold text-ink-muted">{l}</span></div>)}
          </div>
          <Panel title="Daily engagement">
            <div className="flex h-32 items-end gap-[2px]" role="img" aria-label="Views per day">
              {data.daily.map((d) => <div key={d.day} className="flex-1 rounded-t bg-safari-500" style={{ height: `${(d.views / max) * 100}%`, minHeight: d.views ? 2 : 0 }} title={`${d.day}: ${d.views} views, ${d.uniqueViewers} people`} />)}
            </div>
            <div className="mt-1 flex justify-between text-[0.66rem] text-ink-muted"><span>{data.range.from}</span><span>{data.range.to}</span></div>
          </Panel>
          <Panel title="Weekly engagement">
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-ink-muted"><th>Week of</th><th>Views</th><th>Unique viewers</th></tr></thead><tbody>{data.weekly.map((w) => <tr key={w.week} className="border-t border-[#f4efe6]"><td className="py-1">{w.week}</td><td>{w.views}</td><td>{w.uniqueViewers}</td></tr>)}</tbody></table>
          </Panel>
          <div className="grid gap-4 md:grid-cols-2">
            {([['Most viewed predictions', data.mostViewedPredictions], ['Most viewed bet slips', data.mostViewedSlips]] as const).map(([t, rows]) => (
              <Panel key={t} title={t}>{rows.length ? <ol className="space-y-1 text-sm">{rows.map((r, i) => <li key={r.id} className="flex gap-2"><span className="w-5 text-ink-muted">{i + 1}.</span><span className="min-w-0 flex-1 truncate">{r.title}</span><span className="text-xs">{r.views} · {r.uniqueViewers} people</span></li>)}</ol> : <p className="text-sm text-ink-muted">No views in this range.</p>}</Panel>
            ))}
          </div>
          <p className="text-xs text-ink-muted">{data.note}</p>
        </>
      )}
    </div>
  );
}
