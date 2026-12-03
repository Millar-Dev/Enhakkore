'use client';

import { useMemo, useState } from 'react';
import { selectionLabel } from '@enhakkore/shared';
import { Panel, btn } from '@/components/admin/AdminShell';
import { tell } from '@/components/ui/AskSheet';
import { MarketPicker, TeamInput, blankPick, pickPayload, pickProblem, type PickValue } from '@/components/xp/MarketPicker';
import { SlipTicket } from '@/components/xp/SlipTicket';
import type { PPost, PSelection } from '@/components/xp/Predictions';
import { can } from '@/lib/admin';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * The quick way to publish a bet slip: one row per match (date, Home vs Away,
 * market, option, odds), "+ Add team" for the next one, the two booking codes
 * and the time the slip closes. Members see it drawn as a ticket; when its
 * time is up it waits in Bet Slip Settlement until the team verifies it.
 */

interface Row { key: string; date: string; time: string; home: string; away: string; homeLogo: string | null; awayLogo: string | null; pick: PickValue; odds: string }

const rid = () => Math.random().toString(36).slice(2);
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localStamp = (addHours: number) => { const d = new Date(Date.now() + addHours * 3600_000); d.setMinutes(0, 0, 0); return `${localDate(d)}T${pad(d.getHours())}:00`; };
const newRow = (date = localDate()): Row => ({ key: rid(), date, time: '', home: '', away: '', homeLogo: null, awayLogo: null, pick: blankPick(), odds: '' });
/** Kick-off as an instant; a row without a time is taken as midday that day. */
const kickoff = (r: Row) => new Date(`${r.date}T${r.time || '12:00'}`);

export function SimpleSlipBuilder({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [codes, setCodes] = useState({ betpawa: '', sportybet: '' });
  const [closes, setCloses] = useState(localStamp(24));
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [stake, setStake] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (key: string, patch: Partial<Row>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const words = (r: Row) => selectionLabel({ market: r.pick.market, pick: r.pick.pick, line: r.pick.line === '' ? null : Number(r.pick.line), scope: r.pick.scope, playerName: r.pick.playerName, home: r.home.trim() || 'Home', away: r.away.trim() || 'Away' }) || r.pick.label;
  const total = rows.length && rows.every((r) => Number(r.odds) > 1) ? Math.round(rows.reduce((a, r) => a * Number(r.odds), 1) * 100) / 100 : null;

  // The ticket as members will see it.
  const preview = useMemo<PPost>(() => ({
    id: 'preview', kind: 'SLIP', title: title || 'Bet slip', description: null, imageUrl: null, sport: 'football',
    codes: { betpawa: codes.betpawa || null, sportybet: codes.sportybet || null, checkedAt: null, validity: 'UNKNOWN' },
    stake: null, totalOdds: total, currency: null, validFrom: null, validUntil: closes ? new Date(closes).toISOString() : null, expired: false,
    status: 'DRAFT', outcome: 'PENDING', settledAt: null, publishedAt: null, createdAt: new Date().toISOString(), progress: { settled: 0, total: rows.length, won: 0, lost: 0, void: 0 },
    selections: rows.map((r) => {
      const p = pickPayload(r.pick);
      return {
        id: r.key, market: p.market, marketLabel: '', pick: p.pick, line: p.line, scope: p.scope, playerName: p.playerName, label: p.label ?? words(r),
        odds: Number(r.odds) > 1 ? Number(r.odds) : null, bookmaker: null, oddsCheckedAt: null, analysis: null, imageUrl: null, matchText: null, status: 'PENDING', settledAt: null, oddsHistory: [],
        match: { id: r.key, eventId: '', source: 'MANUAL', sport: 'football', league: { id: null, name: null, logo: null, round: null }, home: { id: null, name: r.home.trim() || 'Home', logo: r.homeLogo }, away: { id: null, name: r.away.trim() || 'Away', logo: r.awayLogo }, kickoffAt: r.date ? kickoff(r).toISOString() : new Date().toISOString(), venue: null, status: 'NS', score: { home: null, away: null } },
      } satisfies PSelection;
    }),
  }), [rows, codes, closes, total, title]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    for (const [i, r] of rows.entries()) {
      const n = `Team ${i + 1}`;
      if (!r.date) return void tell(`Choose the date played for ${n}.`);
      if (!r.home.trim() || !r.away.trim()) return void tell(`Choose or type both teams for ${n}.`);
      if (r.home.trim().toLowerCase() === r.away.trim().toLowerCase()) return void tell(`The two teams in ${n} must be different.`);
      const problem = pickProblem(r.pick);
      if (problem) return void tell(`${n}: ${problem}`);
      if (r.odds && !(Number(r.odds) > 1)) return void tell(`${n}: odds must be above 1.00.`);
    }
    if (!closes) return void tell('Set when the slip closes.');
    setBusy(true);
    try {
      const first = rows[0]!;
      await api.post('/cc/predictions/slips', {
        title: title.trim() || `${rows.length > 1 ? `${rows.length}-team slip` : 'Bet slip'}: ${first.home.trim()} vs ${first.away.trim()}${rows.length > 1 ? ' +' : ''}`,
        imageUrl: null,
        bookmakers: [codes.betpawa && 'BETPAWA', codes.sportybet && 'SPORTYBET'].filter(Boolean),
        betpawaCode: codes.betpawa || null, sportybetCode: codes.sportybet || null,
        description: notes.trim() || null, stake: stake ? Number(stake) : null, totalOdds: total, currency: 'TZS',
        validFrom: new Date().toISOString(), validUntil: new Date(closes).toISOString(), expiryTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || null, status,
        selections: rows.map((r) => ({
          manual: { home: r.home.trim(), away: r.away.trim(), league: null, kickoffAt: kickoff(r).toISOString() },
          ...pickPayload(r.pick), label: r.pick.market === 'OTHER' ? r.pick.label.trim() : null,
          odds: Number(r.odds) > 1 ? Number(r.odds) : null, bookmaker: Number(r.odds) > 1 ? (codes.sportybet && !codes.betpawa ? 'SportyBet' : 'BetPawa') : null,
        })),
      });
      void tell(status === 'PUBLISHED' ? 'Published — the slip is live now.' : 'Saved as a draft.');
      onDone();
    } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not save the slip.'); } finally { setBusy(false); }
  };

  const codeInput = 'field font-mono uppercase tracking-wider';
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <Panel title="Teams on the slip">
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={r.key} className="rounded-2xl bg-[#f8faf8] p-3 ring-1 ring-black/5" data-testid="slip-row">
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0f5132] text-xs font-extrabold text-white">{i + 1}</span>
                  <p className="min-w-0 flex-1 truncate text-sm font-extrabold">{r.home && r.away ? `${r.home} vs ${r.away}` : `Team ${i + 1}`}</p>
                  {rows.length > 1 && <button type="button" className={btn.smallDanger} onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>Remove</button>}
                </div>
                <div className="grid grid-cols-[1fr_7rem] gap-2">
                  <label className="text-xs font-semibold text-ink-muted">Date played<input type="date" className="field mt-1" value={r.date} onChange={(e) => update(r.key, { date: e.target.value })} aria-label={`Date played, team ${i + 1}`} /></label>
                  <label className="text-xs font-semibold text-ink-muted">Time (optional)<input type="time" className="field mt-1" value={r.time} onChange={(e) => update(r.key, { time: e.target.value })} aria-label={`Kick-off time, team ${i + 1}`} /></label>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <TeamInput value={r.home} onChange={(n, logo) => update(r.key, { home: n, homeLogo: logo ?? null })} placeholder="Home team" label={`Home team ${i + 1}`} />
                  <span className="shrink-0 text-xs font-extrabold text-ink-muted">vs</span>
                  <TeamInput value={r.away} onChange={(n, logo) => update(r.key, { away: n, awayLogo: logo ?? null })} placeholder="Away team" label={`Away team ${i + 1}`} />
                </div>
                <div className="mt-3"><MarketPicker home={r.home.trim()} away={r.away.trim()} value={r.pick} onChange={(pick) => update(r.key, { pick })} testid={`row-market-${i}`} /></div>
                <div className="mt-2 grid grid-cols-[1fr_8rem] items-end gap-2">
                  <p className="rounded-xl bg-white px-3 py-2 text-[0.8rem] ring-1 ring-black/5"><span className="text-ink-muted">Pick:</span> <b>{words(r) || '…'}</b></p>
                  <label className="text-xs font-semibold text-ink-muted">Odds<input inputMode="decimal" className="field mt-1" placeholder="1.85" value={r.odds} onChange={(e) => update(r.key, { odds: e.target.value.replace(/[^0-9.]/g, '') })} aria-label={`Odds, team ${i + 1}`} /></label>
                </div>
              </div>
            ))}
          </div>
          <button type="button" data-testid="add-team" className={`${btn.secondary} mt-3 w-full`} onClick={() => setRows((l) => [...l, newRow(l.at(-1)?.date)])}>+ Add team</button>
        </Panel>

        <Panel title="Booking codes">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="rounded-2xl bg-[#f2fbf4] p-3 ring-1 ring-[#bbe5c7]"><span className="text-sm font-extrabold text-[#0f5132]">BetPawa</span><input className={`${codeInput} mt-1`} placeholder="Booking code" value={codes.betpawa} onChange={(e) => setCodes((c) => ({ ...c, betpawa: e.target.value.replace(/[^A-Za-z0-9-]/g, '') }))} aria-label="BetPawa booking code" /></label>
            <label className="rounded-2xl bg-[#f3f7ff] p-3 ring-1 ring-[#c8d8f5]"><span className="text-sm font-extrabold text-[#1d4ed8]">SportyBet</span><input className={`${codeInput} mt-1`} placeholder="Booking code" value={codes.sportybet} onChange={(e) => setCodes((c) => ({ ...c, sportybet: e.target.value.replace(/[^A-Za-z0-9-]/g, '') }))} aria-label="SportyBet booking code" /></label>
          </div>
          <p className="mt-2 text-xs text-ink-muted">Type each code exactly as the bookmaker shows it. Leave a box empty if there is no code there.</p>
        </Panel>

        <Panel title="Time limit and publish">
          <label className="block text-xs font-semibold text-ink-muted">Slip closes at<input type="datetime-local" className="field mt-1" value={closes} onChange={(e) => setCloses(e.target.value)} aria-label="Slip closes at" /></label>
          <p className="mt-1 text-xs text-ink-muted">When this time is up the slip moves to <b>Bet Slip Settlement</b>, where the team verifies the result.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <input className="field" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
            <input className="field" inputMode="decimal" placeholder="Stake in TZS (optional)" value={stake} onChange={(e) => setStake(e.target.value.replace(/[^0-9.]/g, ''))} aria-label="Stake" />
          </div>
          <textarea className="field mt-2 min-h-16" placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
          <p className="mt-2 text-sm">{rows.length} team{rows.length === 1 ? '' : 's'}{total ? <> · total odds <b>{total.toFixed(2)}</b></> : ''}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {can(user, 'predictions.publish') && <button type="button" disabled={busy} data-testid="slip-publish" className={btn.green} onClick={() => save('PUBLISHED')}>{busy ? 'Publishing…' : 'Publish slip'}</button>}
            <button type="button" disabled={busy} className={btn.secondary} onClick={() => save('DRAFT')}>Save draft</button>
          </div>
        </Panel>
      </div>

      <div className="lg:sticky lg:top-4 lg:self-start">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-ink-muted">Preview — what members see</p>
        <SlipTicket post={preview} />
      </div>
    </div>
  );
}
