'use client';

import { useEffect, useMemo, useState } from 'react';
import { BOOK_GROUPS, BOOK_INTERVALS, BOOK_MARKETS, DEFAULT_TIMEZONE, TIME_ZONES, bookMarket, bookNeeds, bookOptions, bookSelection, bookTitle, formatWhen, timeZoneDisplayName, utcOffsetLabel, wallClockToUtc, zoneLabel, type BookMarket, type BookVars } from '@enhakkore/shared';
import { Panel, btn } from '@/components/admin/AdminShell';
import { ImagePick } from '@/components/admin/ImagePick';
import { askConfirm, tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { TeamInput } from '@/components/xp/MarketPicker';
import { SlipTicket } from '@/components/xp/SlipTicket';
import type { PPost, PSelection } from '@/components/xp/Predictions';
import { can } from '@/lib/admin';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * Create Bet Slip: the admin adds selections one at a time, the way a
 * bookmaker slip is built: pick the match (from the fixtures data, or typed),
 * the market from the full list (1X2, Double Chance, Over/Under, HT/FT,
 * handicaps, correct score, corners, cards, players…), the option, then types
 * the odds exactly as the bookmaker shows them. Nothing is generated: odds,
 * booking codes and the expiry are entered by hand. Markets the results data
 * can check are stored as checkable markets; the rest are stored as written
 * and settled by the team.
 */

interface Fx { id: number | string; date: string; league: { id: number; name: string; logo: string }; home: { id: number; name: string; logo: string }; away: { id: number; name: string; logo: string } }
interface Leg {
  key: string; eventId: string | null; home: string; away: string; homeLogo: string | null; awayLogo: string | null; league: string; kickoffAt: string;
  marketKey: string; vars: BookVars; option: string; odds: string;
}

const rid = () => Math.random().toString(36).slice(2);
const pad = (n: number) => String(n).padStart(2, '0');
const DEFAULT_ZONE = DEFAULT_TIMEZONE;
/** Every zone in the shared list (Dar es Salaam first), plus UTC. */
const ZONES = [...new Set([DEFAULT_ZONE, ...TIME_ZONES.map((z) => z.id), 'UTC'])];
const REMINDERS = [{ v: '', t: 'No reminder' }, { v: '15', t: '15 minutes before' }, { v: '30', t: '30 minutes before' }, { v: '60', t: '1 hour before' }, { v: '120', t: '2 hours before' }, { v: '1440', t: '1 day before' }];

/** The zone's offset from UTC (ms) at an instant. */
function zoneOffset(at: number, zone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)) - Math.floor(at / 1000) * 1000;
}
/** A wall-clock date and time in a zone, as a UTC instant. */
export function zonedToUtc(date: string, time: string, zone: string) {
  // The shared rule: a skipped wall time moves forward, a repeated one takes the earlier instant.
  return wallClockToUtc(`${date}T${time || '00:00'}`, zone) ?? new Date(Number.NaN);
}
/** Today (and a time some hours ahead) on the zone's clock. */
function zoneNow(zone: string, addHours = 0) {
  const t = Date.now() + addHours * 3600_000;
  const local = new Date(t + zoneOffset(t, zone));
  return { date: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`, time: `${pad(local.getUTCHours())}:00` };
}
/** A UTC instant as the zone's date and time. */
function zoneParts(iso: string, zone: string) {
  const t = new Date(iso).getTime();
  const local = new Date(t + zoneOffset(t, zone)).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}
/** A kick-off on the slip's clock with its zone label; without a zone, on this browser's clock. */
const fmtWhen = (iso: string, zone?: string) => (zone ? formatWhen(iso, { venueTz: zone }) : new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
const oddsOk = (v: string) => /^\d+(\.\d{1,3})?$/.test(v) && Number(v) >= 1.01 && Number(v) <= 10000;

function legPayload(l: Leg) {
  const m = bookMarket(l.marketKey)!;
  const opt = bookOptions(m, l.home, l.away, l.vars).find((o) => o.code === l.option) ?? { code: l.option, text: l.option };
  return bookSelection(m, opt, l.vars, l.home, l.away);
}
const sameMatch = (a: Leg, b: Leg) => (!!a.eventId && a.eventId === b.eventId) || (a.home.trim().toLowerCase() === b.home.trim().toLowerCase() && a.away.trim().toLowerCase() === b.away.trim().toLowerCase());

export function SlipBuilder({ onDone }: { onDone: () => void }) {
  const { user } = useSession();
  const [legs, setLegs] = useState<Leg[]>([]);
  const [editing, setEditing] = useState<Leg | 'new' | null>(null);
  const [codes, setCodes] = useState({ betpawa: '', sportybet: '' });
  const [ready, setReady] = useState(false);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [image, setImage] = useState('');
  const [zone, setZone] = useState(DEFAULT_ZONE);
  const [expiry, setExpiry] = useState(() => zoneNow(DEFAULT_ZONE, 24));
  const [reminder, setReminder] = useState('60');
  const [busy, setBusy] = useState(false);

  const total = legs.length && legs.every((l) => oddsOk(l.odds)) ? Math.round(legs.reduce((a, l) => a * Number(l.odds), 1) * 100) / 100 : null;
  const expiryAt = expiry.date ? zonedToUtc(expiry.date, expiry.time, zone) : null;
  const expiryOk = !!expiryAt && !Number.isNaN(expiryAt.getTime());

  const preview = useMemo<PPost>(() => ({
    id: 'preview', kind: 'SLIP', title: title || 'Bet slip', description: null, imageUrl: null, sport: 'football',
    codes: { betpawa: codes.betpawa || null, sportybet: codes.sportybet || null, checkedAt: null, validity: 'UNKNOWN' },
    stake: null, totalOdds: total, currency: null, validUntil: expiryOk ? expiryAt!.toISOString() : null, expired: false,
    status: 'DRAFT', outcome: 'PENDING', settledAt: null, publishedAt: null, createdAt: new Date().toISOString(), progress: { settled: 0, total: legs.length, won: 0, lost: 0, void: 0 },
    selections: legs.map((l) => {
      const p = legPayload(l);
      return {
        id: l.key, market: p.market, marketLabel: '', pick: p.pick, line: p.line, scope: p.scope, playerName: p.playerName, label: p.label ?? '',
        odds: oddsOk(l.odds) ? Number(l.odds) : null, bookmaker: null, oddsCheckedAt: null, analysis: null, imageUrl: null, matchText: null, status: 'PENDING', settledAt: null, oddsHistory: [],
        match: { id: l.key, eventId: l.eventId ?? '', source: l.eventId ? 'SPORTSDB' : 'MANUAL', sport: 'football', league: { id: null, name: l.league || null, logo: null, round: null }, home: { id: null, name: l.home, logo: l.homeLogo }, away: { id: null, name: l.away, logo: l.awayLogo }, kickoffAt: l.kickoffAt, venue: null, status: 'NS', score: { home: null, away: null } },
      } satisfies PSelection;
    }),
  }), [legs, codes, total, title, expiryOk ? expiryAt!.getTime() : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveLeg = async (leg: Leg) => {
    const p = legPayload(leg);
    const dup = legs.find((l) => l.key !== leg.key && sameMatch(l, leg) && legPayload(l).title === p.title && l.option === leg.option);
    if (dup && !(await askConfirm('This exact selection is already on the slip. Add it again?'))) return;
    setLegs((list) => (list.some((l) => l.key === leg.key) ? list.map((l) => (l.key === leg.key ? leg : l)) : [...list, leg]));
    setEditing(null);
  };
  const move = (i: number, d: -1 | 1) => setLegs((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });

  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    if (!legs.length) return void tell('Add at least one selection.');
    const bad = legs.findIndex((l) => !oddsOk(l.odds));
    if (bad >= 0) return void tell(`Selection ${bad + 1}: type the odds (1.01 or more).`);
    if (ready && !codes.betpawa && !codes.sportybet) return void tell('A bookmaker-ready slip needs at least one booking code (SportyBet or BetPawa).');
    if (!expiryOk) return void tell('Set the expiry date and time.');
    if (status === 'PUBLISHED' && expiryAt!.getTime() <= Date.now()) return void tell('The expiry is already past. Choose a later date and time.');
    setBusy(true);
    try {
      const first = legs[0]!;
      await api.post('/cc/predictions/slips', {
        title: title.trim() || `${legs.length > 1 ? `${legs.length}-selection accumulator` : 'Single'}: ${first.home} vs ${first.away}${legs.length > 1 ? ' +' : ''}`.slice(0, 140),
        imageUrl: image || null,
        bookmakers: [codes.betpawa && 'BETPAWA', codes.sportybet && 'SPORTYBET'].filter(Boolean),
        betpawaCode: codes.betpawa || null, sportybetCode: codes.sportybet || null, requireCode: ready,
        description: notes.trim() || null, totalOdds: total,
        validFrom: new Date().toISOString(), validUntil: expiryAt!.toISOString(), expiryTimeZone: zone, reminderMinutes: reminder ? Number(reminder) : null, status,
        selections: legs.map((l) => {
          const p = legPayload(l);
          return {
            ...(l.eventId ? { eventId: l.eventId } : { manual: { home: l.home.trim(), away: l.away.trim(), league: l.league.trim() || null, kickoffAt: l.kickoffAt } }),
            market: p.market, pick: p.pick, line: p.line, scope: p.scope, playerName: p.playerName, label: p.label,
            odds: Number(l.odds), bookmaker: codes.sportybet && !codes.betpawa ? 'SportyBet' : 'BetPawa',
          };
        }),
      });
      void tell(status === 'PUBLISHED' ? 'Published — the slip is live in Bet Slips and the Predictions Community.' : 'Saved as a draft.');
      onDone();
    } catch (e) { void tell(e instanceof ApiError ? e.message : 'Could not save the slip.'); } finally { setBusy(false); }
  };

  const codeInput = 'field font-mono uppercase tracking-wider';
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="space-y-4">
        <Panel title="Selections">
          {legs.length ? (
            <ul className="space-y-2" data-testid="slip-legs">
              {legs.map((l, i) => {
                const p = legPayload(l);
                return (
                  <li key={l.key} className="rounded-2xl bg-[#fbf9f5] p-3 ring-1 ring-black/5" data-testid="slip-leg">
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1a6340] text-xs font-extrabold text-white">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[0.7rem] font-semibold uppercase tracking-wide text-ink-muted">{l.league || 'Match'} · {fmtWhen(l.kickoffAt, zone)}</p>
                        <p className="truncate text-sm font-extrabold">{l.home} vs {l.away}</p>
                        <p className="text-[0.8rem] text-ink-muted">{p.title}: <b className="text-ink">{p.option}</b></p>
                      </div>
                      <span className="shrink-0 rounded-lg bg-white px-2 py-1 text-sm font-extrabold tabular-nums ring-1 ring-black/5">{oddsOk(l.odds) ? Number(l.odds).toFixed(2) : '—'}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5 pl-8">
                      <button type="button" className={btn.small} onClick={() => setEditing(l)} data-testid={`leg-edit-${i}`}>Edit</button>
                      <button type="button" className={btn.small} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move selection ${i + 1} up`}>↑</button>
                      <button type="button" className={btn.small} disabled={i === legs.length - 1} onClick={() => move(i, 1)} aria-label={`Move selection ${i + 1} down`}>↓</button>
                      <button type="button" className={btn.smallDanger} onClick={() => setLegs((x) => x.filter((y) => y.key !== l.key))}>Remove</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : <p className="rounded-2xl bg-[#fbf9f5] p-4 text-sm text-ink-muted ring-1 ring-black/5">No selections yet. Add the first match, its market, option and odds.</p>}
          <button type="button" data-testid="add-selection" className={`${btn.green} mt-3 w-full`} onClick={() => setEditing('new')}>{legs.length ? '+ Add Another Selection' : '+ Add Selection'}</button>
          <div className="mt-3 flex items-center justify-between rounded-2xl bg-[#111521] px-4 py-3 text-white" data-testid="slip-summary">
            <span className="text-sm"><b>{legs.length}</b> {legs.length === 1 ? 'selection' : 'selections'}{legs.length > 1 ? ' · Accumulator' : legs.length ? ' · Single' : ''}</span>
            <span className="text-sm">Total odds <b className="text-lg tabular-nums" data-testid="slip-total">{total ? total.toFixed(2) : '—'}</b></span>
          </div>
        </Panel>

        <Panel title="Booking codes">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="rounded-2xl bg-[#fbf6ec] p-3 ring-1 ring-[#f6ecd6]"><span className="text-sm font-extrabold text-[#8a6630]">SportyBet code</span><input className={`${codeInput} mt-1`} placeholder="Optional" value={codes.sportybet} onChange={(e) => setCodes((c) => ({ ...c, sportybet: e.target.value.replace(/[^A-Za-z0-9-]/g, '') }))} aria-label="SportyBet booking code" /></label>
            <label className="rounded-2xl bg-[#eaf5ef] p-3 ring-1 ring-[#217a4d]"><span className="text-sm font-extrabold text-[#1a6340]">BetPawa code</span><input className={`${codeInput} mt-1`} placeholder="Optional" value={codes.betpawa} onChange={(e) => setCodes((c) => ({ ...c, betpawa: e.target.value.replace(/[^A-Za-z0-9-]/g, '') }))} aria-label="BetPawa booking code" /></label>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={ready} onChange={(e) => setReady(e.target.checked)} className="h-4 w-4" data-testid="slip-ready" /> Bookmaker-ready (needs at least one code)</label>
          <p className="mt-1 text-xs text-ink-muted">Type each code exactly as the bookmaker gave it. Codes are never made up here; members get a copy button.</p>
        </Panel>

        <Panel title="Expiry">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs font-semibold text-ink-muted">Date<input type="date" className="field mt-1" value={expiry.date} onChange={(e) => setExpiry((x) => ({ ...x, date: e.target.value }))} aria-label="Expiry date" /></label>
            <label className="text-xs font-semibold text-ink-muted">Time<input type="time" className="field mt-1" value={expiry.time} onChange={(e) => setExpiry((x) => ({ ...x, time: e.target.value }))} aria-label="Expiry time" /></label>
            <label className="text-xs font-semibold text-ink-muted">Time zone<Select className="field mt-1" aria-label="Time zone" value={zone} onChange={(e) => setZone(e.target.value)}>{ZONES.map((z) => <option key={z} value={z}>{timeZoneDisplayName(z)} · {utcOffsetLabel(z)}</option>)}</Select></label>
          </div>
          <label className="mt-2 block text-xs font-semibold text-ink-muted">Reminder<Select className="field mt-1" aria-label="Reminder before expiry" value={reminder} onChange={(e) => setReminder(e.target.value)}>{REMINDERS.map((r) => <option key={r.v} value={r.v}>{r.t}</option>)}</Select></label>
          <p className="mt-2 text-xs text-ink-muted" data-testid="expiry-text">{expiryOk ? <>Expires <b>{expiryAt!.toLocaleString('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> {zone.replace(/_/g, ' ')} time. </> : null}At expiry the slip leaves the active list and waits in <b>Bet Slip Settlement</b>. Expiry never decides a result.</p>
        </Panel>

        <Panel title="Details and publish">
          <input className="field" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
          <textarea className="field mt-2 min-h-16" placeholder="Description (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Description" />
          <div className="mt-2"><ImagePick value={image} onChange={setImage} label="Add an image (optional)" /></div>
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

      {editing && <SelectionSheet zone={zone} initial={editing === 'new' ? null : editing} last={legs.at(-1) ?? null} onClose={() => setEditing(null)} onSave={saveLeg} />}
    </div>
  );
}

/* ------------------------------- Add / edit one selection ------------------------------- */

function SelectionSheet({ zone, initial, last, onClose, onSave }: { zone: string; initial: Leg | null; last: Leg | null; onClose: () => void; onSave: (l: Leg) => void }) {
  const [leg, setLeg] = useState<Leg>(() => initial ?? { key: rid(), eventId: null, home: '', away: '', homeLogo: null, awayLogo: null, league: '', kickoffAt: '', marketKey: 'FT_1X2', vars: {}, option: '', odds: '' });
  const [mode, setMode] = useState<'search' | 'type'>(initial && !initial.eventId ? 'type' : 'search');
  const [typed, setTyped] = useState(() => {
    if (initial && !initial.eventId && initial.kickoffAt) return zoneParts(initial.kickoffAt, zone);
    return { date: last?.kickoffAt ? zoneParts(last.kickoffAt, zone).date : zoneNow(zone).date, time: '' };
  });
  const [group, setGroup] = useState(() => bookMarket(initial?.marketKey ?? 'FT_1X2')!.group);
  const [find, setFind] = useState('');
  const set = (patch: Partial<Leg>) => setLeg((l) => ({ ...l, ...patch }));
  const m = bookMarket(leg.marketKey)!;
  const needs = bookNeeds(m);
  const home = leg.home.trim() || 'Home'; const away = leg.away.trim() || 'Away';
  const options = bookOptions(m, home, away, leg.vars);
  const matchSet = !!leg.home.trim() && !!leg.away.trim();
  const markets = find.trim() ? BOOK_MARKETS.filter((x) => `${x.label} ${x.period} ${x.group}`.toLowerCase().includes(find.trim().toLowerCase())) : BOOK_MARKETS.filter((x) => x.group === group);
  const chooseMarket = (x: BookMarket) => set({ marketKey: x.key, vars: x.lines?.length ? { line: x.lines[Math.min(2, x.lines.length - 1)] } : x.kind === 'interval' ? { interval: BOOK_INTERVALS[0] } : x.key === 'NEXT_GOAL' ? { goal: 1 } : {}, option: '' });
  const setVar = (patch: Partial<BookVars>) => setLeg((l) => ({ ...l, vars: { ...l.vars, ...patch }, option: 'homeGoals' in patch || 'awayGoals' in patch ? '' : l.option }));

  const done = () => {
    if (!matchSet) return void tell('Choose the match: pick it from the fixtures or type both teams.');
    if (leg.home.trim().toLowerCase() === leg.away.trim().toLowerCase()) return void tell('The two teams must be different.');
    if (!leg.eventId && !typed.date) return void tell('Choose the date the match is played.');
    if (needs.includes('line') && (leg.vars.line == null || Number.isNaN(leg.vars.line))) return void tell(`Choose the line for ${m.label}.`);
    if ((m.kind === 'ou' || m.kind === 'x12_ou' || m.kind === 'ou_yn') && (leg.vars.line ?? 0) < 0) return void tell('An over/under line cannot be below 0.');
    if (m.kind === 'hcp3' && (!Number.isInteger(leg.vars.line) || leg.vars.line === 0)) return void tell('A 3-way handicap is a whole number of goals, like -1 or +2.');
    if (needs.includes('score') && (leg.vars.homeGoals == null || leg.vars.awayGoals == null)) return void tell('Type the score for both teams.');
    if (needs.includes('player') && !leg.vars.player?.trim()) return void tell('Type the player’s name.');
    if (needs.includes('text') && (!leg.vars.marketText?.trim() || !leg.vars.optionText?.trim())) return void tell('Type the market and the option exactly as the bookmaker shows them.');
    if (!options.some((o) => o.code === leg.option)) return void tell('Choose an option.');
    if (!oddsOk(leg.odds)) return void tell('Type the odds (1.01 or more), exactly as the bookmaker shows them.');
    const kickoffAt = leg.eventId ? leg.kickoffAt : zonedToUtc(typed.date, typed.time || '12:00', zone).toISOString();
    onSave({ ...leg, home: leg.home.trim(), away: leg.away.trim(), kickoffAt });
  };

  const chip = (on: boolean) => `shrink-0 rounded-full px-3 py-1.5 text-[0.8rem] font-bold ring-1 transition ${on ? 'bg-[#1a6340] text-white ring-[#1a6340]' : 'bg-white text-[#0b0e16] ring-[#e9e4da]'}`;
  const step = (n: number, t: string) => <p className="mb-1.5 mt-4 flex items-center gap-2 text-[0.72rem] font-extrabold uppercase tracking-wide text-[#555]"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1a6340] text-[0.65rem] text-white">{n}</span>{t}</p>;
  const num = (v: string) => (v === '' || v === '-' || Number.isNaN(Number(v)) ? null : Number(v));
  const showOption = !!leg.option && options.some((o) => o.code === leg.option);
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label={initial ? 'Edit selection' : 'Add selection'} onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()} data-testid="selection-sheet">
        <div className="flex items-center gap-2 border-b border-[#eee] px-4 py-3">
          <p className="min-w-0 flex-1 text-base font-extrabold">{initial ? 'Edit selection' : 'Add selection'}</p>
          <button type="button" className={btn.small} onClick={onClose}>Close</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {step(1, 'Match')}
          {leg.eventId ? (
            <div className="flex items-center gap-2 rounded-2xl bg-[#eaf5ef] p-3 ring-1 ring-[#217a4d]">
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-extrabold">{leg.home} vs {leg.away}</p><p className="truncate text-xs text-ink-muted">{leg.league} · {fmtWhen(leg.kickoffAt, zone)}</p></div>
              <button type="button" className={btn.small} onClick={() => set({ eventId: null, home: '', away: '', homeLogo: null, awayLogo: null, league: '', kickoffAt: '' })}>Change</button>
            </div>
          ) : (
            <>
              <div className="mb-2 flex gap-1.5">
                <button type="button" className={chip(mode === 'search')} onClick={() => setMode('search')}>Find fixture</button>
                <button type="button" className={chip(mode === 'type')} onClick={() => setMode('type')} data-testid="type-match">Type the match</button>
              </div>
              {mode === 'search' ? <FixtureFind onPick={(f) => set({ eventId: String(f.id), home: f.home.name, away: f.away.name, homeLogo: f.home.logo || null, awayLogo: f.away.logo || null, league: f.league.name, kickoffAt: new Date(f.date).toISOString() })} /> : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <TeamInput value={leg.home} onChange={(n, logo) => set({ home: n, homeLogo: logo ?? null })} placeholder="Home team" label="Home team" />
                    <span className="shrink-0 text-xs font-extrabold text-ink-muted">vs</span>
                    <TeamInput value={leg.away} onChange={(n, logo) => set({ away: n, awayLogo: logo ?? null })} placeholder="Away team" label="Away team" />
                  </div>
                  <input className="field" placeholder="Competition (optional)" value={leg.league} onChange={(e) => set({ league: e.target.value })} aria-label="Competition" list="pred-leagues" />
                  <div className="grid grid-cols-[1fr_7rem] gap-2">
                    <label className="text-xs font-semibold text-ink-muted">Date played<input type="date" className="field mt-1" value={typed.date} onChange={(e) => setTyped((t) => ({ ...t, date: e.target.value }))} aria-label="Date played" /></label>
                    <label className="text-xs font-semibold text-ink-muted">Kick-off ({zoneLabel(new Date(), zone)})<input type="time" className="field mt-1" value={typed.time} onChange={(e) => setTyped((t) => ({ ...t, time: e.target.value }))} aria-label="Kick-off time" /></label>
                  </div>
                </div>
              )}
            </>
          )}

          {step(2, 'Market')}
          <input className="field mb-2" placeholder="Search markets (e.g. corners, HT/FT, handicap)" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search markets" />
          {!find.trim() && <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar">{BOOK_GROUPS.map((g) => <button key={g} type="button" className={chip(group === g)} onClick={() => setGroup(g)} data-testid={`bg-${g}`}>{g}</button>)}</div>}
          <div className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto rounded-2xl bg-[#f7f4ee] p-1.5 sm:grid-cols-2" role="listbox" aria-label="Markets">
            {markets.map((x) => {
              const on = x.key === leg.marketKey;
              return (
                <button key={x.key} type="button" role="option" aria-selected={on} data-testid={`bm-${x.key}`} onClick={() => chooseMarket(x)} className={`rounded-xl px-3 py-2 text-left text-[0.82rem] ${on ? 'bg-[#1a6340] text-white' : 'bg-white text-[#111] hover:bg-[#f7f4ee]'}`}>
                  <span className="block font-bold leading-tight">{x.label}{x.team ? ` · ${x.team === 'HOME' ? home : away}` : ''}</span>
                  <span className={`block text-[0.68rem] ${on ? 'text-white/75' : 'text-ink-muted'}`}>{x.period}{x.settle ? ' · auto-checked' : ''}</span>
                </button>
              );
            })}
            {!markets.length && <p className="p-2 text-sm text-ink-muted">No market matches. Use “Other market” and type it as written.</p>}
          </div>

          {step(3, bookTitle(m, home, away, leg.vars))}
          {needs.includes('line') && (
            <div className="-mx-1 mb-2 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar">
              {(m.lines ?? []).map((l) => <button key={l} type="button" className={chip(leg.vars.line === l)} onClick={() => setVar({ line: l })} data-testid={`bl-${l}`}>{m.kind === 'hcp3' || m.kind === 'hcp2' ? (l > 0 ? `+${l}` : l) : l}</button>)}
              <input inputMode="decimal" aria-label="Other line" placeholder="Other" defaultValue={leg.vars.line != null && !(m.lines ?? []).includes(leg.vars.line) ? String(leg.vars.line) : ''} onChange={(e) => setVar({ line: num(e.target.value.replace(/[^0-9.-]/g, '')) })} className="h-9 w-20 shrink-0 rounded-full border border-[#e9e4da] px-3 text-sm" />
            </div>
          )}
          {needs.includes('score') && (
            <div className="mb-2 flex items-center gap-2">
              <input inputMode="numeric" className="field w-20 text-center" aria-label={`${home} goals`} placeholder={home.slice(0, 10)} value={leg.vars.homeGoals ?? ''} onChange={(e) => setVar({ homeGoals: num(e.target.value.replace(/\D/g, '').slice(0, 2)) })} />
              <span className="font-extrabold">:</span>
              <input inputMode="numeric" className="field w-20 text-center" aria-label={`${away} goals`} placeholder={away.slice(0, 10)} value={leg.vars.awayGoals ?? ''} onChange={(e) => setVar({ awayGoals: num(e.target.value.replace(/\D/g, '').slice(0, 2)) })} />
            </div>
          )}
          {needs.includes('player') && <input className="field mb-2" placeholder="Player name" aria-label="Player name" value={leg.vars.player ?? ''} onChange={(e) => setVar({ player: e.target.value })} />}
          {needs.includes('interval') && <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1 no-scrollbar">{BOOK_INTERVALS.map((iv) => <button key={iv} type="button" className={chip(leg.vars.interval === iv)} onClick={() => setVar({ interval: iv })}>{iv}′</button>)}</div>}
          {needs.includes('goal') && <label className="mb-2 flex items-center gap-2 text-sm">Goal number<input inputMode="numeric" className="field w-20" aria-label="Goal number" value={leg.vars.goal ?? ''} onChange={(e) => setVar({ goal: num(e.target.value.replace(/\D/g, '').slice(0, 2)) })} /></label>}
          {needs.includes('text') && (
            <div className="mb-2 grid gap-2">
              <input className="field" placeholder="Market, as the bookmaker writes it" aria-label="Market name" value={leg.vars.marketText ?? ''} onChange={(e) => setVar({ marketText: e.target.value })} />
              <input className="field" placeholder="Option, as the bookmaker writes it" aria-label="Option name" value={leg.vars.optionText ?? ''} onChange={(e) => setVar({ optionText: e.target.value })} />
            </div>
          )}
          <div className={`grid gap-1.5 ${options.length === 2 ? 'grid-cols-2' : options.length <= 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-3'}`} data-testid="book-options">
            {options.map((o) => {
              const on = leg.option === o.code;
              return (
                <button key={o.code} type="button" aria-pressed={on} data-testid={`bo-${o.code}`} onClick={() => set({ option: o.code })} className={`flex min-h-[3.1rem] flex-col items-center justify-center rounded-xl px-1.5 text-center ring-1 transition ${on ? 'bg-[#1a6340] text-white ring-[#1a6340]' : 'bg-[#f7f4ee] text-[#111] ring-transparent'}`}>
                  <span className="text-[0.92rem] font-extrabold leading-tight">{o.code}</span>
                  {o.text !== o.code && <span className={`mt-0.5 max-w-full truncate text-[0.64rem] ${on ? 'text-white/80' : 'text-[#5d6474]'}`}>{o.text}</span>}
                </button>
              );
            })}
          </div>

          {showOption && (
            <>
              {step(4, 'Odds')}
              <input inputMode="decimal" autoFocus={!initial} className="field text-lg font-extrabold" placeholder="e.g. 1.85" value={leg.odds} onChange={(e) => set({ odds: e.target.value.replace(/[^0-9.]/g, '') })} aria-label="Odds" data-testid="leg-odds" />
              <p className="mt-1 text-xs text-ink-muted">Type the odds exactly as the bookmaker shows them.</p>
            </>
          )}
        </div>
        <div className="border-t border-[#eee] px-4 py-3">
          <button type="button" className={`${btn.green} w-full`} onClick={done} data-testid="leg-save">{initial ? 'Save selection' : 'Add to slip'}</button>
        </div>
      </div>
    </div>
  );
}

/** Finds a fixture in the sports data by team name or by date. */
function FixtureFind({ onPick }: { onPick: (f: Fx) => void }) {
  const [team, setTeam] = useState('');
  const [date, setDate] = useState('');
  const [items, setItems] = useState<Fx[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = async (params: string) => {
    setBusy(true); setErr(null);
    try { setItems((await api.get<{ items: Fx[] }>(`/cc/predictions/fixtures?${params}`)).items); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Fixtures could not be loaded.'); setItems([]); } finally { setBusy(false); }
  };
  useEffect(() => { if (date) void search(`date=${date}`); }, [date]);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input className="field" placeholder="Team (e.g. Simba)" value={team} onChange={(e) => setTeam(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && team.trim().length >= 3) void search(`q=${encodeURIComponent(team.trim())}`); }} aria-label="Search team" />
        <button type="button" className={btn.secondary} onClick={() => (team.trim().length >= 3 ? search(`q=${encodeURIComponent(team.trim())}`) : tell('Type at least 3 letters of the team.'))}>Find</button>
      </div>
      <input type="date" className="field" aria-label="Fixtures on date" value={date} onChange={(e) => setDate(e.target.value)} />
      {err && <p className="text-sm text-danger">{err}</p>}
      {busy ? <p className="text-sm text-ink-muted">Loading fixtures…</p> : items && (items.length ? (
        <ul className="max-h-60 divide-y divide-[#eee] overflow-y-auto rounded-xl bg-white ring-1 ring-black/5" data-testid="fixture-results">
          {items.map((f) => (
            <li key={f.id}><button type="button" onClick={() => onPick(f)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#f7f4ee]">
              <span className="w-24 shrink-0 text-xs text-ink-muted">{fmtWhen(f.date)}</span>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{f.home.name} vs {f.away.name}</span><span className="block truncate text-[0.7rem] text-ink-muted">{f.league.name}</span></span>
              <span className="text-safari-700">Select ›</span>
            </button></li>
          ))}
        </ul>
      ) : <p className="text-sm text-ink-muted">No fixtures found. Use “Type the match” instead.</p>)}
    </div>
  );
}
