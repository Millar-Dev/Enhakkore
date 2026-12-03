'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PREDICTION_MARKETS, SELECTION_STATUS_LABELS, marketSpec, selectionLabel, type MarketSpec } from '@enhakkore/shared';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { askConfirm, askText, tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { Codes, StatusChip, when, type PPost, type PSelection } from '@/components/xp/Predictions';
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
  { key: 'slip', label: 'Upload bet slip' },
  { key: 'create', label: 'Create prediction' },
  { key: 'posts', label: 'Posts' },
  { key: 'verify', label: 'Results verification' },
  { key: 'analytics', label: 'Analytics' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const PICK_LABEL: Record<string, string> = { HOME: 'Home win', DRAW: 'Draw', AWAY: 'Away win', HOME_DRAW: 'Home or draw', AWAY_DRAW: 'Away or draw', HOME_AWAY: 'Home or away', OVER: 'Over', UNDER: 'Under', YES: 'Yes', NO: 'No', ANYTIME: 'Anytime', FIRST: 'First goalscorer', LAST: 'Last goalscorer', CUSTOM: 'Custom' };

interface Overview { posts: { kind: string; status: string; count: number }[]; pendingSelections: number; proposals: number; underReview: number; changeRequests: number; compliance: Compliance; fixtureSearch: boolean }
interface Compliance { confirmed: boolean; confirmedBy: string | null; confirmedAt: string | null; note: string | null }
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
      {tab === 'slip' && <SlipForm onDone={() => setTab('posts')} />}
      {tab === 'create' && <CreatePrediction onDone={() => setTab('posts')} />}
      {tab === 'posts' && <Posts />}
      {tab === 'verify' && <Verification />}
      {tab === 'analytics' && <Analytics />}
    </AdminShell>
  );
}

/* ------------------------------- Overview & compliance ------------------------------- */

function OverviewTab({ onTab }: { onTab: (t: Tab) => void }) {
  const { user } = useSession();
  const { data, error, reload } = useApi<Overview>('/cc/predictions/overview');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = user?.role === 'ADMIN';
  const count = (kind: string, status?: string) => (data?.posts ?? []).filter((p) => p.kind === kind && (!status || p.status === status)).reduce((a, p) => a + p.count, 0);
  const confirm = async (confirmed: boolean) => {
    if (confirmed && !(await askConfirm('Confirm that you have checked the Tanzanian licensing and advertising requirements (Gaming Board of Tanzania) for publishing betting tips, bet slips and bookmaker codes?'))) return;
    setBusy(true);
    try { await api.put('/cc/predictions/compliance', { confirmed, note: note || data?.compliance.note || null }); await reload(); } catch (e) { void tell(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  if (error) return <Panel><p className="text-sm text-danger">{error}</p></Panel>;
  if (!data) return <Panel><p className="text-sm">Loading…</p></Panel>;
  return (
    <div className="space-y-4">
      <Panel title="Compliance (required before publishing)">
        {data.compliance.confirmed ? (
          <p className="rounded-xl bg-safari-50 p-3 text-sm text-safari-700">✓ Confirmed by {data.compliance.confirmedBy} on {when(data.compliance.confirmedAt)}.{data.compliance.note ? ` Note: ${data.compliance.note}` : ''}</p>
        ) : (
          <p className="rounded-xl bg-[#fdf4e3] p-3 text-sm text-warning">Publishing is switched off until the owner confirms the Tanzanian licensing and advertising requirements for betting content (Gaming Board of Tanzania, the Gaming Act and its advertising rules). Drafts can still be prepared.</p>
        )}
        {owner ? (
          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
            <input className="field" placeholder="Note (e.g. licence or advice reference)" value={note} onChange={(e) => setNote(e.target.value)} />
            {data.compliance.confirmed ? <button type="button" disabled={busy} className={btn.danger} onClick={() => confirm(false)}>Withdraw confirmation</button> : <button type="button" disabled={busy} className={btn.green} onClick={() => confirm(true)}>I have confirmed the requirements</button>}
          </div>
        ) : <p className="mt-2 text-xs text-ink-muted">Only the owner can confirm this.</p>}
      </Panel>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Published slips', count('SLIP', 'PUBLISHED'), 'posts'],
          ['Published predictions', count('PREDICTION', 'PUBLISHED'), 'posts'],
          ['Active tips', count('TIP', 'PUBLISHED'), 'posts'],
          ['Drafts', count('SLIP', 'DRAFT') + count('PREDICTION', 'DRAFT'), 'posts'],
          ['Pending selections', data.pendingSelections, 'verify'],
          ['Proposed results', data.proposals, 'verify'],
          ['Under review', data.underReview, 'verify'],
          ['Change requests', data.changeRequests, 'verify'],
        ].map(([label, value, t]) => (
          <button key={String(label)} type="button" onClick={() => onTab(t as Tab)} className="rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-black/5 hover:ring-black/20">
            <span className="block text-2xl font-extrabold">{value}</span><span className="text-xs font-semibold text-ink-muted">{label}</span>
          </button>
        ))}
      </div>
      {!data.fixtureSearch && <Panel><p className="text-sm text-warning">Fixture search needs the paid TheSportsDB key on the API (SPORTSDB_KEY). Until then, “Create prediction” cannot pick matches; bet slips still work.</p></Panel>}
    </div>
  );
}

/* ------------------------------- Selection builder ------------------------------- */

interface Draft {
  key: string; eventId: string | null; matchText: string; fixture: Fx | null;
  market: string; pick: string; line: string; scope: 'MATCH' | 'HOME' | 'AWAY'; playerId: string; playerName: string; label: string;
  odds: string; bookmaker: string; analysis: string; imageUrl: string;
}
const newDraft = (fixture: Fx | null, market = 'MATCH_RESULT'): Draft => ({ key: Math.random().toString(36).slice(2), eventId: fixture ? String(fixture.id) : null, matchText: '', fixture, market, pick: marketSpec(market)!.picks[0]!, line: String(marketSpec(market)!.lines?.[Math.min(2, (marketSpec(market)!.lines?.length ?? 1) - 1)] ?? ''), scope: 'MATCH', playerId: '', playerName: '', label: '', odds: '', bookmaker: '', analysis: '', imageUrl: '' });
const draftOut = (d: Draft) => ({
  eventId: d.eventId, matchText: d.eventId ? null : d.matchText || null, market: d.market, pick: d.pick,
  line: (d.pick === 'OVER' || d.pick === 'UNDER') && d.line ? Number(d.line) : null, scope: d.scope,
  playerId: d.playerId || null, playerName: d.playerName || null, label: d.label || null,
  odds: d.odds ? Number(d.odds) : null, bookmaker: d.bookmaker || null, analysis: d.analysis || null, imageUrl: d.imageUrl || null,
});

function ImagePick({ value, onChange, label = 'Image (optional)' }: { value: string; onChange: (url: string) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div>
      <input ref={ref} type="file" hidden accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) return void tell('Choose an image file.');
        if (file.size > 10 * 1024 * 1024) return void tell('The image is larger than 10 MB.');
        try { const r = await uploadFile('PREDICTION_IMAGE', file, (f) => setBusy(`${Math.round(f * 100)}%`)); if (r.url) onChange(r.url); } catch (err) { void tell(errorText(err, 'Could not upload the image.')); } finally { setBusy(null); }
      }} />
      <div className="flex items-center gap-2">
        {value && <img src={value} alt="" className="h-14 w-14 rounded-lg object-cover" />}
        <button type="button" className={btn.small} onClick={() => ref.current?.click()} disabled={!!busy}>{busy ? `Uploading ${busy}` : value ? 'Replace image' : label}</button>
        {value && <button type="button" className={btn.smallDanger} onClick={() => onChange('')}>Remove</button>}
      </div>
    </div>
  );
}

function SelectionEditor({ d, onChange, onRemove, markets, needFixture }: { d: Draft; onChange: (d: Draft) => void; onRemove: () => void; markets: MarketSpec[]; needFixture: boolean }) {
  const spec = marketSpec(d.market)!;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => onChange({ ...d, [k]: v, ...(k === 'market' ? { pick: marketSpec(v as string)!.picks[0]!, line: String(marketSpec(v as string)!.lines?.[Math.min(2, (marketSpec(v as string)!.lines?.length ?? 1) - 1)] ?? ''), scope: 'MATCH' as const, playerId: '', playerName: '' } : {}) });
  const [players, setPlayers] = useState<{ id: string; name: string; position: string }[] | null>(null);
  useEffect(() => {
    if (d.market !== 'PLAYER_SCORE' || !d.fixture) return;
    setPlayers(null);
    void Promise.all([d.fixture.home.id, d.fixture.away.id].map((id) => api.get<{ items: { id: string; name: string; position: string }[] }>(`/cc/predictions/players?team=${id}`).then((r) => r.items).catch(() => [])))
      .then(([h, a]) => setPlayers([...(h ?? []).map((p) => ({ ...p, name: p.name, position: `${d.fixture!.home.name} · ${p.position}` })), ...(a ?? []).map((p) => ({ ...p, position: `${d.fixture!.away.name} · ${p.position}` }))]));
  }, [d.market, d.fixture]);
  const preview = d.label || selectionLabel({ market: d.market, pick: d.pick, line: d.line ? Number(d.line) : null, scope: d.scope, playerName: d.playerName, home: d.fixture?.home.name, away: d.fixture?.away.name });
  return (
    <div className="rounded-2xl border border-[#eee] p-3" data-testid="selection-editor">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-bold">{d.fixture ? `${d.fixture.home.name} vs ${d.fixture.away.name}` : d.matchText || 'Selection'} — <span className="text-safari-700">{preview || '…'}</span></p>
        <button type="button" className={btn.smallDanger} onClick={onRemove}>Remove</button>
      </div>
      {!d.fixture && !needFixture && <input className="field mb-2" placeholder="Match as written on the slip (e.g. Simba vs Yanga)" value={d.matchText} onChange={(e) => set('matchText', e.target.value)} />}
      <div className="grid gap-2 sm:grid-cols-4">
        <Select className="field" aria-label="Market" value={d.market} onChange={(e) => set('market', e.target.value)}>{markets.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>
        <Select className="field" aria-label="Pick" value={d.pick} onChange={(e) => set('pick', e.target.value)}>{spec.picks.map((p) => <option key={p} value={p}>{d.market === 'MATCH_RESULT' && d.fixture && p !== 'DRAW' ? `${p === 'HOME' ? d.fixture.home.name : d.fixture.away.name} to win` : PICK_LABEL[p]}</option>)}</Select>
        {(d.pick === 'OVER' || d.pick === 'UNDER') ? <input className="field" aria-label="Line" list={`lines-${d.key}`} inputMode="decimal" placeholder="Line" value={d.line} onChange={(e) => set('line', e.target.value)} /> : <span />}
        <datalist id={`lines-${d.key}`}>{(spec.lines ?? []).map((l) => <option key={l} value={l} />)}</datalist>
        {spec.teamScope ? <Select className="field" aria-label="Team" value={d.scope} onChange={(e) => set('scope', e.target.value as Draft['scope'])}><option value="MATCH">Whole match</option><option value="HOME">{d.fixture?.home.name ?? 'Home'} only</option><option value="AWAY">{d.fixture?.away.name ?? 'Away'} only</option></Select> : <span />}
      </div>
      {d.market === 'PLAYER_SCORE' && (
        <div className="mt-2">
          {d.fixture ? (players === null ? <p className="text-xs text-ink-muted">Loading squads…</p> : players.length ? (
            <Select className="field" aria-label="Player" value={d.playerId} onChange={(e) => { const p = players.find((x) => x.id === e.target.value); onChange({ ...d, playerId: p?.id ?? '', playerName: p?.name ?? '' }); }}><option value="">Choose the player…</option>{players.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.position}</option>)}</Select>
          ) : <input className="field" placeholder="Player name (squad not available from the provider)" value={d.playerName} onChange={(e) => set('playerName', e.target.value)} />)
            : <input className="field" placeholder="Player name" value={d.playerName} onChange={(e) => set('playerName', e.target.value)} />}
        </div>
      )}
      {d.market === 'OTHER' && <input className="field mt-2" placeholder="Selection wording (required), e.g. Simba to win both halves" value={d.label} onChange={(e) => set('label', e.target.value)} />}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <input className="field" inputMode="decimal" placeholder="Odds (optional, as shown by the bookmaker)" value={d.odds} onChange={(e) => set('odds', e.target.value)} />
        <input className="field" placeholder="Bookmaker / source of the odds" value={d.bookmaker} onChange={(e) => set('bookmaker', e.target.value)} />
      </div>
      <textarea className="field mt-2 min-h-16" placeholder="Analysis (optional)" value={d.analysis} onChange={(e) => set('analysis', e.target.value)} />
      <div className="mt-2"><ImagePick value={d.imageUrl} onChange={(u) => set('imageUrl', u)} /></div>
      {spec.autoCheck === 'none' && <p className="mt-1 text-xs text-ink-muted">This market is settled by hand.</p>}
      {spec.autoCheck === 'stats' && <p className="mt-1 text-xs text-ink-muted">Proposed automatically only when the provider publishes this statistic for the match; otherwise settled by hand.</p>}
    </div>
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
    <div className="space-y-2 rounded-2xl bg-[#f8faf8] p-3 ring-1 ring-black/5">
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
            <li key={f.id}><button type="button" onClick={() => onPick(f)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#f6f7f6]">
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

/* ------------------------------- Option 2: Create prediction ------------------------------- */

function CreatePrediction({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [fixture, setFixture] = useState<Fx | null>(null);
  const [chosen, setChosen] = useState<string[]>(['MATCH_RESULT']);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = (f: Fx) => setFixture(f);
  const add = () => {
    if (!fixture) return void tell('Choose a match first.');
    if (!chosen.length) return void tell('Choose at least one market.');
    setDrafts((list) => [...list, ...chosen.map((m) => newDraft(fixture, m))]);
  };
  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    if (!drafts.length) return void tell('Add at least one selection.');
    setBusy(true);
    try {
      await api.post('/cc/predictions/predictions', { title: title || null, description: description || null, imageUrl: imageUrl || null, status, selections: drafts.map(draftOut) });
      void tell(status === 'PUBLISHED' ? 'Published.' : 'Saved as a draft.');
      onDone();
    } catch (e) { void tell(errorText(e, 'Could not save.')); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Panel title="Create prediction from a real fixture">
        <FixturePicker onPick={pick} />
        {fixture && (
          <div className="mt-3 rounded-2xl bg-safari-50 p-3">
            <p className="text-sm font-bold">Selected: {fixture.home.name} vs {fixture.away.name} · {when(fixture.date)} · {fixture.league.name}</p>
            <p className="mt-2 text-sm font-bold">3 · Markets</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {PREDICTION_MARKETS.map((m) => <button key={m.key} type="button" aria-pressed={chosen.includes(m.key)} onClick={() => setChosen((c) => (c.includes(m.key) ? c.filter((x) => x !== m.key) : [...c, m.key]))} className={`chip ${chosen.includes(m.key) ? 'chip-active' : ''}`}>{m.label}</button>)}
            </div>
            <button type="button" className={`${btn.gold} mt-3`} onClick={add}>Add {chosen.length} selection{chosen.length === 1 ? '' : 's'} for this match</button>
          </div>
        )}
      </Panel>
      {drafts.length > 0 && (
        <Panel title={`4 · Configure selections (${drafts.length})`}>
          <div className="space-y-3">{drafts.map((d) => <SelectionEditor key={d.key} d={d} markets={PREDICTION_MARKETS} needFixture onChange={(n) => setDrafts((l) => l.map((x) => (x.key === d.key ? n : x)))} onRemove={() => setDrafts((l) => l.filter((x) => x.key !== d.key))} />)}</div>
          <p className="mt-2 text-xs text-ink-muted">You can pick another match above and add its selections too; selections on the same match are shown together on one match card.</p>
        </Panel>
      )}
      {drafts.length > 0 && (
        <Panel title="5 · Publish">
          <div className="grid gap-2">
            <input className="field" placeholder="Title (optional — defaults to the first match)" value={title} onChange={(e) => setTitle(e.target.value)} />
            <textarea className="field min-h-20" placeholder="Overall analysis (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
            <ImagePick value={imageUrl} onChange={setImageUrl} label="Cover image (optional)" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btn.secondary} onClick={() => save('DRAFT')}>Save draft</button>
            {can(user, 'predictions.publish') && <button type="button" disabled={busy} className={btn.green} onClick={() => save('PUBLISHED')}>Publish {drafts.length} selection{drafts.length === 1 ? '' : 's'}</button>}
          </div>
        </Panel>
      )}
    </div>
  );
}

/* ------------------------------- Option 1: Upload bet slip ------------------------------- */

function SlipForm({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const [f, setF] = useState({ title: '', imageUrl: '', betpawa: false, sportybet: false, betpawaCode: '', sportybetCode: '', description: '', stake: '', totalOdds: '', currency: 'TZS', validUntil: '' });
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [pickFixture, setPickFixture] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    if (!f.imageUrl) return void tell('Upload the screenshot of the bet slip.');
    const bookmakers = [f.betpawa && 'BETPAWA', f.sportybet && 'SPORTYBET'].filter(Boolean);
    if (!bookmakers.length) return void tell('Choose the bookmaker: BetPawa, SportyBet or both.');
    setBusy(true);
    try {
      await api.post('/cc/predictions/slips', {
        title: f.title, imageUrl: f.imageUrl, bookmakers, betpawaCode: f.betpawa ? f.betpawaCode : null, sportybetCode: f.sportybet ? f.sportybetCode : null,
        description: f.description || null, stake: f.stake ? Number(f.stake) : null, totalOdds: f.totalOdds ? Number(f.totalOdds) : null, currency: f.currency || null,
        validUntil: f.validUntil ? new Date(f.validUntil).toISOString() : null, status, selections: drafts.map(draftOut),
      });
      void tell(status === 'PUBLISHED' ? 'Bet slip published.' : 'Bet slip saved as a draft.');
      onDone();
    } catch (e) { void tell(errorText(e, 'Could not save the slip.')); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <Panel title="Upload bet slip">
        <div className="grid gap-3">
          <input className="field" placeholder="Title (e.g. Weekend 4-fold)" value={f.title} onChange={(e) => set('title', e.target.value)} aria-label="Title" />
          <div><p className="mb-1 text-sm font-semibold">Screenshot of the slip (required)</p><ImagePick value={f.imageUrl} onChange={(u) => set('imageUrl', u)} label="Upload screenshot" /></div>
          <div>
            <p className="mb-1 text-sm font-semibold">Bookmaker</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={f.betpawa} className={`chip ${f.betpawa ? 'chip-active' : ''}`} onClick={() => set('betpawa', !f.betpawa)}>BetPawa</button>
              <button type="button" aria-pressed={f.sportybet} className={`chip ${f.sportybet ? 'chip-active' : ''}`} onClick={() => set('sportybet', !f.sportybet)}>SportyBet</button>
            </div>
          </div>
          {f.betpawa && <input className="field font-mono uppercase" placeholder="BetPawa booking code — exactly as BetPawa shows it" value={f.betpawaCode} onChange={(e) => set('betpawaCode', e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} aria-label="BetPawa booking code" />}
          {f.sportybet && <input className="field font-mono uppercase" placeholder="SportyBet booking code — exactly as SportyBet shows it" value={f.sportybetCode} onChange={(e) => set('sportybetCode', e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} aria-label="SportyBet booking code" />}
          <p className="text-xs text-ink-muted">Codes are shown to members exactly as typed. They are marked “not checked” until someone loads them on the bookmaker and records the check in Posts.</p>
          <textarea className="field min-h-20" placeholder="Description (optional)" value={f.description} onChange={(e) => set('description', e.target.value)} />
          <div className="grid gap-2 sm:grid-cols-4">
            <input className="field" inputMode="decimal" placeholder="Stake (optional)" value={f.stake} onChange={(e) => set('stake', e.target.value)} />
            <input className="field" placeholder="Currency" value={f.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
            <input className="field" inputMode="decimal" placeholder="Total odds (optional)" value={f.totalOdds} onChange={(e) => set('totalOdds', e.target.value)} />
            <label className="text-xs font-semibold text-ink-muted">Valid until (optional)<input className="field mt-1" type="datetime-local" value={f.validUntil} onChange={(e) => set('validUntil', e.target.value)} /></label>
          </div>
        </div>
      </Panel>
      <Panel title="Selections on the slip (optional)">
        <p className="mb-2 text-xs text-ink-muted">Add the slip’s selections to track and settle them one by one. Without selections, the slip is settled as a whole.</p>
        <div className="space-y-3">{drafts.map((d) => <SelectionEditor key={d.key} d={d} markets={PREDICTION_MARKETS} needFixture={false} onChange={(n) => setDrafts((l) => l.map((x) => (x.key === d.key ? n : x)))} onRemove={() => setDrafts((l) => l.filter((x) => x.key !== d.key))} />)}</div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btn.small} onClick={() => setPickFixture((v) => !v)}>{pickFixture ? 'Close fixture search' : '+ Selection from a real fixture'}</button>
          <button type="button" className={btn.small} onClick={() => setDrafts((l) => [...l, newDraft(null)])}>+ Selection typed from the slip</button>
        </div>
        {pickFixture && <div className="mt-3"><FixturePicker onPick={(fx) => { setDrafts((l) => [...l, newDraft(fx)]); setPickFixture(false); }} /></div>}
      </Panel>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={btn.secondary} onClick={() => save('DRAFT')}>Save draft</button>
        {can(user, 'predictions.publish') && <button type="button" disabled={busy} className={btn.green} onClick={() => save('PUBLISHED')}>Publish bet slip</button>}
      </div>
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
        <Select className="field" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option><option value="SLIP">Bet slips</option><option value="PREDICTION">Predictions</option><option value="TIP">Tips</option></Select>
        <Select className="field" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any status</option><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="HIDDEN">Hidden</option><option value="ARCHIVED">Archived</option></Select>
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
              {can(user, 'predictions.edit') && <button type="button" className={btn.small} onClick={() => act(() => api.post('/cc/predictions/check-results', { postId: p.id }), 'Checked against the provider’s data. See Results verification for any proposals.')}>Check results</button>}
            </div>
          </div>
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
            <ul className="mt-3 divide-y divide-[#f0f0f0] text-sm">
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
interface VData { items: VItem[]; wholeSlips: { id: string; title: string; imageUrl: string | null; outcome: string; publishedAt: string | null }[]; requests: { id: string; fromStatus: string; toStatus: string; actorName: string; evidence: string | null; createdAt: string; mine: boolean; selection: { label: string; status: string } | null; post: { title: string } }[] }

const SETTLE_OPTIONS = ['WON', 'LOST', 'VOID', 'POSTPONED', 'UNDER_REVIEW'] as const;

function Verification() {
  const { user } = useSession();
  const [filter, setFilter] = useState<'proposed' | 'pending' | 'review' | 'settled' | 'all'>('proposed');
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
        {(['proposed', 'pending', 'review', 'settled', 'all'] as const).map((k) => <button key={k} type="button" className={`chip ${filter === k ? 'chip-active' : ''}`} onClick={() => setFilter(k)}>{{ proposed: 'Proposed from data', pending: 'Waiting', review: 'Under review', settled: 'Settled', all: 'All' }[k]}</button>)}
        {can(user, 'predictions.edit') && <button type="button" disabled={busy} className={btn.small} onClick={() => run(async () => { const r = await api.post<{ proposed?: number; checked?: number }>('/cc/predictions/check-results', {}); void tell(`Checked ${r.checked ?? 0} selection(s); ${r.proposed ?? 0} new proposal(s).`); })}>Check finished matches now</button>}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {data?.requests.length ? (
        <Panel title="Change requests (need the owner or a second admin)">
          <ul className="space-y-2 text-sm">
            {data.requests.map((r) => (
              <li key={r.id} className="rounded-xl bg-[#f1ecfd] p-3">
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
                <div className="mt-2 rounded-xl bg-[#e8f1fe] p-3 text-sm">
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
            <Panel title="Slips settled as a whole (no selections)">
              <ul className="space-y-2">
                {data.wholeSlips.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
                    {p.imageUrl && <a href={p.imageUrl} target="_blank" rel="noreferrer"><img src={p.imageUrl} alt="" className="h-12 w-10 rounded object-cover" /></a>}
                    <span className="min-w-0 flex-1 font-semibold">{p.title}</span><StatusChip status={p.outcome} small />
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
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-ink-muted"><th>Week of</th><th>Views</th><th>Unique viewers</th></tr></thead><tbody>{data.weekly.map((w) => <tr key={w.week} className="border-t border-[#f0f0f0]"><td className="py-1">{w.week}</td><td>{w.views}</td><td>{w.uniqueViewers}</td></tr>)}</tbody></table>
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
