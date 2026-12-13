'use client';

import { useCallback, useEffect, useState } from 'react';
import { Panel, btn } from '@/components/admin/AdminShell';
import { askConfirm, tell } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { StatusChip, when, type PPost, type PSelection } from '@/components/xp/Predictions';
import { SlipTicket, legText } from '@/components/xp/SlipTicket';
import { can } from '@/lib/admin';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * Bet Slip Settlement: slips whose expiry has passed (or whose legs are all
 * in) wait here. The team marks each selection Won / Lost / Void / Postponed /
 * Under review with a note and where it was checked, then an authorised admin
 * confirms the slip's result. Nothing is decided by the expiry itself; every
 * step is kept in the slip's history.
 */

interface HistoryRow { id: string; selectionId: string | null; kind: string; state: string | null; fromStatus: string | null; toStatus: string | null; actorName: string | null; evidence: string | null; source: string | null; createdAt: string }
type SPost = PPost & { history: HistoryRow[]; suggested: { REMOVE_LEG: string | null; SLIP_VOID: string | null } };
interface Data { awaiting: SPost[]; verified: SPost[]; active: number }

const FINAL = ['WON', 'LOST', 'VOID'];
const LEG_STATES = [['WON', 'Won', 'bg-[#217a4d]'], ['LOST', 'Lost', 'bg-[#b42318]'], ['VOID', 'Void', 'bg-[#5d6474]'], ['POSTPONED', 'Postponed', 'bg-[#d4b07a]'], ['UNDER_REVIEW', 'Under review', 'bg-[#d4b07a]']] as const;
const RULES = [['REMOVE_LEG', 'Void selection counts as odds 1.00 (bookmaker rule)'], ['SLIP_VOID', 'Any void selection makes the slip void'], ['MANUAL', 'Decide manually']] as const;
const KIND_LABEL: Record<string, string> = { EXPIRED: 'Expired', SETTLE: 'Result set', APPROVE: 'Change approved', DISPUTE: 'Under review', CHANGE_REQUEST: 'Change requested', REJECT: 'Change rejected', VERIFY: 'Slip verified', REOPEN: 'Reopened', PROPOSE: 'Data proposal' };
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The same rule the server uses (shown before confirming). */
function slipResult(legs: string[], rule: string): string | null {
  if (!legs.length || legs.some((s) => !FINAL.includes(s))) return null;
  if (legs.includes('LOST')) return 'LOST';
  if (legs.every((s) => s === 'VOID')) return 'VOID';
  if (legs.includes('VOID')) return rule === 'REMOVE_LEG' ? 'WON' : rule === 'SLIP_VOID' ? 'VOID' : null;
  return 'WON';
}

export function SlipSettlement() {
  const { user } = useSession();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const d = await api.get<Data>('/cc/predictions/settlement'); setData(d); setError(null); } catch (e) { setError(errorText(e, 'Bet Slip Settlement could not be loaded.')); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const runExpiry = async () => {
    try { const r = await api.post<{ expired: number; reminded: number }>('/cc/predictions/run-expiry', {}); void tell(`Expiry check done: ${r.expired} slip${r.expired === 1 ? '' : 's'} moved to verification, ${r.reminded} reminder${r.reminded === 1 ? '' : 's'} sent.`); void load(); } catch (e) { void tell(errorText(e, 'The expiry check failed.')); }
  };
  if (error) return <Panel><p className="text-sm text-danger">{error}</p><button type="button" className={`${btn.small} mt-2`} onClick={load}>Try again</button></Panel>;
  if (!data) return <Panel><p className="text-sm">Loading…</p></Panel>;
  const canConfirm = can(user, 'predictions.publish');
  return (
    <div className="space-y-4" data-testid="settlement">
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-[#fbf6ec] p-3 ring-1 ring-[#d4b07a]"><span className="block text-2xl font-extrabold text-[#6b4f24]">{data.awaiting.length}</span><span className="text-xs font-semibold text-[#6b4f24]">Awaiting verification</span></div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-black/5"><span className="block text-2xl font-extrabold">{data.active}</span><span className="text-xs font-semibold text-ink-muted">Active slips</span></div>
        <div className="rounded-2xl bg-white p-3 ring-1 ring-black/5"><span className="block text-2xl font-extrabold">{data.verified.length}</span><span className="text-xs font-semibold text-ink-muted">Verified lately</span></div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <span className="flex-1">The expiry check runs every minute on the server. A slip reaching its expiry only moves here — its result is decided by the checks below.</span>
        <button type="button" className={btn.small} onClick={runExpiry}>Run expiry check now</button>
      </div>

      <Panel title="Awaiting verification">
        {data.awaiting.length ? (
          <ul className="space-y-3">
            {data.awaiting.map((p) => <SettleSlip key={p.id} post={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} onChanged={load} canConfirm={canConfirm} />)}
          </ul>
        ) : <p className="text-sm text-ink-muted">No slips are waiting. Slips land here when their expiry passes.</p>}
      </Panel>

      <Panel title="Verified lately">
        {data.verified.length ? (
          <ul className="divide-y divide-[#eee]">
            {data.verified.map((p) => <VerifiedRow key={p.id} post={p} onChanged={load} canConfirm={canConfirm} />)}
          </ul>
        ) : <p className="text-sm text-ink-muted">Nothing verified yet.</p>}
      </Panel>
    </div>
  );
}

function SettleSlip({ post, open, onToggle, onChanged, canConfirm }: { post: SPost; open: boolean; onToggle: () => void; onChanged: () => void; canConfirm: boolean }) {
  const legs = post.selections.map((s) => s.status);
  const reviewed = legs.filter((s) => FINAL.includes(s)).length;
  const [rule, setRule] = useState<string>(post.voidRule ?? 'REMOVE_LEG');
  const [manual, setManual] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const computed = legs.length ? slipResult(legs, rule) : null;
  const allDone = legs.length ? reviewed === legs.length : true;
  const final = manual || computed;
  const confirm = async () => {
    if (!final) return void tell(legs.length ? 'Choose the result (the void rule is “decide manually”).' : 'Choose the result for this slip.');
    if (computed && final !== computed && !note.trim()) return void tell(`The selections give ${computed}. Write a note to confirm a different result.`);
    if (!(await askConfirm(`Confirm this slip as ${final}? Members will see it in History.`))) return;
    setBusy(true);
    try {
      await api.post(`/cc/predictions/slips/${post.id}/confirm`, { voidRule: rule, status: manual || undefined, note: note.trim() || null });
      void tell(`Verified: ${final}.`);
      onChanged();
    } catch (e) { void tell(errorText(e, 'Could not confirm the slip.')); } finally { setBusy(false); }
  };
  return (
    <li className="rounded-2xl bg-[#fbf9f5] ring-1 ring-black/5" data-testid="settle-slip">
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-3 p-3 text-left" aria-expanded={open}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold">{post.title}</span>
          <span className="block text-xs text-ink-muted">{post.validUntil ? `Expired ${when(post.validUntil)}` : 'All results in'} · {reviewed}/{legs.length || 1} reviewed{post.totalOdds ? ` · odds ${post.totalOdds.toFixed(2)}` : ''}</span>
        </span>
        <span className="shrink-0 rounded-full bg-[#f6ecd6] px-2.5 py-1 text-[0.68rem] font-bold text-[#6b4f24]">Awaiting</span>
        <span aria-hidden className="text-ink-muted">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-black/5 p-3">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="space-y-2">
              {post.selections.map((s, i) => <LegReview key={s.id} sel={s} n={i + 1} onChanged={onChanged} />)}
              {!post.selections.length && post.imageUrl && <img src={post.imageUrl} alt={`Bet slip: ${post.title}`} className="max-h-80 rounded-xl object-contain ring-1 ring-black/5" />}
            </div>
            <div className="space-y-2">
              {post.selections.length > 0 && <SlipTicket post={{ ...post, outcome: 'PENDING' }} />}
              <div className="rounded-xl bg-white p-2.5 text-xs ring-1 ring-black/5">
                <p><b>Codes:</b> SportyBet {post.codes.sportybet ?? '—'} · BetPawa {post.codes.betpawa ?? '—'}</p>
                <p><b>Published:</b> {when(post.publishedAt)}{post.createdByName ? ` by ${post.createdByName}` : ''}</p>
                {post.validUntil && <p><b>Expiry:</b> {new Date(post.validUntil).toLocaleString('en-GB', { timeZone: post.expiryTimeZone ?? undefined })} {post.expiryTimeZone ?? ''}</p>}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-3 ring-1 ring-black/5">
            <p className="text-sm font-extrabold">Confirm the slip result</p>
            {legs.includes('VOID') && (
              <label className="mt-2 block text-xs font-semibold text-ink-muted">Void selections<Select className="field mt-1" aria-label="Void rule" value={rule} onChange={(e) => setRule(e.target.value)}>{RULES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</Select></label>
            )}
            <p className="mt-2 text-sm">{!allDone ? <span className="text-[#6b4f24]">Mark every selection first ({legs.length - reviewed} left). Postponed and under-review selections keep the slip waiting.</span> : computed ? <>From the selections: <StatusChip status={computed} small /></> : legs.length ? 'Choose the result below.' : 'This slip has no selections listed: choose its result from the slip image.'}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {FINAL.map((o) => <button key={o} type="button" aria-pressed={manual === o} onClick={() => setManual(manual === o ? '' : o)} className={`${btn.small} ${manual === o ? '!border-[#0b0e16] !bg-[#0b0e16] !text-white' : ''}`}>{computed && o !== computed ? `Override: ${o}` : o}</button>)}
            </div>
            <textarea className="field mt-2 min-h-14" placeholder={computed && manual && manual !== computed ? 'Why the result differs from the selections (required)' : 'Note (optional): what was checked'} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Verification note" />
            {canConfirm ? <button type="button" className={`${btn.green} mt-2 w-full`} disabled={busy || !allDone || !final} onClick={confirm} data-testid="confirm-slip">{busy ? 'Confirming…' : final ? `Confirm result: ${final}` : 'Confirm result'}</button>
              : <p className="mt-2 text-xs text-ink-muted">Confirming a result needs the publish permission. Your checks are saved for an authorised admin.</p>}
          </div>

          <details className="rounded-xl bg-white p-2.5 text-xs ring-1 ring-black/5">
            <summary className="cursor-pointer font-semibold">History ({post.history.length})</summary>
            <HistoryList rows={post.history} post={post} />
          </details>
        </div>
      )}
    </li>
  );
}

function LegReview({ sel, n, onChanged }: { sel: PSelection; n: number; onChanged: () => void }) {
  const [status, setStatus] = useState<string>(FINAL.includes(sel.status) || sel.status === 'POSTPONED' || sel.status === 'UNDER_REVIEW' ? sel.status : sel.proposedStatus ?? '');
  const [evidence, setEvidence] = useState(sel.evidence ?? sel.proposedValue ?? '');
  const [source, setSource] = useState(sel.proposedSource ?? '');
  const [busy, setBusy] = useState(false);
  const l = legText(sel);
  const m = sel.match;
  const score = m && m.score.home != null && m.score.away != null ? `${m.score.home}-${m.score.away}` : null;
  const save = async () => {
    if (!status) return void tell('Choose Won, Lost, Void, Postponed or Under review.');
    if (status === sel.status) return void tell('It already has that result.');
    if (status !== 'UNDER_REVIEW' && !evidence.trim()) return void tell('Write the evidence: the final score or statistic, or where you checked it.');
    setBusy(true);
    try {
      const r = await api.post<{ waitingForReview: boolean }>(`/cc/predictions/selections/${sel.id}/settle`, { status, evidence: evidence.trim() || null, source: source.trim() || null, acceptProposal: !!sel.proposedStatus && sel.proposedStatus === status && evidence === sel.proposedValue });
      if (r.waitingForReview) void tell('This result was already set, so your change waits for the owner or a second admin.');
      onChanged();
    } catch (e) { void tell(errorText(e, 'Could not save the result.')); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-xl bg-white p-2.5 ring-1 ring-black/5" data-testid="leg-review">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#111521] text-[0.65rem] font-extrabold text-white">{n}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{m ? `${m.home.name} vs ${m.away.name}` : sel.matchText}</p>
          <p className="text-xs text-ink-muted">{l.market}: <b className="text-ink">{l.option}</b>{sel.odds != null ? ` · ${sel.odds.toFixed(2)}` : ''}</p>
          {m && <p className="text-[0.7rem] text-ink-muted">{m.league.name ? `${m.league.name} · ` : ''}{when(m.kickoffAt)}{score ? ` · FT ${score} (${m.source === 'MANUAL' ? 'typed match' : 'sports data'})` : m.source === 'MANUAL' ? ' · typed match, no data feed' : ' · no score in the data yet'}</p>}
          {sel.proposedStatus && <p className="mt-0.5 text-[0.7rem] text-[#8a6630]">Data suggests <b>{sel.proposedStatus}</b>: {sel.proposedValue}{sel.proposedSource ? ` (${sel.proposedSource})` : ''}</p>}
        </div>
        <StatusChip status={sel.status} small />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {LEG_STATES.map(([k, t, tone]) => <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)} data-testid={`leg-${k}`} className={`h-8 rounded-full px-3 text-xs font-bold ${status === k ? `${tone} text-white` : 'bg-[#f4efe6] text-[#333]'}`}>{t}</button>)}
      </div>
      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
        <input className="field" placeholder="Evidence / note (e.g. FT 2-1)" value={evidence} onChange={(e) => setEvidence(e.target.value)} aria-label={`Evidence for selection ${n}`} />
        <input className="field" placeholder="Source (e.g. league website)" value={source} onChange={(e) => setSource(e.target.value)} aria-label={`Source for selection ${n}`} />
      </div>
      <button type="button" className={`${btn.small} mt-2`} disabled={busy || !status || status === sel.status} onClick={save} data-testid="leg-save-result">{busy ? 'Saving…' : 'Save result'}</button>
      {sel.settledByName && <span className="ml-2 text-[0.7rem] text-ink-muted">Last set by {sel.settledByName}</span>}
    </div>
  );
}

function HistoryList({ rows, post }: { rows: HistoryRow[]; post: PPost }) {
  const legNo = (id: string | null) => (id ? post.selections.findIndex((s) => s.id === id) + 1 : 0);
  if (!rows.length) return <p className="mt-1 text-ink-muted">No history yet.</p>;
  return (
    <ul className="mt-1.5 space-y-1">
      {rows.map((h) => (
        <li key={h.id} className="flex gap-2">
          <span className="w-28 shrink-0 text-ink-muted">{when(h.createdAt)}</span>
          <span className="min-w-0 flex-1"><b>{KIND_LABEL[h.kind] ?? h.kind}</b>{legNo(h.selectionId) ? ` · selection ${legNo(h.selectionId)}` : ''}{h.fromStatus || h.toStatus ? ` · ${h.fromStatus ?? '—'} → ${h.toStatus ?? '—'}` : ''}{h.state ? ` (${h.state.toLowerCase()})` : ''}{h.actorName ? ` · ${h.actorName}` : ''}{h.evidence ? ` — ${h.evidence}` : ''}{h.source ? ` [${h.source}]` : ''}</span>
        </li>
      ))}
    </ul>
  );
}

function VerifiedRow({ post, onChanged, canConfirm }: { post: SPost; onChanged: () => void; canConfirm: boolean }) {
  const [fix, setFix] = useState(false);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const correct = async () => {
    if (!to || to === post.outcome) return void tell('Choose a different result.');
    if (!note.trim()) return void tell('Say why the verified result should change.');
    try {
      const r = await api.post<{ waitingForReview?: boolean }>(`/cc/predictions/slips/${post.id}/confirm`, { voidRule: post.voidRule ?? 'REMOVE_LEG', status: to, note: note.trim() });
      void tell(r.waitingForReview ? 'The correction waits for the owner or a second admin (Results verification → change requests).' : 'Corrected.');
      setFix(false); onChanged();
    } catch (e) { void tell(errorText(e, 'Could not correct the result.')); }
  };
  return (
    <li className="py-2.5" data-testid="verified-row">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{post.title}</span>
          <span className="block text-xs text-ink-muted">Verified {when(post.verifiedAt)}{post.verifiedByName ? ` by ${post.verifiedByName}` : ''}{post.voidRule ? ` · void rule ${post.voidRule.replace('_', ' ').toLowerCase()}` : ''}{post.settlementNote ? ` · “${post.settlementNote}”` : ''}</span>
        </span>
        <StatusChip status={post.outcome} small />
        {canConfirm && <button type="button" className={btn.small} onClick={() => setFix(!fix)}>Correct</button>}
      </div>
      {fix && (
        <div className="mt-2 rounded-xl bg-[#fbf9f5] p-2.5 ring-1 ring-black/5">
          <div className="flex flex-wrap gap-1.5">{FINAL.filter((o) => o !== post.outcome).map((o) => <button key={o} type="button" aria-pressed={to === o} onClick={() => setTo(o)} className={`${btn.small} ${to === o ? '!border-[#0b0e16] !bg-[#0b0e16] !text-white' : ''}`}>{o}</button>)}</div>
          <textarea className="field mt-2 min-h-14" placeholder="Why it changes (required). Kept in the history." value={note} onChange={(e) => setNote(e.target.value)} aria-label="Correction reason" />
          <button type="button" className={`${btn.green} mt-2`} onClick={correct}>Submit correction</button>
          <p className="mt-1 text-[0.7rem] text-ink-muted">Only the owner changes a verified result directly; other admins’ corrections wait for a second review.</p>
        </div>
      )}
    </li>
  );
}
