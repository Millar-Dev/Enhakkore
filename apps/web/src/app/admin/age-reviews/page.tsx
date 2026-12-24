'use client';

import { useEffect, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { ago, fail, useCached, useToast } from '@/components/admin/kit';
import { INK } from '@/components/ui/canvas';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { api } from '@/lib/api';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED';
type Group = 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';
interface Item {
  id: string; status: Status; reason: string; note: string | null; createdAt: string; reviewedAt: string | null; reviewer: string | null;
  currentDob: string; requestedDob: string; currentAge: number | null; requestedAge: number | null;
  categoryBefore: Group; categoryAfter: Group; changesCategory: boolean; stale: boolean; own: boolean; requests: number;
  member: { id: string; name: string; username: string | null; email: string; status: string; memberSince: string };
}
interface Queue { pending: number; canDecide: boolean; items: Item[] }
interface Space {
  type: string; id: string; kind: string; name: string; category: Group; paused: boolean; reviewedAt: string | null; hostGoneAt: string | null;
  counts: { under16: number; sixteenPlus: number; unknown: number }; hiddenMessages: number; hiddenShown: boolean;
}
interface Spaces { items: Space[]; waiting: number; canDecide: boolean }

const GROUP: Record<Group, string> = { UNDER16: 'Under 16', SIXTEEN_PLUS: '16 and over', UNKNOWN: 'Unknown' };
const TABS: { key: Status; label: string }[] = [{ key: 'PENDING', label: 'Waiting' }, { key: 'APPROVED', label: 'Approved' }, { key: 'REJECTED', label: 'Rejected' }];
const pretty = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Date-of-birth corrections. Members cannot change a saved date of birth; they
 * ask, and the team decides here. A change of age group switches Nearby off,
 * cancels cross-group requests and pauses discovery for 14 days. Nobody can
 * decide their own request. Every decision is audited (without the dates).
 */
export default function AgeReviewsPage() {
  const [tab, setTab] = useState<Status | 'SPACES' | 'MIXED'>('PENDING');
  // The team alert about a space without a host links here with ?tab=spaces.
  useEffect(() => { const want = new URLSearchParams(window.location.search).get('tab'); if (want === 'spaces') setTab('SPACES'); if (want === 'mixed') setTab('MIXED'); }, []);
  const queue = useCached<Queue>(`/cc/age-reviews?status=${tab === 'SPACES' || tab === 'MIXED' ? 'PENDING' : tab}`);
  const toast = useToast('age-toast');
  const [gone, setGone] = useState<Set<string>>(new Set());

  const decide = async (it: Item, approve: boolean) => {
    let note: string | null = null;
    if (approve) {
      const warn = it.changesCategory
        ? `Approve and move ${it.member.name} from “${GROUP[it.categoryBefore]}” to “${GROUP[it.categoryAfter]}”? Nearby is switched off, requests across the groups are cancelled and finding people pauses for 14 days.`
        : `Approve the new date of birth for ${it.member.name}? Their age group stays the same.`;
      if (!(await askConfirm(warn))) return;
    } else {
      note = await askText('Why is it not approved? The member sees this note.');
      if (!note?.trim()) return;
    }
    setGone((s) => new Set(s).add(it.id));
    try {
      await api.post(`/cc/age-reviews/${it.id}/${approve ? 'approve' : 'reject'}`, approve ? {} : { note });
      toast.show(approve ? 'Approved. The new date of birth is in place.' : 'Rejected. The member was told.');
    } catch (e) {
      toast.show(fail(e), 'bad');
    } finally {
      void queue.reload().then(() => setGone((s) => { const n = new Set(s); n.delete(it.id); return n; }));
    }
  };

  const items = (queue.data?.items ?? []).filter((x) => !gone.has(x.id));

  return (
    <AdminShell title="Date-of-birth corrections" permission="ages.view">
      <style>{'@keyframes vaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
      <div className="mx-auto grid max-w-3xl gap-4" data-testid="age-reviews">
        <section className="rounded-[22px] bg-[#111521] p-5 text-white md:p-6">
          <p className="text-[0.75rem] font-bold uppercase tracking-[0.14em] text-[#d4b07a]">Age safety</p>
          <h1 className="mt-1 text-[1.5rem] font-bold leading-tight">{queue.data ? (queue.data.pending ? `${queue.data.pending} correction${queue.data.pending === 1 ? '' : 's'} waiting` : 'Nothing waiting ✨') : 'Loading…'}</h1>
          <p className="mt-1 text-[0.85rem] text-white/70">Members cannot change a saved date of birth themselves. Check each request; be most careful with anyone moving into the under-16 group.</p>
        </section>

        <nav className="flex flex-wrap gap-2" aria-label="Filter">
          {TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`h-10 rounded-full px-4 text-[0.85rem] font-semibold transition ${tab === t.key ? 'bg-[#111521] text-white' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da]'}`}>{t.label}</button>
          ))}
          <button type="button" onClick={() => setTab('SPACES')} className={`h-10 rounded-full px-4 text-[0.85rem] font-semibold transition ${tab === 'SPACES' ? 'bg-[#111521] text-white' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da]'}`} data-testid="tab-spaces">Spaces without a host</button>
          <button type="button" onClick={() => setTab('MIXED')} className={`h-10 rounded-full px-4 text-[0.85rem] font-semibold transition ${tab === 'MIXED' ? 'bg-[#111521] text-white' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da]'}`} data-testid="tab-mixed">Mixed-age spaces</button>
        </nav>

        {tab === 'SPACES' && <SpacesWithoutHost onToast={toast.show} />}
        {tab === 'MIXED' && <MixedAgeSpaces onToast={toast.show} />}

        {tab !== 'SPACES' && tab !== 'MIXED' && queue.error && !queue.data && <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{queue.error}</p>}
        {tab !== 'SPACES' && tab !== 'MIXED' && !queue.data && !queue.error && <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-[#f4efe6]" />)}</div>}
        {tab !== 'SPACES' && tab !== 'MIXED' && queue.data && !items.length && <p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">Nothing here right now.</p>}

        {tab !== 'SPACES' && tab !== 'MIXED' && items.map((it, i) => (
          <article key={it.id} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" style={{ animation: `vaRise .3s ease-out ${Math.min(i, 8) * 30}ms both` }} data-testid="age-review">
            <p className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]">
              <span>🎂 {ago(it.createdAt)}</span>
              {it.changesCategory && <span className={`rounded-full px-2 py-0.5 ${it.categoryAfter === 'UNDER16' ? 'bg-[#fdf0ee] text-[#b42318]' : 'bg-[#fbf6ec] text-[#8a6630]'}`}>Changes age group</span>}
              {it.requests > 1 && <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 text-[#232838]">{it.requests} requests so far</span>}
              {it.own && <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 text-[#232838]">Your own request</span>}
            </p>
            <h3 className={`mt-1 text-[1rem] font-bold ${INK}`}>{it.member.name}{it.member.username ? <span className="font-normal text-[#5d6474]"> @{it.member.username}</span> : null}</h3>
            <p className="text-[0.78rem] text-[#5d6474]">{it.member.email} · member since {new Date(it.member.memberSince).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}</p>
            <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-2xl bg-[#f7f4ee] p-3 text-center">
              <span><span className="block text-[0.7rem] uppercase tracking-wide text-[#5d6474]">Saved</span><span className={`block font-semibold ${INK}`}>{pretty(it.currentDob)}</span><span className="block text-[0.75rem] text-[#5d6474]">{it.currentAge ?? '?'} · {GROUP[it.categoryBefore]}</span></span>
              <span aria-hidden className="text-lg text-[#8a6630]">→</span>
              <span><span className="block text-[0.7rem] uppercase tracking-wide text-[#5d6474]">Requested</span><span className={`block font-semibold ${INK}`}>{pretty(it.requestedDob)}</span><span className="block text-[0.75rem] text-[#5d6474]">{it.requestedAge ?? '?'} · {GROUP[it.categoryAfter]}</span></span>
            </div>
            <p className="mt-3 rounded-xl bg-white text-[0.88rem] text-[#232838]">“{it.reason}”</p>
            {it.stale && it.status === 'PENDING' && <p className="mt-2 text-[0.78rem] text-[#b42318]">The saved date changed after this was sent. Reject it and ask the member to send a new one.</p>}
            {it.status !== 'PENDING' && <p className="mt-2 text-[0.78rem] text-[#5d6474]">{it.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {it.reviewer ?? 'a team member'}{it.reviewedAt ? ` ${ago(it.reviewedAt)}` : ''}{it.note ? ` — ${it.note}` : ''}</p>}
            {it.status === 'PENDING' && queue.data?.canDecide && !it.own && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={it.stale} onClick={() => decide(it, true)} className="h-10 rounded-full bg-[#111521] px-5 text-[0.85rem] font-semibold text-white transition active:scale-[0.98] disabled:opacity-40" data-testid="age-approve">Approve</button>
                <button type="button" onClick={() => decide(it, false)} className="h-10 rounded-full px-5 text-[0.85rem] font-semibold text-[#b42318] ring-1 ring-[#f3d4cf]" data-testid="age-reject">Reject</button>
              </div>
            )}
          </article>
        ))}
      </div>
      {toast.node}
    </AdminShell>
  );
}

/**
 * Member-run spaces whose host deleted their account. An under-16 one takes no new members until it is
 * reviewed here; reviewing keeps it as an under-16 space and lets joining resume. Messages that people
 * of the other age group posted while it had no host stay hidden from the children unless shown here.
 * To make a space official or close it, use the community or gaming tools. Counts only, no names.
 */
function SpacesWithoutHost({ onToast }: { onToast: (text: string, tone?: 'bad') => void }) {
  const spaces = useCached<Spaces>('/cc/age-reviews/spaces');
  const [busy, setBusy] = useState<string | null>(null);
  const review = async (it: Space, show: boolean) => {
    const text = it.reviewedAt
      ? (show ? `Show the ${it.hiddenMessages} hidden message${it.hiddenMessages === 1 ? '' : 's'} in “${it.name}” to its members again?` : `Hide those messages in “${it.name}” from the children again?`)
      : `Keep “${it.name}” as an under-16 ${it.kind}? New under-16 members can join again.${it.hiddenMessages ? (show ? ' The hidden messages are shown again.' : ' The hidden messages stay hidden.') : ''}`;
    if (!(await askConfirm(text))) return;
    setBusy(it.id);
    try {
      await api.post(`/cc/age-reviews/spaces/${it.type}/${it.id}/review`, { showHiddenMessages: show });
      onToast(it.reviewedAt ? 'Saved.' : 'Reviewed. Joining resumes for under-16 members.');
    } catch (e) {
      onToast(fail(e), 'bad');
    } finally {
      setBusy(null);
      void spaces.reload();
    }
  };
  if (spaces.error && !spaces.data) return <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{spaces.error}</p>;
  if (!spaces.data) return <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-[#f4efe6]" />)}</div>;
  if (!spaces.data.items.length) return <p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">No space has lost its host.</p>;
  return (
    <div className="grid gap-3" data-testid="spaces-without-host">
      <p className="text-[0.85rem] text-[#5d6474]">{spaces.data.waiting ? `${spaces.data.waiting} waiting for review. ` : ''}The host of each of these deleted their account. An under-16 space takes no new members until it is reviewed. To make one official or close it, use the community or gaming tools.</p>
      {spaces.data.items.map((it) => (
        <article key={`${it.type}:${it.id}`} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" data-testid="space-row">
          <p className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]">
            <span>{it.kind}</span>
            <span className={`rounded-full px-2 py-0.5 ${it.category === 'UNDER16' ? 'bg-[#fdf0ee] text-[#b42318]' : 'bg-[#f4efe6] text-[#232838]'}`}>{GROUP[it.category]}</span>
            {it.paused && <span className="rounded-full bg-[#fbf6ec] px-2 py-0.5 text-[#8a6630]">Joining paused</span>}
            {it.reviewedAt && <span className="rounded-full bg-[#eef6ef] px-2 py-0.5 text-[#256b3a]">Reviewed {ago(it.reviewedAt)}</span>}
          </p>
          <h3 className={`mt-1 text-[1rem] font-bold ${INK}`}>{it.name}</h3>
          <p className="mt-1 text-[0.82rem] text-[#232838]">Members now: {it.counts.under16} under 16 · {it.counts.sixteenPlus} aged 16 or over · {it.counts.unknown} unknown</p>
          {it.hiddenMessages > 0 && <p className="text-[0.82rem] text-[#232838]">{it.hiddenMessages} message{it.hiddenMessages === 1 ? '' : 's'} from people aged 16 or over, posted while it had no host: {it.hiddenShown ? 'shown' : 'hidden from the children'}.</p>}
          {spaces.data!.canDecide && it.category === 'UNDER16' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!it.reviewedAt && <button type="button" disabled={busy === it.id} onClick={() => review(it, false)} className="h-10 rounded-full bg-[#111521] px-5 text-[0.85rem] font-semibold text-white disabled:opacity-40" data-testid="space-keep">Keep for under 16</button>}
              {it.hiddenMessages > 0 && (it.reviewedAt || it.paused) && <button type="button" disabled={busy === it.id} onClick={() => review(it, !it.hiddenShown)} className="h-10 rounded-full px-5 text-[0.85rem] font-semibold text-[#232838] ring-1 ring-[#e9e4da] disabled:opacity-40">{it.hiddenShown ? 'Hide those messages' : it.reviewedAt ? 'Show those messages' : 'Keep and show those messages'}</button>}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

interface MixedSpace {
  type: 'COMMUNITY' | 'ACTIVITY';
  id: string;
  kind: string;
  name: string;
  status: string;
  ownerTypeLabel: string;
  hostCategory: 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';
  counts: { under16: number; sixteenPlus: number; unknown: number; team: number };
  cutOff: number;
  reason: string;
  canMarkOfficial: boolean;
  canClose: boolean;
  closeLabel: string | null;
}

interface UnsentNotice { id: string; kind: string; name: string; closedAt: string; notSent: number }

/**
 * Repair 4 Part B, B15: member-run spaces whose host is not the team (a partner account, a former staff member, an
 * organiser no longer verified, or a member) that still hold members of the other age group, who joined while it
 * mixed ages and can no longer take part. Counts only, never a name. Nothing changes until a team member decides:
 * mark it official (it mixes ages as approved) or close it to the other age group (members leave, messages stay).
 */
function MixedAgeSpaces({ onToast }: { onToast: (text: string, tone?: 'bad') => void }) {
  const list = useCached<{ items: MixedSpace[]; unsentNotices?: UnsentNotice[]; canDecide: boolean; canMarkOfficial: boolean }>('/cc/age-reviews/mixed-spaces');
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (it: MixedSpace, what: 'official' | 'close') => {
    const question = what === 'official'
      ? `Mark the ${it.kind} “${it.name}” official? It then mixes ages as an Enhakkore space, and the ${it.cutOff} member${it.cutOff === 1 ? '' : 's'} who could not take part can do so again. Nobody is removed.`
      : `${it.closeLabel} in “${it.name}”? ${it.cutOff} member${it.cutOff === 1 ? '' : 's'} leave${it.cutOff === 1 ? 's' : ''} the ${it.kind} and ${it.cutOff === 1 ? 'is' : 'are'} told they can no longer take part because its access arrangements changed (no age is mentioned). Its messages and history stay.`;
    const reason = await askText(`${question}\n\nWrite a short reason for the record.`);
    if (reason === null) return;
    if (reason.trim().length < 5) return onToast('Write a short reason for the record.', 'bad');
    setBusy(it.id);
    try {
      const done = await api.post<{ notified?: number; notSent?: number }>(`/cc/age-reviews/mixed-spaces/COMMUNITY/${it.id}/${what}`, { reason: reason.trim() });
      if (what === 'official') onToast('Marked official.');
      else if (done.notSent) onToast(`Closed. Messages and history kept. ${done.notSent} notice${done.notSent === 1 ? '' : 's'} could not be sent: send again below.`, 'bad');
      else onToast(`Closed. Messages and history kept. ${done.notified ?? 0} member${done.notified === 1 ? '' : 's'} told.`);
    } catch (e) {
      onToast(fail(e), 'bad');
    } finally {
      setBusy(null);
      void list.reload();
    }
  };
  if (list.error && !list.data) return <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{list.error}</p>;
  if (!list.data) return <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="h-36 animate-pulse rounded-2xl bg-[#f4efe6]" />)}</div>;
  const resend = async (u: UnsentNotice) => {
    setBusy(u.id);
    try {
      const done = await api.post<{ notified: number; notSent: number }>(`/cc/age-reviews/mixed-spaces/COMMUNITY/${u.id}/notices`, {});
      if (done.notSent) onToast(`${done.notSent} notice${done.notSent === 1 ? '' : 's'} still could not be sent. Try again later.`, 'bad');
      else onToast('Notices sent.');
    } catch (e) {
      onToast(fail(e), 'bad');
    } finally {
      setBusy(null);
      void list.reload();
    }
  };
  const unsent = list.data.unsentNotices ?? [];
  const pending = unsent.length > 0 && (
    <div className="grid gap-2 rounded-2xl bg-[#fdf0ee] p-4 ring-1 ring-[#f3d4cf]" data-testid="unsent-notices">
      <p className="text-[0.85rem] font-semibold text-[#b42318]">Notices not sent yet</p>
      <p className="text-[0.82rem] text-[#5d6474]">These spaces were closed, but some members who had to leave have not been told yet. Nobody is named here.</p>
      {unsent.map((u) => (
        <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2.5">
          <p className="min-w-0 text-[0.85rem] text-[#141821]"><span className="font-semibold">{u.name}</span> · {u.notSent} notice{u.notSent === 1 ? '' : 's'} not sent</p>
          {list.data?.canDecide && <button type="button" disabled={busy === u.id} onClick={() => resend(u)} className="h-10 rounded-full bg-[#141821] px-5 text-[0.85rem] font-semibold text-white disabled:opacity-40" data-testid="resend-notices">Send again</button>}
        </div>
      ))}
    </div>
  );
  if (!list.data.items.length) return <div className="grid gap-3">{pending}<p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">No member-run space holds both age groups.</p></div>;
  const cutOff = list.data.items.reduce((sum, it) => sum + it.cutOff, 0);
  return (
    <div className="grid gap-3" data-testid="mixed-spaces">
      {pending}
      <p className="text-[0.85rem] text-[#5d6474]">{list.data.items.length} space{list.data.items.length === 1 ? '' : 's'} to review · {cutOff} member{cutOff === 1 ? '' : 's'} who can no longer take part. Counts only: no member is named here. Nothing changes until you decide.</p>
      {list.data.items.map((it, i) => (
        <article key={`${it.type}:${it.id}`} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" style={{ animation: `vaRise .3s ease-out ${Math.min(i, 8) * 30}ms both` }} data-testid="mixed-row">
          <p className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]">
            <span>{it.kind}</span>
            <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 text-[#232838]">{it.ownerTypeLabel}</span>
            <span className={`rounded-full px-2 py-0.5 ${it.hostCategory === 'UNDER16' ? 'bg-[#fdf0ee] text-[#b42318]' : 'bg-[#f4efe6] text-[#232838]'}`}>Host: {GROUP[it.hostCategory]}</span>
            {it.status !== 'PUBLISHED' && <span className="rounded-full bg-[#fbf6ec] px-2 py-0.5 text-[#8a6630]">{it.status.toLowerCase()}</span>}
          </p>
          <h3 className={`mt-1 text-[1rem] font-bold ${INK}`}>{it.name}</h3>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: 'Cannot take part', value: it.cutOff, warn: true },
              { label: 'Under 16', value: it.counts.under16 },
              { label: '16 or over', value: it.counts.sixteenPlus },
              { label: 'Age unknown', value: it.counts.unknown },
            ].map((c) => (
              <span key={c.label} className={`rounded-2xl px-3 py-2 ${c.warn ? 'bg-[#fdf0ee]' : 'bg-[#f7f4ee]'}`}>
                <span className={`block text-[1.15rem] font-bold leading-tight ${c.warn ? 'text-[#b42318]' : INK}`}>{c.value}</span>
                <span className="block text-[0.72rem] text-[#5d6474]">{c.label}</span>
              </span>
            ))}
          </div>
          <p className="mt-2 text-[0.84rem] leading-relaxed text-[#232838]">{it.reason}</p>
          {it.counts.team > 0 && <p className="text-[0.78rem] text-[#5d6474]">{it.counts.team} Enhakkore team member{it.counts.team === 1 ? '' : 's'} also in it (not counted above).</p>}
          {list.data!.canDecide && (it.canClose || it.canMarkOfficial) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {it.canMarkOfficial && list.data!.canMarkOfficial && <button type="button" disabled={busy === it.id} onClick={() => decide(it, 'official')} className="h-10 rounded-full bg-[#111521] px-5 text-[0.85rem] font-semibold text-white transition active:scale-[0.98] disabled:opacity-40" data-testid="mixed-official">Mark official</button>}
              {it.canClose && <button type="button" disabled={busy === it.id} onClick={() => decide(it, 'close')} className="h-10 rounded-full px-5 text-[0.85rem] font-semibold text-[#b42318] ring-1 ring-[#f3d4cf] disabled:opacity-40" data-testid="mixed-close">{it.closeLabel}</button>}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
