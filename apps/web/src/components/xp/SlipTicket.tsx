'use client';

import { betLine } from '@enhakkore/shared';
import type { PPost, PSelection } from './Predictions';

/**
 * A bet slip drawn as a ticket, the way bookmakers show one: a card, each
 * match as "Home - Away", the market and option under it, the odds on the
 * right, and the total at the bottom, under the Enhakkore mark. `compact`
 * shows the first rows only (the card in the list); the slip page shows all.
 */

const LEG: Record<string, { icon: string; color: string; label: string }> = {
  WON: { icon: '✓', color: 'var(--ds-success)', label: 'Won' },
  LOST: { icon: '✕', color: 'var(--ds-danger)', label: 'Lost' },
  VOID: { icon: '–', color: 'var(--ds-ink-muted)', label: 'Void' },
  POSTPONED: { icon: '⏸', color: 'var(--ds-warning)', label: 'Postponed' },
  UNDER_REVIEW: { icon: '?', color: 'var(--ds-warning)', label: 'Under review' },
};

const teamsOf = (s: PSelection) => (s.match ? `${s.match.home.name} - ${s.match.away.name}` : (s.matchText ?? '').replace(/\s+vs\.?\s+/i, ' - '));
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: '2-digit' });

export function legText(s: PSelection) {
  return betLine({ market: s.market, pick: s.pick, line: s.line, scope: s.scope, playerName: s.playerName, label: s.label, home: s.match?.home.name, away: s.match?.away.name });
}

/** Whether the slip's time is up while results are still open. */
export const awaitingResult = (post: PPost) => post.lifecycle === 'AWAITING' || (post.lifecycle !== 'SETTLED' && !!post.validUntil && new Date(post.validUntil).getTime() <= Date.now() && ['PENDING', 'POSTPONED', 'UNDER_REVIEW'].includes(post.outcome));

/** The result badge: green Won, red Lost, grey Void, amber Awaiting verification.
 *  `c` is the text colour and `bg` the soft fill, both design tokens. */
export function slipBadge(post: PPost) {
  if (post.outcome === 'WON') return { t: 'WON', c: 'var(--ds-success)', bg: 'var(--ds-success-soft)' };
  if (post.outcome === 'LOST') return { t: 'LOST', c: 'var(--ds-danger)', bg: 'var(--ds-danger-soft)' };
  if (post.outcome === 'VOID') return { t: 'VOID', c: 'var(--ds-ink-muted)', bg: 'var(--ds-surface-sunken)' };
  if (awaitingResult(post)) return { t: 'AWAITING VERIFICATION', c: 'var(--ds-warning)', bg: 'var(--ds-warning-soft)' };
  return null;
}

export function SlipTicket({ post, compact = false }: { post: PPost; compact?: boolean }) {
  const legs = post.selections;
  const shown = compact ? legs.slice(0, 3) : legs;
  const more = legs.length - shown.length;
  const total = post.totalOdds ?? (legs.length && legs.every((l) => l.odds != null) ? Math.round(legs.reduce((a, l) => a * (l.odds ?? 1), 1) * 100) / 100 : null);
  const waiting = awaitingResult(post);
  const result = slipBadge(post);
  return (
    <div className="overflow-hidden rounded-ds-lg bg-ds-surface-raised text-ds-ink shadow-ds-1 ring-1 ring-ds-line" data-testid="slip-ticket">
      <div className="flex items-center gap-2 border-b border-dashed border-ds-line-strong bg-ds-primary-soft px-3 py-2.5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ds-surface-raised p-1 ring-1 ring-ds-line"><img src="/partners/enhakkore-mark.webp" alt="Enhakkore" className="h-full w-full object-contain" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.62rem] font-bold uppercase tracking-[0.14em] text-ds-primary-strong">Enhakkore · Bet slip</span>
          <span className="block truncate text-[0.86rem] font-extrabold leading-tight">{legs.length} {legs.length === 1 ? 'selection' : 'selections'}{legs.length > 1 ? ' · Multiple' : ''}</span>
        </span>
        {result && <span className="shrink-0 rounded-full px-2.5 py-1 text-[0.62rem] font-extrabold tracking-wide" style={{ background: result.bg, color: result.c }} data-testid="ticket-result">{result.t}</span>}
      </div>
      <ul className="divide-y divide-ds-line">
        {shown.map((s) => {
          const l = legText(s);
          const st = LEG[s.status];
          return (
            <li key={s.id} className="flex items-center gap-2.5 px-3 py-2.5" data-testid="ticket-leg">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-black" style={st ? { background: st.color, color: 'var(--ds-surface-raised)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ds-line-strong)' }} title={st?.label ?? 'Pending'} aria-label={st?.label ?? 'Pending'}>{st?.icon ?? ''}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.88rem] font-bold">{teamsOf(s) || l.market}</span>
                <span className="block truncate text-[0.74rem] text-ds-ink-muted">{l.market} - <span className="font-semibold text-ds-ink">{l.option}</span></span>
                {!compact && s.match && <span className="block text-[0.66rem] text-ds-ink-muted">{dayOf(s.match.kickoffAt)}{s.match.league.name && s.match.league.name !== 'Other matches' ? ` · ${s.match.league.name}` : ''}{s.match.score.home != null && s.match.score.away != null && s.status !== 'PENDING' ? ` · FT ${s.match.score.home}-${s.match.score.away}` : ''}</span>}
              </span>
              {s.odds != null && <span className="shrink-0 text-[0.92rem] font-extrabold tabular-nums">{s.odds.toFixed(2)}</span>}
            </li>
          );
        })}
        {more > 0 && <li className="px-3 py-2 text-[0.74rem] font-semibold text-ds-ink-muted">+ {more} more {more === 1 ? 'selection' : 'selections'} — open to see all</li>}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-dashed border-ds-line-strong bg-ds-surface-sunken px-3 py-2.5">
        <span className="text-[0.72rem] text-ds-ink-muted">{post.verifiedAt ? `Verified ${new Date(post.verifiedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : post.validUntil ? `${waiting || post.expired ? 'Expired' : 'Expires'} ${new Date(post.validUntil).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(post.expiryTimeZone ? { timeZone: post.expiryTimeZone } : {}) })}${post.expiryTimeZone === 'Africa/Dar_es_Salaam' ? ' EAT' : ''}` : 'Total odds'}</span>
        {total != null && <span className="text-[0.95rem] font-extrabold tabular-nums"><span className="mr-1 text-[0.7rem] font-semibold text-ds-ink-muted">Odds</span>{total.toFixed(2)}</span>}
      </div>
    </div>
  );
}
