'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PREDICTION_MARKETS, PREDICTIONS_DISCLAIMER, SELECTION_STATUS_LABELS, marketSpec, selectionLabel, type SelectionStatus } from '@enhakkore/shared';
import { SlipTicket, awaitingResult, legText, slipBadge } from './SlipTicket';
import { MarketPicker, TeamInput, blankPick, pickPayload, pickProblem, type PickValue } from './MarketPicker';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useQueryParam } from '@/lib/useApi';
import { tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { Crest, FixturesTab, LeagueList, Loading, NotConnected, StandingsTab, TeamsTab, type League } from './LiveSports';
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
  stake: number | null; totalOdds: number | null; currency: string | null; validFrom?: string | null; validUntil: string | null; expired: boolean;
  status: string; outcome: SelectionStatus; settledAt: string | null; publishedAt: string | null; createdAt: string;
  progress: { settled: number; total: number; won: number; lost: number; void: number };
  selections: PSelection[];
  createdByName?: string | null;
  /** Bet slips: ACTIVE, AWAITING (verification), SETTLED (verified), DRAFT. */
  lifecycle?: 'DRAFT' | 'ACTIVE' | 'AWAITING' | 'SETTLED' | null;
  awaitingSince?: string | null; verifiedAt?: string | null; expiryTimeZone?: string | null; voidRule?: string | null;
  // Staff only
  verifiedByName?: string | null; settlementNote?: string | null; reminderMinutes?: number | null; actualOutcome?: SelectionStatus;
  /** Predictions admins and the owner only. */
  audience?: Audience;
}
export interface Audience { views: number; viewers: number; copies: number; copiers: number }
interface Feed {
  tab: string;
  matches: { match: PMatch; selections: PSelection[]; posts: string[] }[];
  slips: PPost[];
  record: { won: number; lost: number; void: number; pending: number; accuracy: number | null };
  leagues: string[];
  history?: PPost[];
  slipRecord?: { won: number; lost: number };
  staff?: boolean;
}

/* ------------------------------- Small pieces ------------------------------- */

export const when = (iso: string | null | undefined, withDay = true) => (iso ? new Date(iso).toLocaleString('en-GB', { ...(withDay ? { weekday: 'short', day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' }) : '—');

const STATUS_TONE: Record<string, string> = {
  PENDING: 'bg-ds-primary-soft text-ds-primary-strong', WON: 'bg-ds-success-soft text-ds-success', LOST: 'bg-ds-danger-soft text-ds-danger',
  VOID: 'bg-ds-surface-sunken text-ds-ink-muted', POSTPONED: 'bg-ds-primary-soft text-ds-primary-strong', UNDER_REVIEW: 'bg-ds-primary-soft text-ds-primary-strong',
};
export function StatusChip({ status, small = false }: { status: string; small?: boolean }) {
  const label = SELECTION_STATUS_LABELS[status as SelectionStatus] ?? status.replace(/_/g, ' ').toLowerCase();
  return <span className={`inline-flex shrink-0 items-center rounded-full font-bold ${small ? 'px-2 py-0.5 text-[0.66rem]' : 'px-2.5 py-1 text-[0.72rem]'} ${STATUS_TONE[status] ?? 'bg-ds-surface-sunken text-ds-ink'}`}>{status === 'WON' ? '✓ ' : status === 'LOST' ? '✕ ' : ''}{label}</span>;
}

export function Disclaimer({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`rounded-2xl bg-ds-primary-soft text-ds-citrus-ink ring-1 ring-ds-primary ${compact ? 'p-3 text-[0.75rem]' : 'p-4 text-[0.8rem]'}`}>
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
  betpawa: { name: 'BetPawa', tone: 'from-ds-success-soft to-ds-success-soft text-ds-success' },
  sportybet: { name: 'SportyBet', tone: 'from-ds-coral-soft to-ds-coral-soft text-ds-coral-ink' },
};

/** One bookmaker's booking code with a working Copy Code button. */
export function CodeBox({ bookie, code, disabled, postId }: { bookie: 'betpawa' | 'sportybet'; code: string; disabled?: boolean; postId?: string }) {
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
        onClick={async () => {
          if (await copyText(code)) {
            setCopied(true); setTimeout(() => setCopied(false), 1800);
            if (postId) void api.post('/public/predictions/audience', { postId, action: 'COPY', bookmaker: bookie }).catch(() => undefined);
          } else void tell('Could not copy. Press and hold the code to copy it.');
        }}
        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-ds-surface-raised px-3.5 text-[0.8rem] font-bold text-ds-ink shadow-ds-1 ring-1 ring-ds-line active:scale-95"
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
      {/* Slips keep their copy buttons in History; the note says the code may no longer load. */}
      {betpawa && <CodeBox bookie="betpawa" code={betpawa} disabled={expired && !post.lifecycle} postId={post.id} />}
      {sportybet && <CodeBox bookie="sportybet" code={sportybet} disabled={expired && !post.lifecycle} postId={post.id} />}
      <p className="text-[0.72rem] text-ds-ink-muted">
        {expired ? <span className="font-bold text-ds-danger">Expired — these codes may no longer load on the bookmaker.</span>
          : validity === 'VALID' && checkedAt ? <span>Checked on the bookmaker by the team · {when(checkedAt)}</span>
            : <span>Not checked since it was posted — load it on the bookmaker to confirm.</span>}
        {!expired && (post.validFrom || post.validUntil) && <> · Valid {validRange(post.validFrom ?? null, post.validUntil)}</>}
      </p>
    </div>
  );
}

function Progress({ p }: { p: PPost['progress'] }) {
  if (!p.total) return null;
  const pct = Math.round((p.settled / p.total) * 100);
  return (
    <div className="mt-2">
      <div className="flex justify-between text-[0.7rem] font-semibold text-ds-ink-muted"><span>{p.settled}/{p.total} settled</span><span>{p.won} won · {p.lost} lost{p.void ? ` · ${p.void} void` : ''}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ds-surface-sunken" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full" style={{ width: `${pct}%`, background: p.lost ? 'var(--ds-danger)' : 'var(--ds-success)' }} /></div>
    </div>
  );
}

function Odds({ s }: { s: PSelection }) {
  if (s.odds == null) return null;
  return <span className="shrink-0 rounded-lg bg-ds-surface-sunken px-2 py-1 text-[0.8rem] font-extrabold tabular-nums text-ds-ink ring-1 ring-ds-line" title={s.bookmaker ? `${s.bookmaker}${s.oddsCheckedAt ? ` · ${when(s.oddsCheckedAt)}` : ''}` : undefined}>{s.odds.toFixed(2)}</span>;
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
    <li className="overflow-hidden rounded-2xl bg-ds-surface-raised shadow-ds-1 ring-1 ring-ds-line" data-testid="prediction-match">
      <Link href={`${PRED_BASE}/match/${match.id}`} className="block">
        <div className="flex items-center gap-2 border-b border-ds-line px-3 py-2 text-[0.72rem] font-semibold text-ds-ink-muted">
          {match.league.logo ? <Crest src={match.league.logo} size={16} /> : <span aria-hidden>🏆</span>}
          <span className="min-w-0 flex-1 truncate">{match.league.name ?? 'Football'}{match.league.round ? ` · ${/^\d+$/.test(match.league.round) ? `Round ${match.league.round}` : match.league.round}` : ''}</span>
          <span>{when(match.kickoffAt)}</span>
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-3">
          <span className="flex min-w-0 items-center gap-2"><Crest src={match.home.logo} size={30} /><span className="truncate text-[0.92rem] font-bold">{match.home.name}</span></span>
          <span className="rounded-lg bg-ds-surface-sunken px-2 py-1 text-center text-[0.9rem] font-extrabold tabular-nums">{scoreLine(match)}</span>
          <span className="flex min-w-0 flex-row-reverse items-center gap-2 text-right"><Crest src={match.away.logo} size={30} /><span className="truncate text-[0.92rem] font-bold">{match.away.name}</span></span>
        </div>
        <ul className="space-y-1.5 px-3 pb-3">
          {selections.map((s) => (
            <li key={s.id} className="flex items-center gap-2 rounded-xl bg-ds-surface-sunken px-2.5 py-2">
              <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-ds-ink-muted">{s.marketLabel}</span><span className="block truncate text-[0.88rem] font-bold">{s.label}</span></span>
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

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
/** “Wed 3 Dec → Fri 5 Dec”, or one side when only one date is set. */
export function validRange(from: string | null, until: string | null) {
  if (from && until) return day(from) === day(until) ? `${day(from)}` : `${day(from)} → ${day(until)}`;
  if (until) return `Until ${day(until)}`;
  return from ? `From ${day(from)}` : '';
}

/** A thumbnail that opens the full image on top of the page; ✕, the backdrop or Escape closes it. */
export function SlipImage({ src, alt, className = 'h-24 w-20', onOpen }: { src: string; alt: string; className?: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [open]);
  return (
    <>
      <button type="button" onClick={() => { setOpen(true); onOpen?.(); }} className={`block shrink-0 overflow-hidden rounded-xl bg-ds-surface-sunken ring-1 ring-ds-line ${className}`} aria-label="Open the slip image" data-testid="slip-thumb">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="h-full w-full object-cover" loading="lazy" />
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={alt} data-testid="slip-lightbox" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-3" onClick={() => setOpen(false)}>
          <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-2xl font-bold text-white">✕</button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="max-h-[88dvh] max-w-full rounded-xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}

/** Counts a slip as seen (once per page visit) when most of it has been on screen for a moment. */
function useSlipSeen(postId: string) {
  const ref = useRef<HTMLLIElement | null>(null);
  const sent = useRef(false);
  const mark = useCallback(() => {
    if (sent.current) return;
    sent.current = true;
    void api.post('/public/predictions/audience', { postId, action: 'VIEW' }).catch(() => undefined);
  }, [postId]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) t = setTimeout(mark, 1200);
      else if (t) { clearTimeout(t); t = null; }
    }, { threshold: 0.6 });
    io.observe(el);
    return () => { io.disconnect(); if (t) clearTimeout(t); };
  }, [mark]);
  return { ref, mark };
}

type AudiencePeople = { views: number; copies: number; anonymousViewers: number; anonymousCopiers: number; viewerRows: { name: string; count: number; lastAt: string; userId: string | null }[]; copierRows: { name: string; count: number; lastAt: string; bookmaker: string | null; userId: string | null }[] };

/** Who viewed and who copied a slip — for the predictions admins and the owner. */
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

export function AudienceSheet({ postId, title, onClose }: { postId: string; title: string; onClose: () => void }) {
  const [d, setD] = useState<AudiencePeople | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    // The API sends the counts, then the named people under `viewers` / `copiers` (lists).
    void api.get<{ views: number; copies: number; viewers: AudiencePeople['viewerRows']; copiers: AudiencePeople['copierRows']; anonymousViewers: number; anonymousCopiers: number }>(`/public/predictions/post/${postId}/audience`)
      .then((r) => setD({ views: r.views, copies: r.copies, anonymousViewers: r.anonymousViewers, anonymousCopiers: r.anonymousCopiers, viewerRows: Array.isArray(r.viewers) ? r.viewers : [], copierRows: Array.isArray(r.copiers) ? r.copiers : [] }))
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not load who viewed this slip.'));
  }, [postId]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const row = (name: string, sub: string, key: string) => <li key={key} className="flex items-center gap-3 px-3 py-2.5"><span aria-hidden className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ds-primary-soft text-sm font-extrabold text-ds-primary-strong">{name.replace('@', '').slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1"><span className="block truncate text-[0.9rem] font-bold">{name}</span><span className="block text-[0.72rem] text-ds-ink-muted">{sub}</span></span></li>;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Who viewed ${title}`} data-testid="audience-sheet" className="fixed inset-0 z-[90] flex items-end justify-center bg-ds-scrim sm:items-center" onClick={onClose}>
      <div className="max-h-[85dvh] w-full max-w-md animate-rise overflow-y-auto rounded-t-3xl bg-ds-surface-raised p-4 text-ds-ink shadow-ds-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2"><h2 className="min-w-0 flex-1 truncate text-[1.05rem] font-extrabold">{title}</h2><button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-ds-surface-sunken text-lg font-bold">✕</button></div>
        {err ? <p className="text-sm text-ds-danger">{err}</p> : !d ? <Loading /> : (
          <>
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-2xl bg-ds-surface-sunken p-3"><span className="block text-xl font-extrabold">{d.views}</span><span className="text-[0.72rem] font-semibold text-ds-ink-muted">view{d.views === 1 ? '' : 's'} · {people(d.viewerRows.length + d.anonymousViewers)}</span></div>
              <div className="rounded-2xl bg-ds-surface-sunken p-3"><span className="block text-xl font-extrabold">{d.copies}</span><span className="text-[0.72rem] font-semibold text-ds-ink-muted">code{d.copies === 1 ? '' : 's'} copied · {people(d.copierRows.length + d.anonymousCopiers)}</span></div>
            </div>
            <h3 className="mb-1 mt-4 text-[0.8rem] font-extrabold uppercase tracking-wide text-ds-ink-muted">⧉ Copied the code</h3>
            {d.copierRows.length ? <ul className="divide-y divide-ds-line rounded-2xl ring-1 ring-ds-line" data-testid="audience-copiers">{d.copierRows.map((c, i) => row(c.name, `${c.bookmaker === 'betpawa' ? 'BetPawa' : c.bookmaker === 'sportybet' ? 'SportyBet' : 'Code'} · ${when(c.lastAt)}${c.count > 1 ? ` · ${c.count}×` : ''}`, `c${i}`))}</ul> : <p className="text-[0.82rem] text-ds-ink-muted">No signed-in member has copied a code yet.</p>}
            {d.anonymousCopiers > 0 && <p className="mt-1 text-[0.72rem] text-ds-ink-muted">+ {d.anonymousCopiers} visitor{d.anonymousCopiers === 1 ? '' : 's'} not signed in</p>}
            <h3 className="mb-1 mt-4 text-[0.8rem] font-extrabold uppercase tracking-wide text-ds-ink-muted">👁 Viewed</h3>
            {d.viewerRows.length ? <ul className="divide-y divide-ds-line rounded-2xl ring-1 ring-ds-line" data-testid="audience-viewers">{d.viewerRows.map((v, i) => row(v.name, `${when(v.lastAt)}${v.count > 1 ? ` · ${v.count} visits` : ''}`, `v${i}`))}</ul> : <p className="text-[0.82rem] text-ds-ink-muted">No signed-in member has viewed it yet.</p>}
            {d.anonymousViewers > 0 && <p className="mt-1 text-[0.72rem] text-ds-ink-muted">+ {d.anonymousViewers} visitor{d.anonymousViewers === 1 ? '' : 's'} not signed in</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** Views and copies on a slip, for the admins and the owner; tap for the names. */
export function AudienceChip({ post }: { post: PPost }) {
  const [open, setOpen] = useState(false);
  if (!post.audience) return null;
  const a = post.audience;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="slip-audience" className="mt-2 flex w-full items-center gap-2 rounded-xl bg-ds-primary-soft px-3 py-2 text-left text-[0.75rem] font-bold text-ds-primary-strong">
        <span aria-hidden>👁</span>{a.views} view{a.views === 1 ? '' : 's'} · {people(a.viewers)}<span aria-hidden className="mx-1 opacity-50">|</span><span aria-hidden>⧉</span>{a.copies} cop{a.copies === 1 ? 'y' : 'ies'}<span className="ml-auto text-[0.68rem] font-semibold opacity-80">Admins · see who ›</span>
      </button>
      {open && <AudienceSheet postId={post.id} title={post.title} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Bet slips as small cards side by side (two across on a phone, more on wider
 * screens), so many slips fit on one screen. Tapping a card opens the whole
 * slip in a pop-up on top of the page.
 */
export function SlipGrid({ slips, testId }: { slips: PPost[]; testId?: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = slips.find((p) => p.id === openId) ?? null;
  return (
    <>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4" data-testid={testId ?? 'slip-grid'}>
        {slips.map((p) => <SlipTile key={p.id} post={p} onOpen={() => setOpenId(p.id)} />)}
      </ul>
      {open && <SlipPopup post={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

const shortDate = (iso: string, zone?: string | null) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) });

/** One slip as a small card: title, result, the first selections and the total odds. */
function SlipTile({ post, onOpen }: { post: PPost; onOpen: () => void }) {
  const { ref, mark } = useSlipSeen(post.id);
  const legs = post.selections;
  const badge = slipBadge(post);
  const total = post.totalOdds ?? (legs.length && legs.every((l) => l.odds != null) ? Math.round(legs.reduce((a, l) => a * (l.odds ?? 1), 1) * 100) / 100 : null);
  const foot = post.verifiedAt ? `Verified ${shortDate(post.verifiedAt)}` : post.validUntil ? `${awaitingResult(post) || post.expired ? 'Expired' : 'Expires'} ${shortDate(post.validUntil, post.expiryTimeZone)}` : `Posted ${when(post.publishedAt)}`;
  return (
    <li ref={ref} className="min-w-0" data-testid="slip-card">
      <button type="button" onClick={() => { mark(); onOpen(); }} aria-label={`Open bet slip: ${post.title}`} data-testid="slip-tile" className="flex h-full w-full flex-col overflow-hidden rounded-ds-lg bg-ds-surface-raised text-left text-ds-ink shadow-ds-1 ring-1 ring-ds-line transition duration-[var(--ds-dur-base)] ease-ds-standard hover:-translate-y-0.5 hover:shadow-ds-2 active:scale-[0.98]">
        <span className="flex items-center gap-1.5 border-b border-dashed border-ds-line-strong bg-ds-primary-soft px-2.5 py-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ds-surface-raised p-0.5 ring-1 ring-ds-line"><img src="/partners/enhakkore-mark.webp" alt="" className="h-full w-full object-contain" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.78rem] font-extrabold leading-tight">{post.title}</span>
            <span className="block text-[0.62rem] text-ds-ink-muted">{legs.length ? `${legs.length} ${legs.length === 1 ? 'selection' : 'selections'}` : 'Bet slip'}</span>
          </span>
        </span>
        {badge && <span className="mx-2.5 mt-2 self-start rounded-full px-2 py-0.5 text-[0.56rem] font-extrabold tracking-wide" style={{ background: badge.bg, color: badge.c }} data-testid="tile-result">{badge.t === 'AWAITING VERIFICATION' ? 'AWAITING' : badge.t}</span>}
        {post.imageUrl && !legs.length ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.imageUrl} alt="" className="mx-2.5 mt-2 h-24 w-[calc(100%-1.25rem)] rounded-lg object-cover" loading="lazy" />
        ) : (
          <span className="block flex-1 space-y-1.5 px-2.5 py-2">
            {legs.slice(0, 2).map((s) => {
              const l = legText(s);
              const teams = s.match ? `${s.match.home.name} - ${s.match.away.name}` : (s.matchText ?? '').replace(/\s+vs\.?\s+/i, ' - ');
              return (
                <span key={s.id} className="block min-w-0">
                  <span className="block truncate text-[0.72rem] font-bold">{teams || l.market}</span>
                  <span className="flex items-center gap-1 text-[0.66rem] text-ds-ink-muted"><span className="min-w-0 flex-1 truncate">{l.market.split(' | ')[0]} · <span className="font-semibold text-ds-ink">{l.option}</span></span>{s.odds != null && <span className="shrink-0 font-bold tabular-nums text-ds-ink">{s.odds.toFixed(2)}</span>}</span>
                </span>
              );
            })}
            {legs.length > 2 && <span className="block text-[0.64rem] font-semibold text-ds-ink-muted">+ {legs.length - 2} more</span>}
          </span>
        )}
        <span className="mt-auto flex items-end justify-between gap-1 border-t border-dashed border-ds-line-strong bg-ds-surface-sunken px-2.5 py-2">
          <span className="min-w-0 text-[0.58rem] leading-tight text-ds-ink-muted">{foot}</span>
          {total != null && <span className="shrink-0 text-[0.85rem] font-extrabold tabular-nums" data-testid="tile-odds">{total.toFixed(2)}</span>}
        </span>
      </button>
    </li>
  );
}

/** The whole slip on top of the page: ticket, codes to copy, progress and notes. ✕, the backdrop or Escape closes it. */
function SlipPopup({ post, onClose }: { post: PPost; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = before; };
  }, [onClose]);
  const ticket = post.selections.length > 0;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Bet slip: ${post.title}`} data-testid="slip-popup" className="fixed inset-0 z-[90] flex items-end justify-center bg-ds-scrim sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full max-w-md animate-rise flex-col overflow-hidden rounded-t-3xl bg-ds-surface-sunken text-ds-ink shadow-ds-3 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-ds-line bg-ds-surface-raised px-4 py-3">
          <span className="min-w-0 flex-1"><span className="block text-[0.66rem] font-bold uppercase tracking-wide text-ds-primary-strong">Bet slip</span><span className="block truncate font-extrabold">{post.title}</span></span>
          <button type="button" onClick={onClose} aria-label="Close" data-testid="slip-popup-close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ds-surface-sunken text-lg font-bold">✕</button>
        </div>
        <div className="space-y-3 overflow-y-auto overscroll-contain p-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          {ticket && <SlipTicket post={post} />}
          {post.imageUrl && <SlipImage src={post.imageUrl} alt={`Bet slip: ${post.title}`} className="h-64 w-full bg-ds-surface-raised" />}
          <div className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line">
            {!ticket && post.totalOdds != null && <p className="mb-1 text-sm">Total odds <strong>{post.totalOdds.toFixed(2)}</strong></p>}
            {post.stake != null && <p className="mb-1 text-sm">Stake {post.currency ?? ''} {post.stake.toLocaleString()}</p>}
            <Codes post={post} />
            <Progress p={post.progress} />
            <AudienceChip post={post} />
          </div>
          {post.description && <p className="whitespace-pre-line rounded-2xl bg-ds-surface-raised p-3 text-[0.85rem] text-ds-ink shadow-ds-1 ring-1 ring-ds-line">{post.description}</p>}
          <Link href={`${PRED_BASE}/p/${post.id}`} className="block text-center text-[0.8rem] font-bold text-ds-primary-strong hover:underline" data-testid="slip-popup-page">Open the full slip page ›</Link>
        </div>
      </div>
    </div>
  );
}

/** A bet slip: screenshot, booking codes, odds and its progress. */
export function SlipCard({ post }: { post: PPost }) {
  const { ref, mark } = useSlipSeen(post.id);
  // Slips built from their matches show as a ticket; image-only slips keep their picture.
  if (post.kind === 'SLIP' && post.selections.length && !post.imageUrl) {
    return (
      <li ref={ref} className="overflow-hidden rounded-2xl bg-ds-surface-raised shadow-ds-1 ring-1 ring-ds-line" data-testid="slip-card">
        <Link href={`${PRED_BASE}/p/${post.id}`} onClick={mark} className="block p-2" aria-label={`Open bet slip: ${post.title}`}><SlipTicket post={post} compact /></Link>
        <div className="px-3 pb-3"><Codes post={post} /><AudienceChip post={post} /></div>
      </li>
    );
  }
  return (
    <li ref={ref} className="overflow-hidden rounded-2xl bg-ds-surface-raised shadow-ds-1 ring-1 ring-ds-line" data-testid="slip-card">
      <div className="flex gap-3 p-3">
        {post.imageUrl && <SlipImage src={post.imageUrl} alt={`Bet slip: ${post.title}`} onOpen={mark} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <Link href={`${PRED_BASE}/p/${post.id}`} className="min-w-0 flex-1"><span className="block text-[0.68rem] font-bold uppercase tracking-wide text-ds-primary-strong">{post.kind === 'TIP' ? 'Official tip' : 'Bet slip'}</span><span className="line-clamp-2 text-[0.95rem] font-extrabold leading-tight">{post.title}</span></Link>
            {awaitingResult(post) && !['WON', 'LOST', 'VOID'].includes(post.outcome) ? <span className="shrink-0 rounded-full bg-ds-citrus-soft px-2 py-0.5 text-[0.66rem] font-bold text-ds-citrus-ink">Awaiting verification</span> : <StatusChip status={post.outcome} small />}
          </div>
          <p className="mt-1 text-[0.75rem] text-ds-ink-muted">
            {post.selections.length ? `${post.selections.length} selection${post.selections.length === 1 ? '' : 's'}` : 'Slip'}
            {post.totalOdds != null && <> · Total odds <strong className="text-ds-ink">{post.totalOdds.toFixed(2)}</strong></>}
            {post.stake != null && <> · Stake {post.currency ?? ''} {post.stake.toLocaleString()}</>}
          </p>
          {(post.validFrom || post.validUntil) ? <p className="text-[0.72rem] font-semibold text-ds-primary-strong" data-testid="slip-valid">📅 {validRange(post.validFrom ?? null, post.validUntil)}</p> : <p className="text-[0.7rem] text-ds-ink-muted">Posted {when(post.publishedAt)}</p>}
        </div>
      </div>
      <div className="px-3 pb-3"><Codes post={post} /><Progress p={post.progress} /><AudienceChip post={post} /></div>
    </li>
  );
}

/* ------------------------------- History ------------------------------- */

const OUTCOME_ICON: Record<string, string> = { WON: '✅', LOST: '❌', VOID: '➖' };
type HistoryResult = '' | 'WON' | 'LOST' | 'VOID';

/** Past slips and predictions as a simple list: date, what it was, odds and the result. */
function HistoryList({ data, result, onResult }: { data: Feed; result: HistoryResult; onResult: (r: HistoryResult) => void }) {
  const items = data.history ?? [];
  const sr = data.slipRecord ?? { won: 0, lost: 0 };
  const total = sr.won + sr.lost;
  return (
    <div data-testid="history">
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-ds-surface-raised p-2 text-center shadow-ds-1 ring-1 ring-ds-line" aria-label="Results so far">
        <div><span className="block text-[1.1rem] font-extrabold text-ds-success">{sr.won}</span><span className="block text-[0.66rem] font-semibold uppercase tracking-wide text-ds-ink-muted">Won</span></div>
        <div><span className="block text-[1.1rem] font-extrabold text-ds-danger">{sr.lost}</span><span className="block text-[0.66rem] font-semibold uppercase tracking-wide text-ds-ink-muted">Lost</span></div>
        <div><span className="block text-[1.1rem] font-extrabold">{total ? `${Math.round((sr.won / total) * 100)}%` : '—'}</span><span className="block text-[0.66rem] font-semibold uppercase tracking-wide text-ds-ink-muted">Win rate</span></div>
      </div>
      <div className="mt-3 flex gap-1.5" role="tablist" aria-label="Filter history">
        {([['', 'All'], ['WON', '✅ Won'], ['LOST', '❌ Lost'], ['VOID', '➖ Void']] as const).map(([k, l]) => <button key={k || 'all'} type="button" role="tab" aria-selected={result === k} data-testid={`history-${k || 'all'}`} onClick={() => onResult(k)} className={`h-9 rounded-full px-4 text-[0.8rem] font-bold ${result === k ? 'bg-ds-ink text-ds-surface' : 'bg-ds-surface-raised text-ds-ink ring-1 ring-ds-line'}`}>{l}</button>)}
      </div>
      {items.length ? (
        <ul className="mt-3 divide-y divide-ds-line overflow-hidden rounded-2xl bg-ds-surface-raised shadow-ds-1 ring-1 ring-ds-line">
          {items.map((p) => {
            const first = p.selections[0];
            const match = first?.match ? `${first.match.home.name} vs ${first.match.away.name}` : first?.matchText ?? null;
            return (
              <li key={p.id}>
                <Link href={`${PRED_BASE}/p/${p.id}`} data-testid="history-row" className="flex items-center gap-3 px-3 py-2.5 active:bg-ds-surface-sunken">
                  <span aria-hidden className="text-lg">{OUTCOME_ICON[p.outcome] ?? '•'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9rem] font-bold">{p.kind === 'SLIP' ? '🎟️ ' : ''}{p.title}</span>
                    <span className="block truncate text-[0.72rem] text-ds-ink-muted">{day(p.settledAt ?? p.publishedAt ?? p.createdAt)}{p.kind === 'SLIP' ? ` · ${p.selections.length || 'Slip'}${p.selections.length ? ` match${p.selections.length === 1 ? '' : 'es'}` : ''}` : match && match !== p.title ? ` · ${match}` : ''}{p.progress.total > 1 ? ` · ${p.progress.won}/${p.progress.total} won` : ''}</span>
                  </span>
                  {p.totalOdds != null && <span className="shrink-0 text-[0.8rem] font-extrabold tabular-nums">{p.totalOdds.toFixed(2)}</span>}
                  <StatusChip status={p.outcome} small />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-3 rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{result ? `No ${result.toLowerCase()} slips or predictions yet.` : 'Nothing settled yet. Results appear here as matches finish.'}</p>}
    </div>
  );
}

/* ------------------------------- 18+ gate ------------------------------- */

const ADULT_KEY = 'enh.predictions.adult';
/**
 * Predictions are open to everyone unless an admin turns on an age limit
 * (Manage Predictions → Overview → Who can see Predictions).
 */
export function AdultGate({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<{ ageGate: boolean; minAge: number } | null>(null);
  const [ok, setOk] = useState(false);
  useEffect(() => {
    void api.get<{ ageGate: boolean; minAge: number }>('/public/predictions/access').then(setAccess).catch(() => setAccess({ ageGate: false, minAge: 18 }));
  }, []);
  useEffect(() => { if (access?.ageGate) { try { setOk(window.localStorage.getItem(ADULT_KEY) === String(access.minAge)); } catch { setOk(false); } } }, [access]);
  if (!access) return <div className="p-4"><Loading /></div>;
  if (!access.ageGate || ok) return <>{children}</>;
  const age = access.minAge;
  return (
    <div className="mx-auto max-w-md px-4 py-8">
      <div className="rounded-3xl bg-ds-surface-raised p-6 text-center shadow-ds-1 ring-1 ring-ds-line" role="dialog" aria-labelledby="adult-title">
        <span aria-hidden className="text-5xl">🔞</span>
        <h2 id="adult-title" className="mt-3 text-xl font-extrabold">For ages {age}+ only</h2>
        <p className="mt-2 text-sm text-ds-ink">Sports predictions and bet slips here are for people aged {age} or older. Predictions are opinions and are never guaranteed. Only bet what you can afford to lose.</p>
        <div className="mt-5 grid gap-2">
          <button type="button" onClick={() => { try { window.localStorage.setItem(ADULT_KEY, String(age)); } catch { /* private mode */ } setOk(true); }} className="h-12 rounded-full bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover text-[0.95rem] font-bold">I am {age} or older</button>
          <Link href="/" className="flex h-12 items-center justify-center rounded-full text-[0.95rem] font-bold text-ds-ink ring-1 ring-ds-line-strong hover:bg-ds-surface-sunken">Take me back</Link>
        </div>
        <p className="mt-4 text-[0.72rem] text-ds-ink-muted">Need help with gambling? Talk to someone you trust, set limits, or take a break.</p>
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
  ['chat', 'Chat Community'],
  ['clubs', 'Teams & Clubs'],
] as const;
const TAB_ICON: Record<string, string> = { predictions: '🎯', chat: '💬', clubs: '🛡️' };
type HubTab = (typeof TABS)[number][0];

export function PredictionsHub({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  const param = useQueryParam('tab');
  const [tab, setTabState] = useState<HubTab>('predictions');
  useEffect(() => {
    const p = param === 'centre' ? 'clubs' : param; // old links
    if (p && TABS.some(([k]) => k === p)) setTabState(p as HubTab);
  }, [param]);
  const setTab = (t: HubTab) => {
    setTabState(t);
    try { window.history.replaceState(null, '', t === 'predictions' ? PRED_BASE : `${PRED_BASE}?tab=${t}`); } catch { /* ignore */ }
  };
  const [q, setQ] = useState('');
  return (
    <div className="min-h-[100svh] bg-ds-surface-sunken pb-8">
      <Hero title="Predictions" blurb="Predictions by league, bet slips with booking codes, the predictions chat, and Teams & Clubs: live scores, fixtures, tables, head-to-head and teams.">
        {tab === 'predictions' && <SearchPill value={q} onChange={setQ} placeholder="Search teams, leagues, picks…" />}
      </Hero>
      <nav className="sticky top-[calc(3.5rem+1px+env(safe-area-inset-top))] z-20 border-b border-ds-line bg-ds-surface/95 backdrop-blur" aria-label="Predictions sections">
        <div className="mx-auto max-w-3xl px-4 py-2"><div className="grid grid-cols-3 gap-1 rounded-full bg-ds-surface-sunken p-1" role="tablist">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex min-h-10 items-center justify-center gap-1 rounded-full px-2 py-1 text-[0.78rem] font-bold leading-tight transition-colors duration-[var(--ds-dur-base)] ease-ds-standard min-[400px]:text-[0.84rem] ${tab === k ? 'bg-ds-surface-raised text-ds-ink shadow-ds-1' : 'text-ds-ink-muted hover:text-ds-ink'}`}><span aria-hidden>{TAB_ICON[k]}</span>{label}</button>
          ))}
        </div></div>
      </nav>
      <div className="mx-auto max-w-3xl px-4 pt-3">
        {tab === 'predictions' && <AdultGate><FeedTab q={q} /></AdultGate>}
        {tab === 'chat' && <AdultGate><ChatTab /></AdultGate>}
        {tab === 'clubs' && <TeamsClubs leagues={leagues} connected={connected} />}
      </div>
    </div>
  );
}

/* ------------------------------- Teams & Clubs ------------------------------- */

const CLUB_TABS: ['live' | 'fixtures' | 'tables' | 'teams' | 'leagues', string][] = [['live', '🔴 Live'], ['fixtures', '📅 Fixtures & Results'], ['tables', '📊 Tables'], ['teams', '🛡️ Teams'], ['leagues', '🏆 Leagues']];
type TeamHit = { id: number; name: string; logo: string; country: string };

/**
 * Teams & Clubs inside Predictions: live scores, fixtures and results by day,
 * a table for every league (who leads), teams and leagues. Every match opens
 * its page with head-to-head, previous games, lineups, statistics and the table.
 */
function TeamsClubs({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  const [sub, setSub] = useState<(typeof CLUB_TABS)[number][0]>('live');
  const [q, setQ] = useState('');
  const [teams, setTeams] = useState<TeamHit[]>([]);
  const term = q.trim().toLowerCase();
  useEffect(() => {
    if (!connected || term.length < 3) return setTeams([]);
    const t = setTimeout(() => void api.get<{ teams?: TeamHit[] }>(`/public/sports/search?q=${encodeURIComponent(term)}`).then((r) => setTeams(r.teams ?? [])).catch(() => setTeams([])), 300);
    return () => clearTimeout(t);
  }, [term, connected]);
  const tableLeagues = leagues.filter((l) => l.level !== 'CUP');
  const foundLeagues = term.length >= 2 ? leagues.filter((l) => `${l.name} ${l.shortName ?? ''}`.toLowerCase().includes(term)) : [];
  const off = (what: string) => <NotConnected reason={`${what} come from the live data service, which is not connected yet.`} />;
  return (
    <div data-testid="teams-clubs">
      <label className="mb-3 flex h-11 items-center gap-2 rounded-full bg-ds-surface-raised px-4 text-ds-ink ring-1 ring-ds-line focus-within:ring-2 focus-within:ring-ds-primary">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a team or league" aria-label="Search a team or league" className="h-full min-w-0 flex-1 bg-transparent text-[0.92rem] outline-none placeholder:text-ds-ink-muted" />
      </label>
      {term.length >= 2 ? (
        <div className="space-y-4" data-testid="clubs-search">
          {foundLeagues.length > 0 && <LeagueList title="Leagues" items={foundLeagues} />}
          {teams.length > 0 && (
            <section><h2 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-ds-ink-muted">Teams</h2>
              <ul className="divide-y divide-ds-line overflow-hidden rounded-2xl bg-ds-surface-raised ring-1 ring-ds-line">{teams.map((t) => <li key={t.id}><Link href={`/experiences/sports/clubs/team/${t.id}`} className="flex min-h-12 items-center gap-3 px-3 text-sm"><Crest src={t.logo} /><span className="flex-1 font-semibold">{t.name}</span><span className="text-xs text-ds-ink-muted">{t.country}</span></Link></li>)}</ul>
            </section>
          )}
          {!foundLeagues.length && !teams.length && <p className="rounded-2xl bg-ds-surface-raised p-5 text-center text-sm text-ds-ink-muted">{term.length < 3 ? 'Type at least 3 letters to find teams.' : connected ? 'Nothing found.' : 'No league matches. Team search needs the live data service.'}</p>}
        </div>
      ) : (
        <>
          <Chips options={CLUB_TABS} value={sub} onChange={setSub} />
          {(sub === 'live' || sub === 'fixtures') && <p className="mt-2 text-[0.72rem] text-ds-ink-muted">Tap a match for head-to-head, previous games, lineups, statistics and the table.</p>}
          <div className="mt-3">
            {sub === 'live' && <ScoresBoard />}
            {sub === 'fixtures' && (connected ? <FixturesTab leagues={leagues} /> : off('Fixtures and results'))}
            {sub === 'tables' && (connected ? <StandingsTab leagues={tableLeagues} /> : off('League tables'))}
            {sub === 'teams' && (connected ? <TeamsTab leagues={tableLeagues} /> : off('Team lists'))}
            {sub === 'leagues' && <LeagueList title="Leagues & competitions" items={leagues} />}
          </div>
        </>
      )}
    </div>
  );
}

/* ------------------------------- Bet Slips: Active / Awaiting / History ------------------------------- */

const SLIP_STATES = [['active', 'Active'], ['awaiting', '⏳ Awaiting verification'], ['history', '📜 History']] as const;
type SlipState = (typeof SLIP_STATES)[number][0];

/**
 * Bet slips in three lists: Active (live), Awaiting verification (expired,
 * the team is checking the result) and History (verified Won / Lost / Void,
 * kept for good, with a date range).
 */
function SlipsSection() {
  const [state, setState] = useState<SlipState>('active');
  const [result, setResult] = useState<HistoryResult>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<{ slips: PPost[]; record: { won: number; lost: number; void: number } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    const qs = new URLSearchParams({ state, ...(state === 'history' && result ? { result } : {}), ...(state === 'history' && from ? { from } : {}), ...(state === 'history' && to ? { to } : {}) });
    void api.get<{ slips: PPost[]; record: { won: number; lost: number; void: number } }>(`/public/predictions/slips?${qs}`).then((d) => live && setData(d)).catch((e) => live && setError(e instanceof ApiError ? e.message : 'The bet slips could not be loaded.'));
    return () => { live = false; };
  }, [state, result, from, to]);
  const seg = (on: boolean) => `h-9 shrink-0 rounded-full px-3.5 text-[0.8rem] font-bold ${on ? 'bg-ds-ink text-ds-surface' : 'bg-ds-surface-raised text-ds-ink ring-1 ring-ds-line'}`;
  return (
    <div data-testid="slips-section">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar" role="tablist" aria-label="Bet slips">
        {SLIP_STATES.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={state === k} data-testid={`slips-${k}`} onClick={() => setState(k)} className={seg(state === k)}>{l}</button>)}
      </div>
      {state === 'history' && (
        <div className="mt-2 space-y-2">
          {data && <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-ds-surface-raised p-2 text-center shadow-ds-1 ring-1 ring-ds-line" aria-label="Verified slips">
            <div><span className="block text-[1.05rem] font-extrabold text-ds-success">{data.record.won}</span><span className="text-[0.64rem] font-semibold uppercase text-ds-ink-muted">Won</span></div>
            <div><span className="block text-[1.05rem] font-extrabold text-ds-danger">{data.record.lost}</span><span className="text-[0.64rem] font-semibold uppercase text-ds-ink-muted">Lost</span></div>
            <div><span className="block text-[1.05rem] font-extrabold text-ds-ink-muted">{data.record.void}</span><span className="text-[0.64rem] font-semibold uppercase text-ds-ink-muted">Void</span></div>
          </div>}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 no-scrollbar" role="tablist" aria-label="Result">
            {([['', 'All'], ['WON', 'Won'], ['LOST', 'Lost'], ['VOID', 'Void']] as const).map(([k, l]) => <button key={k || 'all'} type="button" role="tab" aria-selected={result === k} data-testid={`slip-result-${k || 'all'}`} onClick={() => setResult(k)} className={seg(result === k)}>{l}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[0.7rem] font-semibold text-ds-ink-muted">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-0.5 h-10 w-full rounded-xl bg-ds-surface-raised px-2 text-sm text-ds-ink ring-1 ring-ds-line" aria-label="From date" /></label>
            <label className="text-[0.7rem] font-semibold text-ds-ink-muted">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-0.5 h-10 w-full rounded-xl bg-ds-surface-raised px-2 text-sm text-ds-ink ring-1 ring-ds-line" aria-label="To date" /></label>
          </div>
        </div>
      )}
      <div className="mt-3">
        {error ? <p className="rounded-2xl bg-ds-surface-raised p-5 text-center text-sm text-ds-danger">{error}</p> : !data ? <Loading /> : data.slips.length ? (
          <SlipGrid slips={data.slips} />
        ) : <p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{state === 'active' ? 'No active bet slips right now.' : state === 'awaiting' ? 'No slips are waiting for verification.' : result || from || to ? 'No verified slips match these filters.' : 'No verified slips yet.'}</p>}
      </div>
    </div>
  );
}

/* ------------------------------- Feed ------------------------------- */

const FEED_TABS: ['all' | 'live' | 'upcoming' | 'slips' | 'results', string][] = [['all', 'All'], ['live', '🔴 Live'], ['upcoming', 'Upcoming'], ['slips', '🎟️ Bet Slips'], ['results', '📜 History']];


/** Match cards under a heading per league, in kick-off order. */
function ByLeague({ groups }: { groups: Feed['matches'] }) {
  const leagues = new Map<string, Feed['matches']>();
  for (const g of groups) { const k = g.match.league.name ?? 'Other matches'; leagues.set(k, [...(leagues.get(k) ?? []), g]); }
  return (
    <div className="space-y-4">
      {[...leagues.entries()].map(([name, list]) => (
        <section key={name} data-testid="league-group">
          <h3 className="mb-2 flex items-center gap-2 text-[0.85rem] font-extrabold text-ds-ink">
            {list[0]!.match.league.logo ? <Crest src={list[0]!.match.league.logo} size={18} /> : <span aria-hidden>🏆</span>}
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="text-[0.72rem] font-semibold text-ds-ink-muted">{list.length}</span>
          </h3>
          <ul className="grid gap-2.5">{list.map((g) => <MatchCard key={g.match.id} match={g.match} selections={g.selections} />)}</ul>
        </section>
      ))}
    </div>
  );
}

function useFeed(sub: string, q: string, market: string, league: string, result = '') {
  const [data, setData] = useState<Feed | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    const t = setTimeout(() => {
      const qs = new URLSearchParams({ tab: sub, ...(q.trim() ? { q: q.trim() } : {}), ...(market ? { market } : {}), ...(league ? { league } : {}), ...(result && sub === 'results' ? { result } : {}) });
      void api.get<Feed>(`/public/predictions/feed?${qs}`).then((d) => live && setData(d)).catch((e) => live && setError(e instanceof ApiError ? e.message : 'The predictions could not be loaded.'));
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [sub, q, market, league, result]);
  return { data, error };
}

function FeedTab({ q }: { q: string }) {
  const [sub, setSub] = useState<(typeof FEED_TABS)[number][0]>('all');
  const [market, setMarket] = useState('');
  const [league, setLeague] = useState('');
  const [result, setResult] = useState<HistoryResult>('');
  const { data, error } = useFeed(sub, q, market, league, result);
  useView('FEED', 'feed', 'FEED');
  const [leagues, setLeagues] = useState<string[]>([]);
  useEffect(() => { if (data?.leagues.length) setLeagues(data.leagues); }, [data]);
  const select = 'h-10 w-full appearance-none rounded-xl bg-ds-surface-raised px-3 pr-8 text-[0.82rem] font-semibold text-ds-ink shadow-ds-1 ring-1 ring-ds-line outline-none';
  return (
    <div>
      <Chips options={FEED_TABS} value={sub} onChange={setSub} />
      {sub !== 'slips' && sub !== 'results' && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="relative"><span className="sr-only">Market</span><Select value={market} onChange={(e) => setMarket(e.target.value)} className={select}><option value="">All markets</option>{PREDICTION_MARKETS.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select></label>
          <label className="relative"><span className="sr-only">League</span><Select value={league} onChange={(e) => setLeague(e.target.value)} className={select}><option value="">All leagues</option>{leagues.map((l) => <option key={l} value={l}>{l}</option>)}</Select></label>
        </div>
      )}
      <div className="mt-3">
        {error ? <p className="rounded-2xl bg-ds-surface-raised p-5 text-center text-sm text-ds-danger">{error}</p> : !data ? <Loading /> : (
          <>
            {/* All and Live are bet slips; match predictions sit under Upcoming. */}
            {sub === 'all' && (data.slips.length ? <SlipGrid slips={data.slips} testId="all-slips" /> : <Empty sub={sub} filtered={!!(q || market || league)} />)}
            {sub === 'live' && (data.slips.length ? <SlipGrid slips={data.slips} testId="live-slips" /> : <Empty sub={sub} filtered={!!(q || market || league)} />)}
            {sub === 'upcoming' && (data.matches.length ? <ByLeague groups={data.matches} /> : <Empty sub={sub} filtered={!!(q || market || league)} />)}
            {sub === 'results' && <HistoryList data={data} result={result} onResult={setResult} />}
            {sub === 'slips' && <SlipsSection />}
            {sub === 'live' && <LiveTips />}
          </>
        )}
      </div>
      <div className="mt-5"><Disclaimer /></div>
    </div>
  );
}

function Empty({ sub, filtered }: { sub: string; filtered: boolean }) {
  const text = filtered ? 'Nothing matches your search or filters.'
    : sub === 'all' ? 'No active bet slips right now. Check Upcoming for match predictions, or History for past slips.'
      : sub === 'upcoming' ? 'No upcoming predictions have been published yet.'
        : sub === 'live' ? 'No bet slip has a match being played right now.'
          : sub === 'slips' ? 'No bet slips have been published yet.'
            : 'No settled predictions yet.';
  return <p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{text}</p>;
}

/* ------------------------------- Community ------------------------------- */

interface CommunityInfo { community: { id: string; slug: string; name: string; members: number } | null; joined?: boolean; role?: string | null; canPublishTips: boolean; staff?: boolean; owner?: boolean; groupsAllowed?: boolean }

/** The predictions chat: one group chat, like a WhatsApp group. Admins also see the member count and views. */
function ChatTab() {
  const { user } = useSession();
  const [info, setInfo] = useState<CommunityInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const back = `${PRED_BASE}?tab=chat`;
  const load = useCallback(() => api.get<CommunityInfo>('/public/predictions/community').then(setInfo).catch(() => setInfo({ community: null, canPublishTips: false })), []);
  useEffect(() => { void load(); }, [load, user?.id]);
  const chatHref = info?.community ? `/account/chats/open?type=COMMUNITY&id=${info.community.id}&back=${encodeURIComponent(back)}` : '#';
  const join = async () => {
    if (!info?.community) return;
    if (!user) { window.location.href = `/login?next=${encodeURIComponent(back)}`; return; }
    setBusy(true);
    try { await api.post(`/community/communities/${info.community.slug}/join`, {}); window.location.href = chatHref; } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not join.'); setBusy(false); }
  };
  if (!info) return <Loading />;
  return (
    <div>
      <div className="overflow-hidden rounded-2xl bg-ds-surface-raised shadow-ds-1 ring-1 ring-ds-line" data-testid="pred-chat">
        <div className="flex flex-col items-center border-b border-ds-line bg-ds-primary-soft px-4 pb-5 pt-6 text-center text-ds-ink">
          <span aria-hidden className="flex h-20 w-20 items-center justify-center rounded-full bg-ds-surface-raised text-4xl shadow-ds-1 ring-1 ring-ds-line">🎯</span>
          <h2 className="mt-3 text-[1.2rem] font-extrabold">Predictions Chat</h2>
          <p className="text-[0.8rem] text-ds-ink-muted">Group · worldwide · 18+</p>
          {info.staff && info.community && <p className="mt-2 rounded-full bg-ds-surface-raised px-3 py-1 text-[0.75rem] font-bold ring-1 ring-ds-line" data-testid="chat-members">👥 {info.community.members.toLocaleString()} member{info.community.members === 1 ? '' : 's'} · visible to admins</p>}
        </div>
        <div className="p-4">
          <p className="text-[0.85rem] text-ds-ink">Talk about matches, share your picks and follow the official predictions with members worldwide. Members’ messages are their own opinions.</p>
          {!info.community ? <p className="mt-3 text-sm text-ds-ink-muted">The chat is being set up.</p>
            : info.joined ? <Link href={chatHref} data-testid="open-chat" className="mt-4 flex h-12 items-center justify-center rounded-full bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover text-[0.95rem] font-bold">💬 Open chat</Link>
              : <button type="button" disabled={busy} onClick={join} data-testid="join-chat" className="mt-4 flex h-12 w-full items-center justify-center rounded-full bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover text-[0.95rem] font-bold disabled:opacity-60">{busy ? 'Joining…' : user ? 'Join the chat' : 'Sign in to join the chat'}</button>}
        </div>
      </div>
      {(info.owner || info.staff) && info.community && (
        <div className="mt-3 rounded-2xl bg-ds-surface-raised p-4 shadow-ds-1 ring-1 ring-ds-line" data-testid="chat-admin">
          <h3 className="text-[0.9rem] font-extrabold">Managing the chat</h3>
          <p className="mt-1 text-[0.8rem] text-ds-ink">In the chat, tap a member’s name to <strong>view their profile</strong>, <strong>add them as a friend</strong>, <strong>make them an admin</strong> or <strong>remove (kick) them</strong>. The chat is also in your Chats, under Communities.</p>
          {info.owner && <GroupsSwitch allowed={!!info.groupsAllowed} onChange={(v) => setInfo({ ...info, groupsAllowed: v })} />}
        </div>
      )}
      <div className="mt-5"><Disclaimer compact /></div>
    </div>
  );
}

/** Owner only: groups inside the predictions chat stay off until switched on. */
function GroupsSwitch({ allowed, onChange }: { allowed: boolean; onChange: (v: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const flip = async () => {
    setBusy(true);
    try { const r = await api.put<{ groupsAllowed: boolean }>('/community/predictions/chat-settings', { groupsAllowed: !allowed }); onChange(r.groupsAllowed); } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not change the setting.'); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl bg-ds-surface-sunken p-3">
      <span className="min-w-0 flex-1"><span className="block text-[0.85rem] font-bold">Allow groups</span><span className="block text-[0.72rem] text-ds-ink-muted">{allowed ? 'Members can create groups inside the predictions chat.' : 'Off: everyone talks in the one chat. Only you see this switch.'}</span></span>
      <button type="button" role="switch" aria-checked={allowed} aria-label="Allow groups in the predictions chat" data-testid="groups-toggle" disabled={busy} onClick={flip} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${allowed ? 'bg-ds-primary' : 'bg-ds-line-strong'}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-ds-surface-raised shadow-ds-1 transition-all ${allowed ? 'left-[1.4rem]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}

/** Active Live Odds & Tips under the Live list; staff can publish here. */
function LiveTips() {
  const [canPublish, setCanPublish] = useState(false);
  useEffect(() => { void api.get<CommunityInfo>('/public/predictions/community').then((r) => setCanPublish(r.canPublishTips)).catch(() => undefined); }, []);
  return <div className="mt-5"><h3 className="mb-2 text-[0.95rem] font-extrabold">📈 Live odds & tips</h3><TipsTab canPublish={canPublish} /></div>;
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
          {showForm ? <TipForm onDone={() => { setShowForm(false); void load(); }} onCancel={() => setShowForm(false)} /> : <button type="button" onClick={() => setShowForm(true)} className="flex h-11 w-full items-center justify-center rounded-2xl bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover text-sm font-bold">+ Publish an official tip</button>}
        </div>
      )}
      {!data ? <Loading /> : (
        <>
          {data.active.length ? <ul className="grid gap-2.5">{data.active.map((t) => <TipCard key={t.id} tip={t} canEdit={canPublish} onChange={load} />)}</ul> : <p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">No active tips right now.</p>}
          {data.expired.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-[0.9rem] font-extrabold text-ds-ink-muted">Expired tips</h3>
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
    <li className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line" data-testid="tip-card">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-bold uppercase tracking-wide text-ds-primary-strong">Official tip{tip.expired ? ' · expired' : ''}</span><span className="block text-[0.95rem] font-extrabold leading-tight">{tip.title}</span></span>
        {s && <StatusChip status={s.status} small />}
      </div>
      {s && (
        <div className="mt-2 flex items-center gap-2 rounded-xl bg-ds-surface-sunken px-2.5 py-2">
          <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-ds-ink-muted">{s.match ? `${s.match.home.name} vs ${s.match.away.name}` : s.matchText ?? s.marketLabel}</span><span className="block text-[0.88rem] font-bold">{s.label}</span></span>
          <Odds s={s} />
        </div>
      )}
      {tip.description && <p className="mt-2 whitespace-pre-line text-[0.82rem] text-ds-ink">{tip.description}</p>}
      {s && s.oddsHistory.length > 0 && (
        <details className="mt-2 text-[0.75rem] text-ds-ink-muted">
          <summary className="cursor-pointer font-semibold">Odds history ({s.oddsHistory.length})</summary>
          <ul className="mt-1 space-y-0.5">{s.oddsHistory.map((o, i) => <li key={i} className="flex justify-between"><span>{when(o.checkedAt)}{o.bookmaker ? ` · ${o.bookmaker}` : ''}</span><strong className="tabular-nums text-ds-ink">{o.odds.toFixed(2)}</strong></li>)}</ul>
        </details>
      )}
      <p className="mt-1 text-[0.7rem] text-ds-ink-muted">{tip.validUntil ? `${tip.expired ? 'Expired' : 'Expires'} ${when(tip.validUntil)}` : ''}</p>
      {canEdit && !tip.expired && (
        edit ? (
          <div className="mt-2 grid grid-cols-[1fr_1fr_auto] gap-2">
            <input inputMode="decimal" value={odds} onChange={(e) => setOdds(e.target.value)} placeholder="New odds" aria-label="New odds" className="h-10 rounded-xl border border-ds-line px-3 text-sm" />
            <input value={bookie} onChange={(e) => setBookie(e.target.value)} placeholder="Bookmaker" aria-label="Bookmaker" className="h-10 rounded-xl border border-ds-line px-3 text-sm" />
            <button type="button" disabled={busy} onClick={save} className="h-10 rounded-xl bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover px-3 text-sm font-bold disabled:opacity-60">Save</button>
          </div>
        ) : (
          <div className="mt-2 flex gap-2"><button type="button" onClick={() => setEdit(true)} className="h-9 rounded-full bg-ds-surface-sunken px-3 text-xs font-bold">Update odds</button><button type="button" disabled={busy} onClick={hide} className="h-9 rounded-full bg-ds-danger-soft px-3 text-xs font-bold text-ds-danger">Hide tip</button></div>
        )
      )}
    </li>
  );
}

function TipForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ title: '', home: '', away: '', odds: '', bookmaker: 'BetPawa', expiresAt: '', description: '' });
  const [pick, setPick] = useState<PickValue>(() => blankPick());
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const words = selectionLabel({ market: pick.market, pick: pick.pick, line: pick.line === '' ? null : Number(pick.line), scope: pick.scope, playerName: pick.playerName, home: f.home.trim() || 'Home', away: f.away.trim() || 'Away' }) || pick.label;
  const submit = async () => {
    if (!f.home.trim() || !f.away.trim()) return void tell('Choose or type both teams.');
    const problem = pickProblem(pick);
    if (problem) return void tell(problem);
    if (!f.expiresAt) return void tell('Set when the tip expires.');
    setBusy(true);
    try {
      const match = `${f.home.trim()} vs ${f.away.trim()}`;
      await api.post('/community/predictions/tips', {
        title: f.title.trim() || `${match}: ${words}`, description: f.description || null, expiresAt: new Date(f.expiresAt).toISOString(),
        selection: { matchText: match, ...pickPayload(pick), label: words || null, odds: f.odds ? Number(f.odds) : null, bookmaker: f.odds ? f.bookmaker || null : null },
      });
      onDone();
    } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not publish the tip.'); } finally { setBusy(false); }
  };
  const input = 'h-11 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-3 text-sm';
  return (
    <div className="space-y-3 rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line" data-testid="tip-form">
      <p className="text-sm font-extrabold">New official tip</p>
      <div>
        <p className="mb-1 text-[0.68rem] font-bold uppercase tracking-wide text-ds-ink-muted">Teams</p>
        <div className="flex items-center gap-2">
          <TeamInput value={f.home} onChange={(n) => set('home', n)} placeholder="Home team" label="Home team" />
          <span className="shrink-0 text-xs font-extrabold text-ds-ink-muted">vs</span>
          <TeamInput value={f.away} onChange={(n) => set('away', n)} placeholder="Away team" label="Away team" />
        </div>
      </div>
      <MarketPicker home={f.home.trim()} away={f.away.trim()} value={pick} onChange={setPick} testid="tip-market" />
      <p className="rounded-xl bg-ds-surface-sunken px-3 py-2 text-[0.82rem]"><span className="font-semibold text-ds-ink-muted">Tip:</span> <b data-testid="tip-preview">{words || '…'}</b></p>
      <div className="grid grid-cols-2 gap-2">
        <input className={input} inputMode="decimal" placeholder="Odds (optional)" value={f.odds} onChange={(e) => set('odds', e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Odds" />
        <Select className={input} value={f.bookmaker} onChange={(e) => set('bookmaker', e.target.value)} aria-label="Bookmaker">{['BetPawa', 'SportyBet', 'Other'].map((b) => <option key={b} value={b}>{b}</option>)}</Select>
      </div>
      <label className="block text-xs font-semibold text-ds-ink-muted">Expires<input type="datetime-local" className={`${input} mt-1`} value={f.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} /></label>
      <details>
        <summary className="cursor-pointer text-xs font-semibold text-ds-ink-muted">Title and analysis (optional)</summary>
        <input className={`${input} mt-2`} placeholder="Title (defaults to the match and tip)" value={f.title} onChange={(e) => set('title', e.target.value)} aria-label="Title" />
        <textarea className="mt-2 min-h-20 w-full rounded-xl border border-ds-line p-3 text-sm" placeholder="Short analysis" value={f.description} onChange={(e) => set('description', e.target.value)} aria-label="Analysis" />
      </details>
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={submit} className="h-11 flex-1 rounded-full bg-ds-primary text-ds-primary-ink transition-colors hover:bg-ds-primary-hover text-sm font-bold disabled:opacity-60">{busy ? 'Publishing…' : 'Publish tip'}</button><button type="button" onClick={onCancel} className="h-11 rounded-full px-4 text-sm font-bold ring-1 ring-ds-line-strong hover:bg-ds-surface-sunken">Cancel</button></div>
    </div>
  );
}

/* ------------------------------- Detail pages ------------------------------- */

export function PredictionMatchPage({ id }: { id: string }) {
  const [data, setData] = useState<{ match: PMatch; live: { fixture?: { statusText?: string; live?: boolean; finished?: boolean; minute?: number | null; score?: { home: number | null; away: number | null } } } | null; selections: PSelection[]; posts: { id: string; kind: string; title: string; description: string | null; imageUrl: string | null; publishedAt: string | null; outcome: string }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void api.get<NonNullable<typeof data>>(`/public/predictions/match/${id}`).then(setData).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the match.')); }, [id]);
  useView('MATCH', data ? data.match.id : null, data ? 'PREDICTION' : null);
  if (error) return <div className="mx-auto max-w-3xl px-4 pt-6"><p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{error}</p><Link href={PRED_BASE} className="mt-3 block text-center text-sm font-bold text-ds-primary-strong">‹ All predictions</Link></div>;
  if (!data) return <div className="mx-auto max-w-3xl px-4 pt-6"><Loading /></div>;
  const m = data.match;
  const fx = data.live?.fixture;
  const score = fx?.score && fx.score.home != null ? fx.score : m.score.home != null ? m.score : null;
  const done = data.selections.filter((s) => !['PENDING', 'POSTPONED'].includes(s.status)).length;
  return (
    <div className="min-h-[100svh] bg-ds-surface-sunken pb-10">
      <section className="px-4 pt-4">
        <div className="mx-auto max-w-3xl rounded-ds-lg bg-ds-surface-raised px-4 pb-5 pt-4 text-center text-ds-ink shadow-ds-1 ring-1 ring-ds-line">
          <p className="text-xs font-semibold text-ds-ink-muted">{m.league.name ?? 'Football'}{m.league.round ? ` · ${/^\d+$/.test(m.league.round) ? `Round ${m.league.round}` : m.league.round}` : ''}</p>
          <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <span className="flex flex-col items-center gap-2"><span className="rounded-ds-md bg-ds-surface-sunken p-2"><Crest src={m.home.logo} size={48} /></span><span className="text-sm font-bold">{m.home.name}</span></span>
            <span className="text-center">{score ? <span className="text-3xl font-extrabold tabular-nums">{score.home} – {score.away}</span> : <span className="text-lg font-extrabold">{new Date(m.kickoffAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}<span className="mt-1 block text-[0.72rem] text-ds-ink-muted">{fx?.live ? `● Live${fx.minute ? ` ${fx.minute}'` : ''}` : fx?.statusText ?? when(m.kickoffAt)}</span></span>
            <span className="flex flex-col items-center gap-2"><span className="rounded-ds-md bg-ds-surface-sunken p-2"><Crest src={m.away.logo} size={48} /></span><span className="text-sm font-bold">{m.away.name}</span></span>
          </div>
          <p className="mt-3 text-[0.72rem] text-ds-ink-muted">Kick-off {when(m.kickoffAt)}{m.venue ? ` · ${m.venue}` : ''}</p>
          {m.source === 'THESPORTSDB' && <Link href={`/experiences/sports/clubs/match/${m.eventId}`} className="mt-3 inline-flex h-9 items-center rounded-full bg-ds-primary-soft px-4 text-xs font-bold text-ds-primary-strong hover:bg-ds-primary hover:text-ds-primary-ink">Stats, lineups & H2H ›</Link>}
        </div>
      </section>
      <div className="mx-auto max-w-3xl space-y-3 px-4 pt-4">
        <div className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line">
          <div className="flex items-center justify-between"><h2 className="text-[1rem] font-extrabold">Official predictions</h2><span className="text-xs font-semibold text-ds-ink-muted">{done}/{data.selections.length} settled</span></div>
          <ul className="mt-2 space-y-2">
            {data.selections.map((s) => (
              <li key={s.id} className="rounded-xl bg-ds-surface-sunken p-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1"><span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-ds-ink-muted">{s.marketLabel}{s.post?.kind === 'SLIP' ? ' · on a bet slip' : ''}</span><span className="block text-[0.92rem] font-bold">{s.label}</span></span>
                  <Odds s={s} />
                  <StatusChip status={s.status} small />
                </div>
                {(s.odds != null || s.bookmaker) && <p className="mt-1 text-[0.7rem] text-ds-ink-muted">{s.odds != null ? `Odds ${s.odds.toFixed(2)}` : ''}{s.bookmaker ? ` · ${s.bookmaker}` : ''}{s.oddsCheckedAt ? ` · checked ${when(s.oddsCheckedAt)}` : ''} — odds change; check the bookmaker.</p>}
                {s.analysis && <p className="mt-1.5 whitespace-pre-line text-[0.82rem] text-ds-ink">{s.analysis}</p>}
                {s.imageUrl && <img src={s.imageUrl} alt="" className="mt-2 max-h-64 w-full rounded-xl object-cover" loading="lazy" />}
                {s.settledAt && <p className="mt-1 text-[0.7rem] text-ds-ink-muted">Settled {when(s.settledAt)}</p>}
              </li>
            ))}
          </ul>
        </div>
        {data.posts.filter((p) => p.description || p.imageUrl).map((p) => (
          <div key={p.id} className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line">
            <p className="text-[0.68rem] font-bold uppercase tracking-wide text-ds-primary-strong">{p.kind === 'SLIP' ? 'From a bet slip' : 'Analysis'}</p>
            <Link href={`${PRED_BASE}/p/${p.id}`} className="block font-extrabold">{p.title}</Link>
            {p.description && <p className="mt-1 whitespace-pre-line text-[0.85rem] text-ds-ink">{p.description}</p>}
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
  const [staff, setStaff] = useState(false);
  const [who, setWho] = useState(false);
  const seen = useRef('');
  useEffect(() => {
    if (!post || post.kind !== 'SLIP' || seen.current === post.id) return;
    seen.current = post.id;
    void api.post('/public/predictions/audience', { postId: post.id, action: 'VIEW' }).catch(() => undefined);
    void api.get<CommunityInfo>('/public/predictions/community').then((r) => setStaff(!!r.staff)).catch(() => undefined);
  }, [post]);
  if (error) return <div className="mx-auto max-w-3xl px-4 pt-6"><p className="rounded-2xl bg-ds-surface-raised p-6 text-center text-sm text-ds-ink-muted">{error}</p><Link href={PRED_BASE} className="mt-3 block text-center text-sm font-bold text-ds-primary-strong">‹ All predictions</Link></div>;
  if (!post) return <div className="mx-auto max-w-3xl px-4 pt-6"><Loading /></div>;
  return (
    <div className="min-h-[100svh] bg-ds-surface-sunken pb-10">
      <Hero title={post.title} blurb={post.kind === 'SLIP' ? 'Official bet slip' : post.kind === 'TIP' ? 'Official tip' : 'Official prediction'} />
      <div className="mx-auto max-w-3xl space-y-3 px-4 pt-4">
        {post.kind === 'SLIP' && post.selections.length > 0 && <SlipTicket post={post} />}
        <div className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line">
          <div className="flex items-center gap-2"><span className="flex-1 text-sm text-ds-ink-muted">Posted {when(post.publishedAt)}</span>{awaitingResult(post) && !['WON', 'LOST', 'VOID'].includes(post.outcome) ? <span className="rounded-full bg-ds-citrus-soft px-2.5 py-1 text-xs font-bold text-ds-citrus-ink">Awaiting verification</span> : <StatusChip status={post.outcome} />}</div>
          {post.kind === 'SLIP' && (post.validUntil || post.verifiedAt) && (
            <dl className="mt-1 grid grid-cols-2 gap-x-3 text-[0.78rem]" data-testid="slip-dates">
              {post.validUntil && <><dt className="text-ds-ink-muted">Expiry</dt><dd className="font-semibold">{new Date(post.validUntil).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', ...(post.expiryTimeZone ? { timeZone: post.expiryTimeZone } : {}) })}{post.expiryTimeZone ? ` (${post.expiryTimeZone.replace(/_/g, ' ')})` : ''}</dd></>}
              {post.verifiedAt && <><dt className="text-ds-ink-muted">Verified</dt><dd className="font-semibold">{when(post.verifiedAt)}</dd></>}
              {post.verifiedAt && post.voidRule && <><dt className="text-ds-ink-muted">Void selections</dt><dd className="font-semibold">{post.voidRule === 'REMOVE_LEG' ? 'Counted at odds 1.00' : post.voidRule === 'SLIP_VOID' ? 'Slip made void' : 'Decided by the team'}</dd></>}
            </dl>
          )}
          {post.totalOdds != null && <p className="mt-1 text-sm">Total odds <strong>{post.totalOdds.toFixed(2)}</strong>{post.stake != null ? ` · Stake ${post.currency ?? ''} ${post.stake.toLocaleString()}` : ''}</p>}
          <Progress p={post.progress} />
          <div className="mt-3"><Codes post={post} /></div>
          {staff && <button type="button" onClick={() => setWho(true)} data-testid="post-audience" className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-ds-primary-soft text-[0.8rem] font-bold text-ds-primary-strong">👁 Who viewed · ⧉ who copied the codes</button>}
          {who && <AudienceSheet postId={post.id} title={post.title} onClose={() => setWho(false)} />}
        </div>
        {post.imageUrl && <SlipImage src={post.imageUrl} alt={`Bet slip: ${post.title}`} className="h-72 w-full bg-ds-surface-raised" />}
        {post.description && <p className="whitespace-pre-line rounded-2xl bg-ds-surface-raised p-3 text-[0.88rem] text-ds-ink shadow-ds-1 ring-1 ring-ds-line">{post.description}</p>}
        {post.selections.length > 0 && !(post.kind === 'SLIP' && !post.imageUrl) && (
          <div className="rounded-2xl bg-ds-surface-raised p-3 shadow-ds-1 ring-1 ring-ds-line">
            <h2 className="font-extrabold">Selections</h2>
            <ul className="mt-2 space-y-2">
              {post.selections.map((s) => (
                <li key={s.id} className="rounded-xl bg-ds-surface-sunken p-2.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.68rem] font-semibold uppercase tracking-wide text-ds-ink-muted">{s.match ? <Link href={`${PRED_BASE}/match/${s.match.id}`} className="underline-offset-2 hover:underline">{s.match.home.name} vs {s.match.away.name} · {when(s.match.kickoffAt)}</Link> : s.matchText ?? s.marketLabel}</span>
                      <span className="block text-[0.9rem] font-bold">{s.label}</span>
                    </span>
                    <Odds s={s} />
                    <StatusChip status={s.status} small />
                  </div>
                  {s.analysis && <p className="mt-1 text-[0.8rem] text-ds-ink">{s.analysis}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {post.history.length > 0 && (
          <div className="rounded-2xl bg-ds-surface-raised p-3 text-[0.78rem] shadow-ds-1 ring-1 ring-ds-line">
            <h2 className="text-sm font-extrabold">Result history</h2>
            <ul className="mt-1 space-y-1 text-ds-ink">{post.history.map((h, i) => <li key={i}>{when(h.createdAt)} · {post.selections.find((s) => s.id === h.selectionId)?.label ?? 'Slip'}: {(h.fromStatus ?? '').toLowerCase()} → <strong>{(h.toStatus ?? '').toLowerCase().replace('_', ' ')}</strong>{h.source ? ` (${h.source})` : ''}</li>)}</ul>
          </div>
        )}
        <Disclaimer compact />
      </div>
    </div>
  );
}
