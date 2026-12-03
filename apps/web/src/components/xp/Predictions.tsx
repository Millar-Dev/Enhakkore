'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PREDICTION_MARKETS, PREDICTIONS_DISCLAIMER, SELECTION_STATUS_LABELS, marketSpec, type SelectionStatus } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useQueryParam } from '@/lib/useApi';
import { tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { Crest, Loading, NotConnected, StandingsTab, TeamsTab, type League } from './LiveSports';
import { ScoresBoard } from './LiveScores';
import { Chips, Hero, SearchPill } from './LeaguesHub';

/**
 * Sports Predictions & Scores. Official predictions and bet slips published by
 * the Enhakkore team, fixtures and results, leagues, teams and the worldwide
 * Predictions Community. Every fixture, score and result comes from the data
 * provider or is settled by a person; booking codes and odds are exactly as the
 * team typed them. Nothing here is a guarantee.
 */

export const PRED_BASE = '/experiences/predictions';
const GREEN = '#16a34a';

/* ------------------------------- Types ------------------------------- */

export interface PMatch {
  id: string; eventId: string; source: string; sport: string;
  league: { id: string | null; name: string | null; logo: string | null; round: string | null };
  home: { id: string | null; name: string; logo: string | null }; away: { id: string | null; name: string; logo: string | null };
  kickoffAt: string; venue: string | null; status: string; score: { home: number | null; away: number | null };
}
export interface PSelection {
  id: string; market: string; marketLabel: string; pick: string; line: number | null; scope: string; playerName: string | null; label: string;
  odds: number | null; bookmaker: string | null; oddsCheckedAt: string | null; analysis: string | null; imageUrl: string | null; matchText: string | null;
  status: SelectionStatus; settledAt: string | null; match: PMatch | null; oddsHistory: { odds: number; bookmaker: string | null; checkedAt: string }[];
  postId?: string; postTitle?: string; post?: { id: string; kind: string; title: string };
  // Staff only
  proposedStatus?: string | null; proposedValue?: string | null; proposedSource?: string | null; proposedAt?: string | null; settledByName?: string | null; evidence?: string | null;
}
export interface PPost {
  id: string; kind: 'SLIP' | 'PREDICTION' | 'TIP'; title: string; description: string | null; imageUrl: string | null; sport: string;
  codes: { betpawa: string | null; sportybet: string | null; checkedAt: string | null; validity: 'UNKNOWN' | 'VALID' | 'EXPIRED' };
  stake: number | null; totalOdds: number | null; currency: string | null; validUntil: string | null; expired: boolean;
  status: string; outcome: SelectionStatus; settledAt: string | null; publishedAt: string | null; createdAt: string;
  progress: { settled: number; total: number; won: number; lost: number; void: number };
  selections: PSelection[];
  createdByName?: string | null;
}
interface Feed {
  tab: string;
  matches: { match: PMatch; selections: PSelection[]; posts: string[] }[];
  slips: PPost[];
  record: { won: number; lost: number; void: number; pending: number; accuracy: number | null };
  leagues: string[];
}

/* ------------------------------- Small pieces ------------------------------- */

export const when = (iso: string | null | undefined, withDay = true) => (iso ? new Date(iso).toLocaleString('en-GB', { ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' }) : '—');

const STATUS_TONE: Record<string, string> = {
  PENDING: 'bg-[#fff4e6] text-[#b45309]', WON: 'bg-[#dcfce7] text-[#15803d]', LOST: 'bg-[#fde2e4] text-[#be123c]',
  VOID: 'bg-[#eef0f3] text-[#4b5563]', POSTPONED: 'bg-[#e8f1fe] text-[#1d4ed8]', UNDER_REVIEW: 'bg-[#f1ecfd] text-[#5b21b6]',
};
export function StatusChip({ status, small = false }: { status: string; small?: boolean }) {
  const label = SELECTION_STATUS_LABELS[status as SelectionStatus] ?? status.replace(/_/g, ' ').toLowerCase();
  return <span className={`inline-flex shrink-0 items-center rounded-full font-bold ${small ? 'px-2 py-0.5 text-[0.66rem]' : 'px-2.5 py-1 text-[0.72rem]'} ${STATUS_TONE[status] ?? 'bg-[#f2f2f2] text-[#484848]'}`}>{status === 'WON' ? '✓ ' : status === 'LOST' ? '✕ ' : ''}{label}</span>;
}

export function Disclaimer({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`rounded-2xl bg-[#fff8e6] text-[#7a4b00] ring-1 ring-[#f5d48a] ${compact ? 'p-3 text-[0.75rem]' : 'p-4 text-[0.8rem]'}`}>
      <strong>18+ · Play responsibly.</strong> {PREDICTIONS_DISCLAIMER}
    </p>
  );
}

/** Copies text, with a fallback for browsers without the Clipboard API. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

const BOOKIE_TONE: Record<string, { name: string; tone: string }> = {
  betpawa: { name: 'BetPawa', tone: 'from-[#e9f9ee] to-[#d2f3dd] text-[#14532d]' },
  sportybet: { name: 'SportyBet', tone: 'from-[#fdecef] to-[#fbd5dc] text-[#881337]' },
};

/** One bookmaker's booking code with a working Copy Code button. */
export function CodeBox({ bookie, code, disabled }: { bookie: 'betpawa' | 'sportybet'; code: string; disabled?: boolean }) {
  const [copied, setCopied] = useState(false);
  const b = BOOKIE_TONE[bookie]!;
  return (
    <div className={`flex items-center gap-2 rounded-2xl bg-gradient-to-br p-2.5 pl-3 ${b.tone}`} data-testid={`code-${bookie}`}>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.68rem] font-bold uppercase tracking-wide opacity-80">{b.name} booking code</span>
        <span className={`block select-all font-mono text-[1.05rem] font-extrabold tracking-wider ${disabled ? 'line-through opacity-60' : ''}`}>{code}</span>
      </span>
      <button
        type="button"
        onClick={async () => { if (await copyText(code)) { setCopied(true); setTimeout(() => setCopied(false), 1800); } else void tell('Could not copy. Press and hold the code to copy it.'); }}
        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-[0.8rem] font-bold text-[#222] shadow-sm ring-1 ring-black/10 active:scale-95"
        aria-label={`Copy ${b.name} code ${code}`}
      >
        {copied ? '✓ Copied' : '⧉ Copy Code'}
      </button>
    </div>
  );
}

/** Booking codes, shown only for the bookmakers that have one, with their check status. */
export function Codes({ post }: { post: PPost }) {
  const { betpawa, sportybet, checkedAt, validity } = post.codes;
  if (!betpawa && !sportybet) return null;
  const expired = validity === 'EXPIRED';
  return (
    <div className="space-y-2">
      {betpawa && <CodeBox bookie="betpawa" code={betpawa} disabled={expired} />}
      {sportybet && <CodeBox bookie="sportybet" code={sportybet} disabled={expired} />}
      <p className="text-[0.72rem] text-[#717171]">
        {expired ? <span className="font-bold text-[#be123c]">Expired — these codes may no longer load on the bookmaker.</span>
          : validity === 'VALID' && checkedAt ? <span>Checked on the bookmaker by the team · {when(checkedAt)}</span>
            : <span>Not checked since it was posted — load it on the bookmaker to confirm.</span>}
        {post.validUntil && !expired && <> · Valid until {when(post.validUntil)}</>}
      </p>
    </div>
  );
}

function Progress({ p }: { p: PPost['progress'] }) {
  if (!p.total) return null;
  const pct = Math.round((p.settled / p.total) * 100);
  return (
    <div className="mt-2">
      <div className="flex justify-between text-[0.7rem] font-semibold text-[#717171]"><span>{p.settled}/{p.total} settled</span><span>{p.won} won · {p.lost} lost{p.void ? ` · ${p.void} void` : ''}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#eee]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full" style={{ width: `${pct}%`, background: p.lost ? '#e11d48' : GREEN }} /></div>
    </div>
  );
}

function Odds({ s }: { s: PSelection }) {
  if (s.odds == null) return null;
  return <span className="shrink-0 rounded-lg bg-[#f6f7f6] px-2 py-1 text-[0.8rem] font-extrabold tabular-nums text-[#222] ring-1 ring-black/5" title={s.bookmaker ? `${s.bookmaker}${s.oddsCheckedAt ? ` · ${when(s.oddsCheckedAt)}` : ''}` : undefined}>{s.odds.toFixed(2)}</span>;
}

function scoreLine(m: PMatch) {
  const started = new Date(m.kickoffAt).getTime() <= Date.now();
  if (m.score.home != null && m.score.away != null && started) return `${m.score.home} – ${m.score.away}`;
  return new Date(m.kickoffAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** A match with every official selection on it. */
export function MatchCard({ match, selections }: { match: PMatch; selections: PSelection[] }) {
  const done = selections.filter((s) => !['PENDING', 'POSTPONED'].includes(s.status)).length;
  return (
    <li className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5" data-testid="prediction-match">
      <Link href={`${PRED_BASE}/match/${match.id}`} className="block">
        <div className="flex items-center gap-2 border-b border-[#f2f2f2] px-3 py-2 text-[0.72rem] font-semibold text-[#717171]">
          {match.league.logo ? <Crest src={match.league.logo} size={16} /> : <span aria-hidden>🏆</span>}
          <span className="min-w-0 flex-1 truncate">{match.league.name ?? 'Football'}{match.league.round ? ` · ${/^\d+$/.test(match.league.round) ? `Round ${match.league.round}` : match.league.round}` : ''}</span>
          <span>{when(match.kickoffAt)}</span>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-3">
          <span className="flex min-w-0 items-center gap-2"><Crest src={match.home.logo} size={30} /><span className="truncate text-[0.92rem] font-bold">{match.home.name}</span></span>
          <span className="rounded-lg bg-[#f6f7f6] px-2 py-1 text-center text-[0.9rem] font-extrabold tabular-nums">{scoreLine(match)}</span>
          <span className="flex min-w-0 flex-row-reverse items-center gap-2 text-right"><Crest src={match.away.logo} size={30} /><span className="truncate text-[0.92rem] font-bold">{match.away.name}</span></span>
        </div>
        <ul className="space-y-1.5 px-3 pb-3">
          {selections.map((s) => (
            <li key={s.id} className="flex items-center gap-2 rounded-xl bg-[#fafafa] px-2.5 py-2">
              <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-[#717171]">{s.marketLabel}</span><span className="block truncate text-[0.88rem] font-bold">{s.label}</span></span>
              <Odds s={s} />
              <StatusChip status={s.status} small />
            </li>
          ))}
        </ul>
        {selections.length > 1 && <div className="px-3 pb-3"><Progress p={{ settled: done, total: selections.length, won: selections.filter((s) => s.status === 'WON').length, lost: selections.filter((s) => s.status === 'LOST').length, void: selections.filter((s) => s.status === 'VOID').length }} /></div>}
      </Link>
    </li>
  );
}

/** A bet slip: screenshot, booking codes, odds and its progress. */
export function SlipCard({ post }: { post: PPost }) {
  return (
    <li className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5" data-testid="slip-card">
      <div className="flex gap-3 p-3">
        {post.imageUrl && (
          <Link href={`${PRED_BASE}/p/${post.id}`} className="block h-24 w-20 shrink-0 overflow-hidden rounded-xl bg-[#f2f2f2]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={post.imageUrl} alt={`Bet slip: ${post.title}`} className="h-full w-full object-cover" loading="lazy" />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <Link href={`${PRED_BASE}/p/${post.id}`} className="min-w-0 flex-1"><span className="block text-[0.68rem] font-bold uppercase tracking-wide text-[#16a34a]">{post.kind === 'TIP' ? 'Official tip' : 'Bet slip'}</span><span className="line-clamp-2 text-[0.95rem] font-extrabold leading-tight">{post.title}</span></Link>
            <StatusChip status={post.outcome} small />
          </div>
          <p className="mt-1 text-[0.75rem] text-[#717171]">
            {post.selections.length ? `${post.selections.length} selection${post.selections.length === 1 ? '' : 's'}` : 'Slip'}
            {post.totalOdds != null && <> · Total odds <strong className="text-[#222]">{post.totalOdds.toFixed(2)}</strong></>}
            {post.stake != null && <> · Stake {post.currency ?? ''} {post.stake.toLocaleString()}</>}
          </p>
          <p className="text-[0.7rem] text-[#999]">Posted {when(post.publishedAt)}</p>
        </div>
      </div>
      <div className="px-3 pb-3"><Codes post={post} /><Progress p={post.progress} /></div>
    </li>
  );
}

/* ------------------------------- 18+ gate ------------------------------- */

const ADULT_KEY = 'enh.predictions.adult';
export function AdultGate({ children }: { children: ReactNode }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { try { setOk(window.localStorage.getItem(ADULT_KEY) === '1'); } catch { setOk(false); } }, []);
  if (ok === null) return <div className="p-4"><Loading /></div>;
  if (ok) return <>{children}</>;
  return (
    <div className="mx-auto max-w-md px-4 py-8">
      <div className="rounded-3xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5" role="dialog" aria-labelledby="adult-title">
        <span aria-hidden className="text-5xl">🔞</span>
        <h2 id="adult-title" className="mt-3 text-xl font-extrabold">For adults only (18+)</h2>
        <p className="mt-2 text-sm text-[#484848]">Sports predictions and bet slips are for people aged 18 or older. Predictions are opinions and are never guaranteed. Only bet what you can afford to lose.</p>
        <div className="mt-5 grid gap-2">
          <button type="button" onClick={() => { try { window.localStorage.setItem(ADULT_KEY, '1'); } catch { /* private mode */ } setOk(true); }} className="h-12 rounded-full text-[0.95rem] font-bold text-white" style={{ background: GREEN }}>I am 18 or older</button>
          <Link href="/" className="flex h-12 items-center justify-center rounded-full bg-[#f2f2f2] text-[0.95rem] font-bold text-[#222]">Take me back</Link>
        </div>
        <p className="mt-4 text-[0.72rem] text-[#717171]">Need help with gambling? Talk to someone you trust, set limits, or take a break.</p>
      </div>
    </div>
  );
}

/* ------------------------------- Views ------------------------------- */

/** Counts a view once per page visit (the server ignores refreshes within 30 minutes). */
export function useView(subjectType: 'POST' | 'MATCH' | 'TIPS' | 'FEED', id: string | null, kind: 'SLIP' | 'PREDICTION' | 'TIP' | 'FEED' | null) {
  const sent = useRef('');
  useEffect(() => {
    if (!id || !kind || sent.current === `${subjectType}:${id}`) return;
    sent.current = `${subjectType}:${id}`;
    void api.post('/public/predictions/view', { subjectType, id, kind }).catch(() => undefined);
  }, [subjectType, id, kind]);
}

/* ------------------------------- Hub ------------------------------- */

const TABS = [
  ['predictions', 'Predictions'],
  ['fixtures', 'Fixtures & Results'],
  ['leagues', 'Leagues & Standings'],
  ['teams', 'Teams'],
  ['community', 'Predictions Community'],
] as const;
type HubTab = (typeof TABS)[number][0];

export function PredictionsHub({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  const param = useQueryParam('tab');
  const [tab, setTabState] = useState<HubTab>('predictions');
  useEffect(() => { if (param && TABS.some(([k]) => k === param)) setTabState(param as HubTab); }, [param]);
  const setTab = (t: HubTab) => {
    setTabState(t);
    try { window.history.replaceState(null, '', t === 'predictions' ? PRED_BASE : `${PRED_BASE}?tab=${t}`); } catch { /* ignore */ }
  };
  const [q, setQ] = useState('');
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Predictions & Scores" blurb="Official predictions, bet slips, live scores, tables and the Predictions Community.">
        {tab === 'predictions' && <SearchPill value={q} onChange={setQ} placeholder="Search teams, leagues, picks…" />}
      </Hero>
      <nav className="sticky top-0 z-20 border-b border-black/5 bg-[#f6f7f6]/95 backdrop-blur" aria-label="Predictions sections">
        <div className="no-scrollbar mx-auto flex max-w-3xl gap-1.5 overflow-x-auto px-4 py-2" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`h-9 shrink-0 rounded-full px-3.5 text-[0.82rem] font-bold ${tab === k ? 'text-white' : 'bg-white text-[#222] ring-1 ring-black/5'}`} style={tab === k ? { background: GREEN } : undefined}>{label}</button>
          ))}
        </div>
      </nav>
      <div className="mx-auto max-w-3xl px-4 pt-3">
        {tab === 'predictions' && <AdultGate><FeedTab q={q} /></AdultGate>}
        {tab === 'fixtures' && <ScoresBoard />}
        {tab === 'leagues' && (connected ? <><StandingsTab leagues={leagues.filter((l) => l.level !== 'CUP')} /><Link href="/experiences/sports/clubs/leagues" className="mt-4 flex h-12 items-center justify-center rounded-2xl bg-white text-sm font-bold shadow-sm ring-1 ring-black/5">All leagues & competitions ›</Link></> : <NotConnected reason="League tables come from the live data service, which is not connected yet." />)}
        {tab === 'teams' && (connected ? <TeamsTab leagues={leagues.filter((l) => l.level !== 'CUP')} /> : <NotConnected reason="Team lists come from the live data service, which is not connected yet." />)}
        {tab === 'community' && <AdultGate><CommunityTab /></AdultGate>}
      </div>
    </div>
  );
}

/* ------------------------------- Feed ------------------------------- */

const FEED_TABS: ['today' | 'upcoming' | 'live' | 'slips' | 'results', string][] = [['today', "Today's"], ['upcoming', 'Upcoming'], ['live', 'Live / Active'], ['slips', 'Bet Slips'], ['results', 'Results & History']];

function useFeed(sub: string, q: string, market: string, league: string) {
  const [data, setData] = useState<Feed | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    const t = setTimeout(() => {
      const qs = new URLSearchParams({ tab: sub, ...(q.trim() ? { q: q.trim() } : {}), ...(market ? { market } : {}), ...(league ? { league } : {}) });
      void api.get<Feed>(`/public/predictions/feed?${qs}`).then((d) => live && setData(d)).catch((e) => live && setError(e instanceof ApiError ? e.message : 'The predictions could not be loaded.'));
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [sub, q, market, league]);
  return { data, error };
}

function FeedTab({ q }: { q: string }) {
  const [sub, setSub] = useState<(typeof FEED_TABS)[number][0]>('today');
  const [market, setMarket] = useState('');
  const [league, setLeague] = useState('');
  const { data, error } = useFeed(sub, q, market, league);
  useView('FEED', 'feed', 'FEED');
  const [leagues, setLeagues] = useState<string[]>([]);
  useEffect(() => { if (data?.leagues.length) setLeagues(data.leagues); }, [data]);
  const select = 'h-10 w-full appearance-none rounded-xl bg-white px-3 pr-8 text-[0.82rem] font-semibold text-[#222] shadow-sm ring-1 ring-black/5 outline-none';
  return (
    <div>
      <Chips options={FEED_TABS} value={sub} onChange={setSub} />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="relative"><span className="sr-only">Market</span><Select value={market} onChange={(e) => setMarket(e.target.value)} className={select}><option value="">All markets</option>{PREDICTION_MARKETS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></label>
        <label className="relative"><span className="sr-only">League</span><Select value={league} onChange={(e) => setLeague(e.target.value)} className={select}><option value="">All leagues</option>{leagues.map((l) => <option key={l} value={l}>{l}</option>)}</Select></label>
      </div>
      {data && <Record r={data.record} />}
      <div className="mt-3">
        {error ? <p className="rounded-2xl bg-white p-5 text-center text-sm text-[#be123c]">{error}</p> : !data ? <Loading /> : (
          <>
            {sub !== 'slips' && data.matches.length > 0 && <ul className="grid gap-2.5">{data.matches.map((g) => <MatchCard key={g.match.id} match={g.match} selections={g.selections} />)}</ul>}
            {data.slips.length > 0 && (
              <>
                {sub !== 'slips' && <h3 className="mb-2 mt-5 text-[0.95rem] font-extrabold">🎟️ Bet slips</h3>}
                <ul className="grid gap-2.5">{data.slips.map((p) => <SlipCard key={p.id} post={p} />)}</ul>
              </>
            )}
            {!data.matches.length && !data.slips.length && <Empty sub={sub} filtered={!!(q || market || league)} />}
          </>
        )}
      </div>
      <div className="mt-5"><Disclaimer /></div>
    </div>
  );
}

function Empty({ sub, filtered }: { sub: string; filtered: boolean }) {
  const text = filtered ? 'Nothing matches your search or filters.'
    : sub === 'today' ? 'No predictions for today’s matches yet.'
      : sub === 'upcoming' ? 'No upcoming predictions have been published yet.'
        : sub === 'live' ? 'No predicted match is being played right now.'
          : sub === 'slips' ? 'No bet slips have been published yet.'
            : 'No settled predictions yet.';
  return <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">{text}</p>;
}

function Record({ r }: { r: Feed['record'] }) {
  if (!r.won && !r.lost && !r.void) return null;
  return (
    <div className="mt-3 grid grid-cols-4 gap-1.5 rounded-2xl bg-white p-2 text-center shadow-sm ring-1 ring-black/5" aria-label="Official record">
      {[['Won', r.won, '#15803d'], ['Lost', r.lost, '#be123c'], ['Void', r.void, '#4b5563'], ['Accuracy', r.accuracy != null ? `${r.accuracy}%` : '—', '#222']].map(([l, v, c]) => (
        <div key={String(l)}><span className="block text-[1.05rem] font-extrabold" style={{ color: String(c) }}>{v}</span><span className="block text-[0.66rem] font-semibold uppercase tracking-wide text-[#717171]">{l}</span></div>
      ))}
    </div>
  );
}

/* ------------------------------- Community ------------------------------- */

interface CommunityInfo { community: { id: string; slug: string; name: string; members: number } | null; joined?: boolean; canPublishTips: boolean; people?: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }[] }
const C_TABS: ['predictions' | 'tips' | 'slips' | 'results' | 'discussions' | 'members', string][] = [['predictions', 'Predictions'], ['tips', 'Live Odds & Tips'], ['slips', 'Bet Slips'], ['results', 'Results & History'], ['discussions', 'Discussions'], ['members', 'Members']];

function CommunityTab() {
  const { user } = useSession();
  const [info, setInfo] = useState<CommunityInfo | null>(null);
  const [sub, setSub] = useState<(typeof C_TABS)[number][0]>('predictions');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<CommunityInfo>('/public/predictions/community').then(setInfo).catch(() => setInfo({ community: null, canPublishTips: false })), []);
  useEffect(() => { void load(); }, [load, user?.id]);
  const join = async () => {
    if (!info?.community) return;
    if (!user) { window.location.href = `/login?next=${encodeURIComponent(`${PRED_BASE}?tab=community`)}`; return; }
    setBusy(true);
    try { await api.post(`/community/communities/${info.community.slug}/join`, {}); await load(); } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not join.'); } finally { setBusy(false); }
  };
  if (!info) return <Loading />;
  return (
    <div>
      <div className="rounded-2xl bg-gradient-to-br from-[#0c3a1b] to-[#06210f] p-4 text-white shadow-sm">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 text-2xl">🎯</span>
          <span className="min-w-0 flex-1"><span className="block text-[1.05rem] font-extrabold">{info.community?.name ?? 'Predictions Community'}</span><span className="block text-[0.78rem] text-white/80">Worldwide · {info.community ? `${info.community.members.toLocaleString()} member${info.community.members === 1 ? '' : 's'}` : 'opening soon'}</span></span>
          {info.community && (info.joined ? <Link href={`/experiences/communities/${info.community.slug}`} className="inline-flex h-10 items-center rounded-full bg-white px-4 text-[0.82rem] font-bold text-[#14532d]">Open chat</Link>
            : <button type="button" disabled={busy} onClick={join} className="inline-flex h-10 items-center rounded-full bg-white px-4 text-[0.82rem] font-bold text-[#14532d] disabled:opacity-60">{busy ? 'Joining…' : 'Join'}</button>)}
        </div>
        <p className="mt-3 text-[0.75rem] text-white/80">Official predictions, slips and tips come from the Enhakkore team and are marked <strong>Official</strong>. Members’ opinions are in Discussions and are not advice.</p>
      </div>
      <div className="mt-3"><Chips options={C_TABS} value={sub} onChange={setSub} /></div>
      <div className="mt-3">
        {sub === 'predictions' && <OfficialList tab="upcoming" />}
        {sub === 'slips' && <OfficialList tab="slips" />}
        {sub === 'results' && <OfficialList tab="results" />}
        {sub === 'tips' && <TipsTab canPublish={info.canPublishTips} />}
        {sub === 'discussions' && (
          <div className="rounded-2xl bg-white p-5 text-center shadow-sm ring-1 ring-black/5">
            <span aria-hidden className="text-4xl">💬</span>
            <h3 className="mt-2 font-extrabold">Member discussions</h3>
            <p className="mt-1 text-sm text-[#717171]">Talk about matches and share your own views with members worldwide. Members’ posts are their own opinions, not official predictions.</p>
            {info.community ? (info.joined ? <Link href={`/experiences/communities/${info.community.slug}`} className="mt-4 inline-flex h-11 items-center rounded-full px-5 text-sm font-bold text-white" style={{ background: GREEN }}>Open the community chat</Link>
              : <button type="button" onClick={join} disabled={busy} className="mt-4 inline-flex h-11 items-center rounded-full px-5 text-sm font-bold text-white disabled:opacity-60" style={{ background: GREEN }}>{user ? 'Join to take part' : 'Sign in to join'}</button>)
              : <p className="mt-3 text-sm text-[#717171]">The community is being set up.</p>}
          </div>
        )}
        {sub === 'members' && (
          <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
            <p className="px-1 pb-2 text-sm font-bold">{info.community?.members.toLocaleString() ?? 0} members{info.people?.length ? ' · newest' : ''}</p>
            {info.people?.length ? (
              <ul className="divide-y divide-[#f2f2f2]">
                {info.people.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-1 py-2">
                    {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" /> : <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e9f9ee] font-bold text-[#15803d]">{p.name.slice(0, 1)}</span>}
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{p.name}</span>{p.username && <span className="block text-xs text-[#717171]">@{p.username}</span>}</span>
                    {['OWNER', 'ADMIN'].includes(p.role) && <span className="rounded-full bg-[#e9f9ee] px-2 py-0.5 text-[0.66rem] font-bold text-[#15803d]">{p.role === 'OWNER' ? 'Owner' : 'Admin'}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="p-4 text-center text-sm text-[#717171]">No members yet — be the first to join.</p>}
          </div>
        )}
      </div>
      <div className="mt-5"><Disclaimer compact /></div>
    </div>
  );
}

function OfficialList({ tab }: { tab: string }) {
  const { data, error } = useFeed(tab, '', '', '');
  if (error) return <p className="rounded-2xl bg-white p-5 text-center text-sm text-[#be123c]">{error}</p>;
  if (!data) return <Loading />;
  return (
    <div>
      {data && tab === 'results' && <Record r={data.record} />}
      <div className="mt-2 space-y-2.5">
        {tab !== 'slips' && data.matches.length > 0 && <ul className="grid gap-2.5">{data.matches.map((g) => <MatchCard key={g.match.id} match={g.match} selections={g.selections} />)}</ul>}
        {data.slips.length > 0 && <ul className="grid gap-2.5">{data.slips.map((p) => <SlipCard key={p.id} post={p} />)}</ul>}
        {!data.matches.length && !data.slips.length && <Empty sub={tab} filtered={false} />}
      </div>
    </div>
  );
}

/* ------------------------------- Tips ------------------------------- */

function TipsTab({ canPublish }: { canPublish: boolean }) {
  const [data, setData] = useState<{ active: PPost[]; expired: PPost[] } | null>(null);
  const [showForm, setShowForm] = useState(false);
  const load = useCallback(() => api.get<{ active: PPost[]; expired: PPost[] }>('/public/predictions/tips').then(setData).catch(() => setData({ active: [], expired: [] })), []);
  useEffect(() => { void load(); }, [load]);
  useView('TIPS', 'tips', 'TIP');
  return (
    <div>
      {canPublish && (
        <div className="mb-3">
          {showForm ? <TipForm onDone={() => { setShowForm(false); void load(); }} onCancel={() => setShowForm(false)} /> : <button type="button" onClick={() => setShowForm(true)} className="flex h-11 w-full items-center justify-center rounded-2xl text-sm font-bold text-white" style={{ background: GREEN }}>+ Publish an official tip</button>}
        </div>
      )}
      {!data ? <Loading /> : (
        <>
          {data.active.length ? <ul className="grid gap-2.5">{data.active.map((t) => <TipCard key={t.id} tip={t} canEdit={canPublish} onChange={load} />)}</ul> : <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">No active tips right now.</p>}
          {data.expired.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-[0.9rem] font-extrabold text-[#717171]">Expired tips</h3>
              <ul className="grid gap-2.5 opacity-75">{data.expired.map((t) => <TipCard key={t.id} tip={t} canEdit={false} onChange={load} />)}</ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

function TipCard({ tip, canEdit, onChange }: { tip: PPost; canEdit: boolean; onChange: () => void }) {
  const s = tip.selections[0];
  const [edit, setEdit] = useState(false);
  const [odds, setOdds] = useState('');
  const [bookie, setBookie] = useState(s?.bookmaker ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(odds);
    if (!(n >= 1.01)) return void tell('Type the new odds (1.01 or more).');
    setBusy(true);
    try { await api.post(`/community/predictions/tips/${tip.id}/odds`, { odds: n, bookmaker: bookie || null }); setEdit(false); setOdds(''); onChange(); } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not update the odds.'); } finally { setBusy(false); }
  };
  const hide = async () => {
    setBusy(true);
    try { await api.post(`/community/predictions/tips/${tip.id}/hide`, {}); onChange(); } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not hide the tip.'); } finally { setBusy(false); }
  };
  return (
    <li className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5" data-testid="tip-card">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-bold uppercase tracking-wide text-[#16a34a]">Official tip{tip.expired ? ' · expired' : ''}</span><span className="block text-[0.95rem] font-extrabold leading-tight">{tip.title}</span></span>
        {s && <StatusChip status={s.status} small />}
      </div>
      {s && (
        <div className="mt-2 flex items-center gap-2 rounded-xl bg-[#fafafa] px-2.5 py-2">
          <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-[#717171]">{s.match ? `${s.match.home.name} vs ${s.match.away.name}` : s.matchText ?? s.marketLabel}</span><span className="block text-[0.88rem] font-bold">{s.label}</span></span>
          <Odds s={s} />
        </div>
      )}
      {tip.description && <p className="mt-2 whitespace-pre-line text-[0.82rem] text-[#484848]">{tip.description}</p>}
      {s && s.oddsHistory.length > 0 && (
        <details className="mt-2 text-[0.75rem] text-[#717171]">
          <summary className="cursor-pointer font-semibold">Odds history ({s.oddsHistory.length})</summary>
          <ul className="mt-1 space-y-0.5">{s.oddsHistory.map((o, i) => <li key={i} className="flex justify-between"><span>{when(o.checkedAt)}{o.bookmaker ? ` · ${o.bookmaker}` : ''}</span><strong className="tabular-nums text-[#222]">{o.odds.toFixed(2)}</strong></li>)}</ul>
        </details>
      )}
      <p className="mt-1 text-[0.7rem] text-[#999]">{tip.validUntil ? `${tip.expired ? 'Expired' : 'Expires'} ${when(tip.validUntil)}` : ''}</p>
      {canEdit && !tip.expired && (
        edit ? (
          <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2">
            <input inputMode="decimal" value={odds} onChange={(e) => setOdds(e.target.value)} placeholder="New odds" aria-label="New odds" className="h-10 rounded-xl border border-[#ddd] px-3 text-sm" />
            <input value={bookie} onChange={(e) => setBookie(e.target.value)} placeholder="Bookmaker" aria-label="Bookmaker" className="h-10 rounded-xl border border-[#ddd] px-3 text-sm" />
            <button type="button" disabled={busy} onClick={save} className="h-10 rounded-xl px-3 text-sm font-bold text-white disabled:opacity-60" style={{ background: GREEN }}>Save</button>
          </div>
        ) : (
          <div className="mt-2 flex gap-2"><button type="button" onClick={() => setEdit(true)} className="h-9 rounded-full bg-[#f2f2f2] px-3 text-xs font-bold">Update odds</button><button type="button" disabled={busy} onClick={hide} className="h-9 rounded-full bg-[#fde2e4] px-3 text-xs font-bold text-[#be123c]">Hide tip</button></div>
        )
      )}
    </li>
  );
}

const PICK_LABEL: Record<string, string> = { HOME: 'Home', DRAW: 'Draw', AWAY: 'Away', HOME_DRAW: 'Home or draw', AWAY_DRAW: 'Away or draw', HOME_AWAY: 'Home or away', OVER: 'Over', UNDER: 'Under', YES: 'Yes', NO: 'No', ANYTIME: 'Anytime', FIRST: 'First', LAST: 'Last', CUSTOM: 'Custom' };

function TipForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ title: '', matchText: '', market: 'MATCH_RESULT', pick: 'HOME', line: '', label: '', odds: '', bookmaker: '', expiresAt: '', description: '' });
  const [busy, setBusy] = useState(false);
  const spec = useMemo(() => marketSpec(f.market)!, [f.market]);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'market' ? { pick: marketSpec(v)!.picks[0]!, line: '' } : {}) }));
  const submit = async () => {
    if (!f.expiresAt) return void tell('Set when the tip expires.');
    setBusy(true);
    try {
      await api.post('/community/predictions/tips', {
        title: f.title, description: f.description || null, expiresAt: new Date(f.expiresAt).toISOString(),
        selection: { matchText: f.matchText, market: f.market, pick: f.pick, line: f.line ? Number(f.line) : null, label: f.label || null, odds: f.odds ? Number(f.odds) : null, bookmaker: f.bookmaker || null, scope: 'MATCH' },
      });
      onDone();
    } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not publish the tip.'); } finally { setBusy(false); }
  };
  const input = 'h-11 w-full rounded-xl border border-[#ddd] bg-white px-3 text-sm';
  return (
    <div className="space-y-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
      <p className="text-sm font-extrabold">New official tip</p>
      <input className={input} placeholder="Title (e.g. Late value on the derby)" value={f.title} onChange={(e) => set('title', e.target.value)} aria-label="Title" />
      <input className={input} placeholder="Match (as it appears, e.g. Simba vs Yanga)" value={f.matchText} onChange={(e) => set('matchText', e.target.value)} aria-label="Match" />
      <div className="grid grid-cols-2 gap-2">
        <Select className={input} value={f.market} onChange={(e) => set('market', e.target.value)} aria-label="Market">{PREDICTION_MARKETS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>
        <Select className={input} value={f.pick} onChange={(e) => set('pick', e.target.value)} aria-label="Pick">{spec.picks.map((p) => <option key={p} value={p}>{PICK_LABEL[p]}</option>)}</Select>
      </div>
      {(f.pick === 'OVER' || f.pick === 'UNDER') && <input className={input} inputMode="decimal" placeholder={`Line (e.g. ${spec.lines?.[2] ?? 2.5})`} value={f.line} onChange={(e) => set('line', e.target.value)} aria-label="Line" />}
      {(f.market === 'OTHER' || f.market === 'PLAYER_SCORE' || ['MATCH_RESULT', 'DOUBLE_CHANCE'].includes(f.market)) && <input className={input} placeholder={f.market === 'OTHER' ? 'Selection (required)' : 'Selection wording (e.g. Simba to win)'} value={f.label} onChange={(e) => set('label', e.target.value)} aria-label="Selection" />}
      <div className="grid grid-cols-2 gap-2">
        <input className={input} inputMode="decimal" placeholder="Odds (optional)" value={f.odds} onChange={(e) => set('odds', e.target.value)} aria-label="Odds" />
        <input className={input} placeholder="Bookmaker / source" value={f.bookmaker} onChange={(e) => set('bookmaker', e.target.value)} aria-label="Bookmaker" />
      </div>
      <label className="block text-xs font-semibold text-[#717171]">Expires<input type="datetime-local" className={`${input} mt-1`} value={f.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} /></label>
      <textarea className="min-h-20 w-full rounded-xl border border-[#ddd] p-3 text-sm" placeholder="Short analysis (optional)" value={f.description} onChange={(e) => set('description', e.target.value)} aria-label="Analysis" />
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={submit} className="h-11 flex-1 rounded-full text-sm font-bold text-white disabled:opacity-60" style={{ background: GREEN }}>{busy ? 'Publishing…' : 'Publish tip'}</button><button type="button" onClick={onCancel} className="h-11 rounded-full bg-[#f2f2f2] px-4 text-sm font-bold">Cancel</button></div>
    </div>
  );
}

/* ------------------------------- Detail pages ------------------------------- */

export function PredictionMatchPage({ id }: { id: string }) {
  const [data, setData] = useState<{ match: PMatch; live: { fixture?: { statusText?: string; live?: boolean; finished?: boolean; minute?: number | null; score?: { home: number | null; away: number | null } } } | null; selections: PSelection[]; posts: { id: string; kind: string; title: string; description: string | null; imageUrl: string | null; publishedAt: string | null; outcome: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.get<NonNullable<typeof data>>(`/public/predictions/match/${id}`).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the match.')); }, [id]);
  useView('MATCH', data ? data.match.id : null, data ? 'PREDICTION' : null);
  if (error) return <div className="mx-auto max-w-3xl px-4 pt-24"><p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">{error}</p><Link href={PRED_BASE} className="mt-3 block text-center text-sm font-bold text-[#16a34a]">‹ All predictions</Link></div>;
  if (!data) return <div className="mx-auto max-w-3xl px-4 pt-24"><Loading /></div>;
  const m = data.match;
  const fx = data.live?.fixture;
  const score = fx?.score && fx.score.home != null ? fx.score : m.score.home != null ? m.score : null;
  const done = data.selections.filter((s) => !['PENDING', 'POSTPONED'].includes(s.status)).length;
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-10">
      <section className="relative overflow-hidden bg-[#06210f] px-4 pb-5 pt-[calc(4.25rem+env(safe-area-inset-top))] text-white">
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_115%,#1f8f3a_0%,transparent_60%),linear-gradient(180deg,#0b1d12_0%,#0c3a1b_100%)]" />
        <div className="relative mx-auto max-w-3xl text-center">
          <p className="text-xs font-semibold text-white/80">{m.league.name ?? 'Football'}{m.league.round ? ` · ${/^\d+$/.test(m.league.round) ? `Round ${m.league.round}` : m.league.round}` : ''}</p>
          <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <span className="flex flex-col items-center gap-2"><span className="rounded-2xl bg-white p-2"><Crest src={m.home.logo} size={48} /></span><span className="text-sm font-bold">{m.home.name}</span></span>
            <span className="text-center">{score ? <span className="text-3xl font-extrabold tabular-nums">{score.home} – {score.away}</span> : <span className="text-lg font-extrabold">{new Date(m.kickoffAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}<span className="mt-1 block text-[0.72rem] text-white/80">{fx?.live ? `● Live${fx.minute ? ` ${fx.minute}'` : ''}` : fx?.statusText ?? when(m.kickoffAt)}</span></span>
            <span className="flex flex-col items-center gap-2"><span className="rounded-2xl bg-white p-2"><Crest src={m.away.logo} size={48} /></span><span className="text-sm font-bold">{m.away.name}</span></span>
          </div>
          <p className="mt-3 text-[0.72rem] text-white/75">Kick-off {when(m.kickoffAt)}{m.venue ? ` · ${m.venue}` : ''}</p>
          {m.source === 'THESPORTSDB' && <Link href={`/experiences/sports/clubs/match/${m.eventId}`} className="mt-3 inline-flex h-9 items-center rounded-full bg-white/15 px-4 text-xs font-bold">Stats, lineups & H2H ›</Link>}
        </div>
      </section>
      <div className="mx-auto max-w-3xl space-y-3 px-4 pt-4">
        <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
          <div className="flex items-center justify-between"><h2 className="text-[1rem] font-extrabold">Official predictions</h2><span className="text-xs font-semibold text-[#717171]">{done}/{data.selections.length} settled</span></div>
          <ul className="mt-2 space-y-2">
            {data.selections.map((s) => (
              <li key={s.id} className="rounded-xl bg-[#fafafa] p-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-[#717171]">{s.marketLabel}{s.post?.kind === 'SLIP' ? ' · on a bet slip' : ''}</span><span className="block text-[0.92rem] font-bold">{s.label}</span></span>
                  <Odds s={s} />
                  <StatusChip status={s.status} small />
                </div>
                {(s.odds != null || s.bookmaker) && <p className="mt-1 text-[0.7rem] text-[#717171]">{s.odds != null ? `Odds ${s.odds.toFixed(2)}` : ''}{s.bookmaker ? ` · ${s.bookmaker}` : ''}{s.oddsCheckedAt ? ` · checked ${when(s.oddsCheckedAt)}` : ''} — odds change; check the bookmaker.</p>}
                {s.analysis && <p className="mt-1.5 whitespace-pre-line text-[0.82rem] text-[#484848]">{s.analysis}</p>}
                {s.imageUrl && <img src={s.imageUrl} alt="" className="mt-2 max-h-64 w-full rounded-xl object-cover" loading="lazy" />}
                {s.settledAt && <p className="mt-1 text-[0.7rem] text-[#999]">Settled {when(s.settledAt)}</p>}
              </li>
            ))}
          </ul>
        </div>
        {data.posts.filter((p) => p.description || p.imageUrl).map((p) => (
          <div key={p.id} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
            <p className="text-[0.68rem] font-bold uppercase tracking-wide text-[#16a34a]">{p.kind === 'SLIP' ? 'From a bet slip' : 'Analysis'}</p>
            <Link href={`${PRED_BASE}/p/${p.id}`} className="block font-extrabold">{p.title}</Link>
            {p.description && <p className="mt-1 whitespace-pre-line text-[0.85rem] text-[#484848]">{p.description}</p>}
            {p.imageUrl && <img src={p.imageUrl} alt="" className="mt-2 max-h-72 w-full rounded-xl object-cover" loading="lazy" />}
          </div>
        ))}
        <Disclaimer compact />
      </div>
    </div>
  );
}

export function PredictionPostPage({ id }: { id: string }) {
  const [post, setPost] = useState<(PPost & { history: { selectionId: string | null; fromStatus: string | null; toStatus: string | null; createdAt: string; source: string | null }[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.get<NonNullable<typeof post>>(`/public/predictions/post/${id}`).then(setPost).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load this.')); }, [id]);
  useView('POST', post?.id ?? null, post?.kind ?? null);
  if (error) return <div className="mx-auto max-w-3xl px-4 pt-24"><p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">{error}</p><Link href={PRED_BASE} className="mt-3 block text-center text-sm font-bold text-[#16a34a]">‹ All predictions</Link></div>;
  if (!post) return <div className="mx-auto max-w-3xl px-4 pt-24"><Loading /></div>;
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-10">
      <Hero title={post.title} blurb={post.kind === 'SLIP' ? 'Official bet slip' : post.kind === 'TIP' ? 'Official tip' : 'Official prediction'} />
      <div className="mx-auto max-w-3xl space-y-3 px-4 pt-4">
        <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
          <div className="flex items-center gap-2"><span className="flex-1 text-sm text-[#717171]">Posted {when(post.publishedAt)}</span><StatusChip status={post.outcome} /></div>
          {post.totalOdds != null && <p className="mt-1 text-sm">Total odds <strong>{post.totalOdds.toFixed(2)}</strong>{post.stake != null ? ` · Stake ${post.currency ?? ''} ${post.stake.toLocaleString()}` : ''}</p>}
          <Progress p={post.progress} />
          <div className="mt-3"><Codes post={post} /></div>
        </div>
        {post.imageUrl && <a href={post.imageUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5"><img src={post.imageUrl} alt={`Bet slip: ${post.title}`} className="max-h-[32rem] w-full object-contain" /></a>}
        {post.description && <p className="whitespace-pre-line rounded-2xl bg-white p-3 text-[0.88rem] text-[#484848] shadow-sm ring-1 ring-black/5">{post.description}</p>}
        {post.selections.length > 0 && (
          <div className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/5">
            <h2 className="font-extrabold">Selections</h2>
            <ul className="mt-2 space-y-2">
              {post.selections.map((s) => (
                <li key={s.id} className="rounded-xl bg-[#fafafa] p-2.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-[#717171]">{s.match ? <Link href={`${PRED_BASE}/match/${s.match.id}`} className="underline-offset-2 hover:underline">{s.match.home.name} vs {s.match.away.name} · {when(s.match.kickoffAt)}</Link> : s.matchText ?? s.marketLabel}</span>
                      <span className="block text-[0.9rem] font-bold">{s.label}</span>
                    </span>
                    <Odds s={s} />
                    <StatusChip status={s.status} small />
                  </div>
                  {s.analysis && <p className="mt-1 text-[0.8rem] text-[#484848]">{s.analysis}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {post.history.length > 0 && (
          <div className="rounded-2xl bg-white p-3 text-[0.78rem] shadow-sm ring-1 ring-black/5">
            <h2 className="text-sm font-extrabold">Result history</h2>
            <ul className="mt-1 space-y-1 text-[#484848]">{post.history.map((h, i) => <li key={i}>{when(h.createdAt)} · {post.selections.find((s) => s.id === h.selectionId)?.label ?? 'Slip'}: {(h.fromStatus ?? '').toLowerCase()} → <strong>{(h.toStatus ?? '').toLowerCase().replace('_', ' ')}</strong>{h.source ? ` (${h.source})` : ''}</li>)}</ul>
          </div>
        )}
        <Disclaimer compact />
      </div>
    </div>
  );
}
