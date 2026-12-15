'use client';

import { useEffect, useRef, useState } from 'react';
import { PREDICTION_MARKETS, marketSpec, needsLine, pickChoices } from '@enhakkore/shared';
import { api } from '@/lib/api';

/**
 * Choose a bet the way bookmakers lay it out: the market first (1X2, Double
 * Chance, Over/Under…), then that market's own options as buttons (1 · X · 2,
 * 1X · X2 · 12, Over · Under with its lines). Used by the tips form and the
 * slip builder.
 */

export interface PickValue { market: string; pick: string; line: string; scope: 'MATCH' | 'HOME' | 'AWAY'; playerName: string; label: string }

export const MARKET_ICON: Record<string, string> = { MATCH_RESULT: '🏆', DOUBLE_CHANCE: '🔀', DRAW_NO_BET: '🤝', HANDICAP: '⚖️', GOALS: '⚽', BTTS: '🥅', CORNERS: '🚩', CARDS: '🟨', FOULS: '🦶', SHOTS: '🎯', SHOTS_ON_TARGET: '🎯', PLAYER_SCORE: '👟', OTHER: '✏️' };
const SHORT: Record<string, string> = { MATCH_RESULT: '1X2', GOALS: 'Over/Under', BTTS: 'GG/NG', SHOTS_ON_TARGET: 'On target' };

export const defaultLine = (market: string) => {
  if (market === 'HANDICAP') return '-1';
  const l = marketSpec(market)?.lines;
  return l?.length ? String(l[Math.min(2, l.length - 1)]) : '';
};
export const blankPick = (market = 'MATCH_RESULT'): PickValue => ({ market, pick: marketSpec(market)!.picks[0]!, line: defaultLine(market), scope: 'MATCH', playerName: '', label: '' });

/** What is missing before the pick can be saved, or null. */
export function pickProblem(p: PickValue): string | null {
  const spec = marketSpec(p.market);
  if (!spec) return 'Choose a market.';
  if (needsLine(p.market, p.pick) && (p.line === '' || Number.isNaN(Number(p.line)))) return `Choose the line for ${spec.label}.`;
  if (p.market === 'HANDICAP' && (!Number.isInteger(Number(p.line)) || Number(p.line) === 0)) return 'The handicap is a whole number of goals, like -1 or +2.';
  if (p.market === 'PLAYER_SCORE' && !p.playerName.trim()) return 'Name the player.';
  if (p.market === 'OTHER' && !p.label.trim()) return 'Write the pick.';
  return null;
}

/** The pick as the API takes it. */
export const pickPayload = (p: PickValue) => ({
  market: p.market, pick: p.pick, line: needsLine(p.market, p.pick) && p.line !== '' ? Number(p.line) : null,
  scope: marketSpec(p.market)?.teamScope ? p.scope : 'MATCH', playerName: p.playerName.trim() || null, label: p.market === 'OTHER' ? p.label.trim() : null,
});

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function MarketPicker({ home, away, value, onChange, testid }: { home: string; away: string; value: PickValue; onChange: (v: PickValue) => void; testid?: string }) {
  const spec = marketSpec(value.market)!;
  const set = (patch: Partial<PickValue>) => onChange({ ...value, ...patch });
  const choose = (market: string) => onChange({ ...blankPick(market), playerName: '', label: '' });
  const choices = pickChoices(value.market, home || 'Home', away || 'Away');
  const lined = needsLine(value.market, value.pick);
  const lines = spec.lines ?? [];
  const typedLine = lines.map(String).includes(value.line) ? '' : value.line;
  const chip = (on: boolean) => `shrink-0 rounded-full px-3 py-2 text-[0.8rem] font-bold ring-1 transition ${on ? 'bg-ds-ink text-ds-surface ring-ds-ink' : 'bg-ds-surface-raised text-ds-ink ring-ds-line'}`;
  return (
    <div data-testid={testid}>
      <p className="mb-1 text-[0.68rem] font-bold uppercase tracking-wide text-ds-ink-muted">Market</p>
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar" role="listbox" aria-label="Market">
        {PREDICTION_MARKETS.map((m) => (
          <button key={m.key} type="button" role="option" aria-selected={value.market === m.key} data-testid={`mk-${m.key}`} onClick={() => choose(m.key)} className={chip(value.market === m.key)}>
            <span aria-hidden>{MARKET_ICON[m.key]}</span> {SHORT[m.key] ?? m.label}
          </button>
        ))}
      </div>

      {value.market !== 'OTHER' && (
        <>
          <p className="mb-1 mt-2.5 text-[0.68rem] font-bold uppercase tracking-wide text-ds-ink-muted">{spec.label} · option</p>
          <div className={`grid gap-1.5 ${choices.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {choices.map((c) => {
              const on = value.pick === c.pick;
              return (
                <button key={c.pick} type="button" aria-pressed={on} data-testid={`op-${c.pick}`} onClick={() => set({ pick: c.pick })} className={`flex min-h-[3.25rem] flex-col items-center justify-center rounded-xl px-1 ring-1 transition ${on ? 'bg-ds-primary text-ds-primary-ink ring-ds-primary' : 'bg-ds-surface-sunken text-ds-ink ring-transparent'}`}>
                  <span className="text-[0.95rem] font-extrabold leading-none">{c.code}{value.market === 'HANDICAP' && value.line ? ` (${signed(Number(value.line))})` : ''}{lined && value.market !== 'HANDICAP' && value.line ? ` ${value.line}` : ''}</span>
                  <span className={`mt-1 max-w-full truncate text-[0.66rem] ${on ? 'text-ds-primary-ink/80' : 'text-ds-ink-muted'}`}>{c.hint}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {lined && (
        <>
          <p className="mb-1 mt-2.5 text-[0.68rem] font-bold uppercase tracking-wide text-ds-ink-muted">{value.market === 'HANDICAP' ? `Handicap on ${home || 'home'}` : 'Line'}</p>
          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar">
            {lines.map((l) => <button key={l} type="button" aria-pressed={value.line === String(l)} data-testid={`ln-${l}`} onClick={() => set({ line: String(l) })} className={chip(value.line === String(l))}>{value.market === 'HANDICAP' ? signed(l) : l}</button>)}
            <input inputMode="decimal" aria-label="Other line" placeholder="Other" value={typedLine} onChange={(e) => set({ line: e.target.value.replace(value.market === 'HANDICAP' ? /[^0-9-]/g : /[^0-9.]/g, '') })} className="h-9 w-20 shrink-0 rounded-full border border-ds-line px-3 text-sm" />
          </div>
        </>
      )}

      {spec.teamScope && (
        <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar">
          {([['MATCH', 'Whole match'], ['HOME', `${home || 'Home'} only`], ['AWAY', `${away || 'Away'} only`]] as const).map(([k, t]) => (
            <button key={k} type="button" aria-pressed={value.scope === k} onClick={() => set({ scope: k })} className={`${chip(value.scope === k)} !py-1.5 !text-[0.72rem]`}>{t}</button>
          ))}
        </div>
      )}

      {value.market === 'PLAYER_SCORE' && <input value={value.playerName} onChange={(e) => set({ playerName: e.target.value })} placeholder="Player name" aria-label="Player name" className="mt-2 h-11 w-full rounded-xl border border-ds-line px-3 text-sm" />}
      {value.market === 'OTHER' && <input value={value.label} onChange={(e) => set({ label: e.target.value })} placeholder="Write the pick, e.g. Simba to win both halves" aria-label="Pick wording" className="mt-2 h-11 w-full rounded-xl border border-ds-line px-3 text-sm" />}
    </div>
  );
}

/**
 * A team box: type a name and choose it from the sports data (with its crest),
 * or keep what you typed when the team is not listed.
 */
export function TeamInput({ value, onChange, placeholder, label }: { value: string; onChange: (name: string, logo?: string | null) => void; placeholder: string; label: string }) {
  const [found, setFound] = useState<{ id: number; name: string; logo: string; country: string }[]>([]);
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current) { picked.current = false; return; }
    const q = value.trim();
    if (q.length < 3) { setFound([]); return; }
    const t = setTimeout(() => { void api.get<{ teams: typeof found }>(`/public/sports/search?q=${encodeURIComponent(q)}`).then((r) => setFound((r.teams ?? []).slice(0, 6))).catch(() => setFound([])); }, 300);
    return () => clearTimeout(t);
  }, [value]);
  return (
    <div className="relative min-w-0 flex-1">
      <input value={value} onChange={(e) => { onChange(e.target.value, null); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder={placeholder} aria-label={label} autoComplete="off" className="h-11 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-3 text-sm font-semibold" />
      {open && found.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl bg-ds-surface-raised py-1 shadow-[0_12px_32px_rgba(0,0,0,0.18)] ring-1 ring-ds-line">
          {found.map((t) => (
            <li key={t.id}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { picked.current = true; onChange(t.name, t.logo || null); setOpen(false); setFound([]); }} className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm hover:bg-ds-surface-sunken">
                {t.logo ? <img src={t.logo} alt="" className="h-5 w-5 object-contain" /> : <span className="h-5 w-5" />}
                <span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>
                <span className="shrink-0 text-[0.7rem] text-ds-ink-muted">{t.country}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
