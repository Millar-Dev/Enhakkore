'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { ago, fail, useCached, useToast } from '@/components/admin/kit';
import { INK } from '@/components/ui/canvas';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { api } from '@/lib/api';
import type { WordCheck } from '@enhakkore/shared';
import { DetectedWords, HighlightsPaused, MarkedField } from '@/components/admin/moderation/WordCheckView';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Tab = 'all' | 'listings' | 'reports' | 'applications' | 'campaigns' | 'placeReviews' | 'history';
interface Listing { kind: 'ACTIVITY' | 'EVENT' | 'TRIP'; id: string; title: string; image: string | null; url: string; adminUrl: string; startsAt: string | null; waitingSince: string; host: { name: string; username: string | null } | null; where: string | null; paid: boolean | null; capacity: number | null; visibility: string | null }
interface Report { id: string; reason: string; details: string | null; status: string; createdAt: string; targetType: string; reporter: { name: string } | null; missing?: boolean; urgent?: boolean; target: { title: string; status: string | null; url: string; adminUrl?: string; actionable: boolean; canHide?: boolean; canRestore?: boolean; canSuspend?: boolean; preview?: { author: string; text: string; media: { url: string; kind?: string }[] } } | null }
interface Queue {
  listings: Listing[];
  reports: Report[];
  /** Open reports come a page at a time, urgent ones first. */
  reportPaging?: { page: number; pageSize: number; pages: number; total: number; urgent: number };
  placeReviews: { id: string; rating: number; body: string; createdAt: string; place: { name: string; slug: string }; user: { name: string }; wordCheck?: WordCheck }[];
  /** Matched-word highlights: off while Abusive-Word Moderation is off. */
  wordFilter?: { on: boolean };
  applications: { id: string; legalName: string; city: string | null; country: string | null; categories: string[]; status: string; createdAt: string }[];
  campaigns: { id: string; title: string; image: string | null; status: string; step: string; waitingSince: string; adminUrl: string }[];
  counts: Record<'listings' | 'reports' | 'placeReviews' | 'applications' | 'campaigns', number>;
}

/** A listing photo that falls back to its icon when the image cannot load. */
function Thumb({ src, icon, className }: { src: string | null; icon: string; className: string }) {
  const [broken, setBroken] = useState(false);
  return <span className={`grid shrink-0 place-items-center overflow-hidden ${className}`}>{src && !broken ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setBroken(true)} /> : icon}</span>;
}

const KIND = { ACTIVITY: { icon: '⚡', word: 'Activity' }, EVENT: { icon: '🎟️', word: 'Event' }, TRIP: { icon: '✈️', word: 'Trip' } } as const;
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'Everything' }, { key: 'listings', label: 'Listings' }, { key: 'reports', label: 'Reports' },
  { key: 'applications', label: 'Organisers' }, { key: 'campaigns', label: 'Voting' }, { key: 'placeReviews', label: 'Place reviews' }, { key: 'history', label: 'History' },
];

/** The review queue: everything waiting on the team, in one place, oldest first. */
export default function ReviewQueuePage() {
  const [reportPage, setReportPage] = useState(1);
  const queue = useCached<Queue>(reportPage > 1 ? `/cc/moderation/queue?reportPage=${reportPage}` : '/cc/moderation/queue');
  const toast = useToast('queue-toast');
  const [tab, setTab] = useState<Tab>('all');
  const [gone, setGone] = useState<Set<string>>(new Set());
  const total = queue.data ? Object.values(queue.data.counts).reduce((a, b) => a + b, 0) - gone.size : null;
  const hide = (id: string) => setGone((s) => new Set(s).add(id));

  const act = async (id: string, run: () => Promise<unknown>, ok: string) => {
    hide(id);
    try { await run(); toast.show(ok); void queue.reload().then(() => setGone((s) => { const n = new Set(s); n.delete(id); return n; })); }
    catch (e) { setGone((s) => { const n = new Set(s); n.delete(id); return n; }); toast.show(fail(e), 'bad'); void queue.reload(); }
  };

  const decide = async (l: Listing, action: 'approve' | 'reject' | 'changes') => {
    let note: string | null = null;
    if (action !== 'approve') {
      note = await askText(action === 'changes' ? 'What should the host change? They see this note.' : 'Why is it not approved? The host sees this note.');
      if (!note?.trim()) return;
    }
    await act(l.id, () => api.post(`/cc/moderation/listings/${l.kind.toLowerCase()}/${l.id}`, { action, note: note ?? undefined }), action === 'approve' ? `${l.title} is live.` : action === 'changes' ? 'Sent back to the host with your note.' : 'Not approved. The host was told.');
  };

  const closeReport = async (r: Report, status: 'RESOLVED' | 'DISMISSED', listingAction?: 'suspend' | 'remove') => {
    if (listingAction === 'remove' && !(await askConfirm(`Remove “${r.target?.title}”? It is archived (kept for the record) and hidden everywhere.`))) return;
    const note = await askText(listingAction ? `Why ${listingAction === 'suspend' ? 'suspend' : 'remove'} it? Kept in the history and shown to the host.` : status === 'DISMISSED' ? 'Why dismiss it? (kept in the history)' : 'What was done? (kept in the history)');
    if (!note?.trim()) return;
    await act(r.id, () => api.post(`/cc/moderation/reports/${r.id}`, { status, note, listingAction }), listingAction ? `Report closed and listing ${listingAction === 'suspend' ? 'suspended' : 'removed'}.` : 'Report closed.');
  };

  /** A-10: hide or put back the reported place, story or community. Kept in the moderation history. */
  const content = async (r: Report, action: 'hide' | 'restore') => {
    const note = await askText(action === 'hide' ? `Why hide “${r.target?.title}”? It stays saved and can be put back. Kept in the history.` : `Why put “${r.target?.title}” back? Kept in the history.`);
    if (!note?.trim()) return;
    try {
      await api.post(`/cc/moderation/reports/${r.id}/content`, { action, note });
      toast.show(action === 'hide' ? 'Hidden. The report stays open until you close it.' : 'Put back as it was.');
      void queue.reload();
    } catch (e) { toast.show(fail(e), 'bad'); }
  };

  /** A-8: suspend the member a report is about. Never staff; a written reason; one person's action applies. */
  const suspendMember = async (r: Report) => {
    if (!(await askConfirm(`Suspend ${r.target?.title}? They are signed out everywhere and cannot sign in until the suspension is lifted.`))) return;
    const note = await askText('Why suspend them? At least a sentence. Kept in the audit log; the reporter is told the report was reviewed.');
    if (!note?.trim()) return;
    await act(r.id, () => api.post(`/cc/moderation/reports/${r.id}`, { status: 'RESOLVED', note, memberAction: 'suspend' }), 'Report closed and the member suspended.');
  };

  const show = (k: Tab) => tab === 'all' || tab === k;
  const d = queue.data;
  const listings = d?.listings.filter((x) => !gone.has(x.id)) ?? [];
  const reports = d?.reports.filter((x) => !gone.has(x.id)) ?? [];
  const placeReviews = d?.placeReviews.filter((x) => !gone.has(x.id)) ?? [];
  const empty = d && total === 0 && tab !== 'history';

  return (
    <AdminShell title="Review queue" permission="" team>
      <style>{'@keyframes hbIn{from{opacity:0}to{opacity:1}}@keyframes vaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
      <div className="mx-auto grid max-w-3xl gap-4" data-testid="queue">
        <section className="rounded-[22px] bg-[#111521] p-5 text-white md:p-6">
          <p className="text-[0.75rem] font-bold uppercase tracking-[0.14em] text-[#8a6630]">Review queue</p>
          <h1 className="mt-1 text-[1.5rem] font-bold leading-tight" data-testid="queue-total">{total === null ? 'Loading…' : total === 0 ? 'All clear ✨' : `${total} waiting on the team`}</h1>
          <p className="mt-1 text-[0.85rem] text-white/70">Listings sent for review, reports, organiser applications and voting steps. Oldest first; urgent reports come before the others. Every decision is kept in the history.</p>
        </section>

        <nav className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" aria-label="Filter">
          {TABS.map((t) => {
            const n = t.key === 'all' || t.key === 'history' ? null : t.key === 'listings' ? listings.length : t.key === 'reports' ? (d?.reportPaging ? Math.max(0, d.reportPaging.total - (d.reports.length - reports.length)) : reports.length) : t.key === 'placeReviews' ? placeReviews.length : d?.counts[t.key] ?? 0;
            return (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} data-testid={`queue-tab-${t.key}`}
                className={`flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-[0.85rem] font-semibold transition ${tab === t.key ? 'bg-[#111521] text-white' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da]'}`}>
                {t.label}{n ? <span className={`rounded-full px-1.5 text-[0.7rem] ${tab === t.key ? 'bg-[#d4b07a] text-[#0b0d14]' : 'bg-[#fbf6ec] text-[#8a6630]'}`}>{n}</span> : null}
              </button>
            );
          })}
        </nav>

        {queue.error && !d && <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{queue.error}</p>}
        {!d && !queue.error && <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-[#f4efe6]" />)}</div>}
        {empty && <div className="grid place-items-center rounded-[22px] bg-white px-6 py-14 text-center ring-1 ring-[#e9e4da]" data-testid="queue-empty"><span className="text-4xl">🎉</span><p className={`mt-2 text-[1rem] font-bold ${INK}`}>Nothing waiting</p><p className="text-[0.85rem] text-[#5d6474]">New listings that need a check, reports and applications appear here.</p></div>}

        {tab === 'history' && <History />}

        {d && show('listings') && listings.map((l, i) => (
          <article key={l.id} className="overflow-hidden rounded-[20px] bg-white ring-1 ring-[#e9e4da]" style={{ animation: `vaRise .3s ease-out ${Math.min(i, 8) * 30}ms both` }} data-testid="queue-listing">
            <div className="flex gap-3 p-4">
              <Thumb src={l.image} icon={KIND[l.kind].icon} className="h-20 w-20 rounded-2xl bg-[#f4efe6] text-3xl" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]"><span>{KIND[l.kind].icon} {KIND[l.kind].word}</span><span>·</span><span>waiting {ago(l.waitingSince)}</span></p>
                <h3 className={`mt-0.5 line-clamp-2 text-[1rem] font-bold leading-snug ${INK}`}>{l.title}</h3>
                <p className="mt-0.5 truncate text-[0.8rem] text-[#5d6474]">{[l.host ? `by ${l.host.name}${l.host.username ? ` @${l.host.username}` : ''}` : null, l.where, l.startsAt ? new Date(l.startsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null].filter(Boolean).join(' · ')}</p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {l.paid && <span className="rounded-full bg-[#fbf6ec] px-2 py-0.5 text-[0.66rem] font-bold text-[#6b4f24]">Paid</span>}
                  {l.capacity ? <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 text-[0.66rem] font-bold text-[#232838]">{l.capacity} places</span> : null}
                  {l.visibility === 'PRIVATE' && <span className="rounded-full bg-[#f7f4ee] px-2 py-0.5 text-[0.66rem] font-bold text-[#232838]">Private</span>}
                  <Link href={l.adminUrl} className="rounded-full px-2 py-0.5 text-[0.7rem] font-semibold text-[#8a6630] underline-offset-2 hover:underline">Full details</Link>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-[1fr_auto_auto] gap-2 border-t border-[#f4efe6] p-3">
              <button type="button" onClick={() => decide(l, 'approve')} className="h-11 rounded-full bg-[#111521] text-[0.9rem] font-semibold text-white active:scale-[0.98]" data-testid="queue-approve">Approve</button>
              <button type="button" onClick={() => decide(l, 'changes')} className="h-11 rounded-full px-4 text-[0.85rem] font-semibold text-[#232838] ring-1 ring-[#d8d0c2]" data-testid="queue-changes">Changes</button>
              <button type="button" onClick={() => decide(l, 'reject')} className="h-11 rounded-full px-4 text-[0.85rem] font-semibold text-[#b42318] ring-1 ring-[#fdf0ee]" data-testid="queue-reject">Reject</button>
            </div>
          </article>
        ))}

        {d && show('reports') && reports.map((r) => (
          <article key={r.id} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" style={{ animation: 'vaRise .3s ease-out both' }} data-testid="queue-report">
            <p className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#b42318]">{r.urgent && <span className="rounded-full bg-[#b42318] px-2 py-0.5 text-[0.68rem] normal-case tracking-normal text-white" data-testid="queue-urgent">Urgent</span>}<span>🚩 Report · {r.targetType.toLowerCase().replace(/_/g, ' ')} · {ago(r.createdAt)}</span></p>
            <h3 className={`mt-0.5 text-[1rem] font-bold ${INK}`}>{r.reason}</h3>
            {r.details && <p className="mt-1 text-[0.85rem] text-[#5d6474]">{r.details}</p>}
            <p className="mt-1 text-[0.78rem] text-[#5d6474]">{r.target ? <>About <Link href={r.target.url} className="font-semibold text-[#8a6630]" data-testid="queue-target">{r.target.title}</Link>{r.target.status ? ` (${r.target.status.toLowerCase().replace(/_/g, ' ')})` : ''}{r.target.adminUrl ? <> · <Link href={r.target.adminUrl} className="font-semibold text-[#8a6630]">edit</Link></> : null} · </> : r.missing ? <span className="font-semibold">The reported item no longer exists · </span> : null}{r.reporter ? `reported by ${r.reporter.name}` : 'reported by a member'}</p>
            {r.target?.preview && (
              <div className="mt-2 rounded-2xl bg-[#f7f4ee] p-3" data-testid="queue-preview">
                <p className="text-[0.74rem] font-bold text-[#5d6474]">{r.target.preview.author}</p>
                {r.target.preview.text && <p className="mt-0.5 whitespace-pre-line text-[0.85rem] text-[#232838]">{r.target.preview.text}</p>}
                {r.target.preview.media.length > 0 && (
                  <div className="mt-2 flex gap-1.5 overflow-x-auto">
                    {r.target.preview.media.map((m) => m.kind === 'VIDEO'
                      ? <span key={m.url} className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-[#111521] text-[0.7rem] font-bold text-white">Video</span>
                      // eslint-disable-next-line @next/next/no-img-element
                      : <img key={m.url} src={m.url} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-xl object-cover" />)}
                  </div>
                )}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => closeReport(r, 'RESOLVED')} className="h-10 rounded-full bg-[#111521] px-4 text-[0.85rem] font-semibold text-white" data-testid="queue-resolve">Resolved</button>
              {r.target?.actionable && r.target.status !== 'SUSPENDED' && <button type="button" onClick={() => closeReport(r, 'RESOLVED', 'suspend')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#6b4f24] ring-1 ring-[#d4b07a]" data-testid="queue-suspend">Suspend listing</button>}
              {r.target?.actionable && <button type="button" onClick={() => closeReport(r, 'RESOLVED', 'remove')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#b42318] ring-1 ring-[#fdf0ee]">Remove listing</button>}
              {r.target?.canHide && <button type="button" onClick={() => content(r, 'hide')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#6b4f24] ring-1 ring-[#d4b07a]" data-testid="queue-hide">Hide</button>}
              {r.target?.canRestore && <button type="button" onClick={() => content(r, 'restore')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#232838] ring-1 ring-[#d8d0c2]" data-testid="queue-restore">Put back</button>}
              {r.target?.canSuspend && <button type="button" onClick={() => suspendMember(r)} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#b42318] ring-1 ring-[#fdf0ee]" data-testid="queue-suspend-member">Suspend member</button>}
              <button type="button" onClick={() => closeReport(r, 'DISMISSED')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#5d6474] ring-1 ring-[#e9e4da]" data-testid="queue-dismiss">Dismiss</button>
            </div>
          </article>
        ))}

        {d?.reportPaging && show('reports') && d.reportPaging.pages > 1 && (
          <nav aria-label="Report pages" className="flex items-center justify-between gap-3 rounded-[20px] bg-white px-4 py-3 ring-1 ring-[#e9e4da]" data-testid="queue-report-pager">
            <button type="button" disabled={d.reportPaging.page <= 1} onClick={() => { setGone(new Set()); setReportPage(d.reportPaging!.page - 1); }} className="h-11 rounded-full px-4 text-[0.85rem] font-semibold text-[#232838] ring-1 ring-[#d8d0c2] disabled:opacity-40" data-testid="queue-report-prev">Previous</button>
            <span className="text-center text-[0.82rem] text-[#5d6474]" data-testid="queue-report-page">Reports page {d.reportPaging.page} of {d.reportPaging.pages}<span className="block text-[0.75rem]">{d.reportPaging.total} open · {d.reportPaging.urgent} urgent</span></span>
            <button type="button" disabled={d.reportPaging.page >= d.reportPaging.pages} onClick={() => { setGone(new Set()); setReportPage(d.reportPaging!.page + 1); }} className="h-11 rounded-full bg-[#111521] px-4 text-[0.85rem] font-semibold text-white disabled:opacity-40" data-testid="queue-report-next">Next</button>
          </nav>
        )}

        {d && show('applications') && d.applications.map((a) => (
          <Link key={a.id} href="/admin/organisers" className="flex items-center gap-3 rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da] transition hover:shadow-md" data-testid="queue-application">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#fbf6ec] text-2xl">🪪</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[0.7rem] font-bold uppercase tracking-wide text-[#8a6630]">Organiser application · {a.status.toLowerCase().replace(/_/g, ' ')} · {ago(a.createdAt)}</span>
              <span className={`block truncate text-[1rem] font-bold ${INK}`}>{a.legalName}</span>
              <span className="block truncate text-[0.8rem] text-[#5d6474]">{[a.city, a.country].filter(Boolean).join(', ')}{a.categories.length ? ` · ${a.categories.map((c) => c.toLowerCase()).join(', ')}` : ''}</span>
            </span>
            <span className="shrink-0 rounded-full bg-[#111521] px-3 py-1.5 text-[0.78rem] font-semibold text-white">Review</span>
          </Link>
        ))}

        {d && show('campaigns') && d.campaigns.map((c) => (
          <Link key={c.id} href={c.adminUrl} className="flex items-center gap-3 rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da] transition hover:shadow-md" data-testid="queue-campaign">
            <Thumb src={c.image} icon="🗳️" className="h-12 w-12 rounded-2xl bg-[#fbf6ec] text-2xl" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.7rem] font-bold uppercase tracking-wide text-[#8a6630]">Voting · {c.status.toLowerCase()} · {ago(c.waitingSince)}</span>
              <span className={`block truncate text-[1rem] font-bold ${INK}`}>{c.title}</span>
            </span>
            <span className="shrink-0 rounded-full bg-[#111521] px-3 py-1.5 text-[0.78rem] font-semibold text-white">{c.step}</span>
          </Link>
        ))}

        {d && tab === 'placeReviews' && d.wordFilter?.on === false && placeReviews.length > 0 && <HighlightsPaused />}
        {d && show('placeReviews') && placeReviews.map((r) => (
          <article key={r.id} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" data-testid="queue-place-review">
            <p className="text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]">⭐ Place review · {ago(r.createdAt)}</p>
            <h3 className={`mt-0.5 text-[0.98rem] font-bold ${INK}`}>{'★'.repeat(r.rating)}<span className="text-[#d8d0c2]">{'★'.repeat(5 - r.rating)}</span> · {r.place.name}</h3>
            <p className="mt-1 text-[0.85rem] text-[#5d6474]"><MarkedField text={r.body} check={r.wordCheck} field="body" testId="place-review-body" /></p>
            <p className="mt-1 text-[0.78rem] text-[#5d6474]">by {r.user.name}</p>
            {r.wordCheck?.matches.length ? <div className="mt-2"><DetectedWords check={r.wordCheck} /></div> : null}
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => act(r.id, () => api.post(`/cc/reviews/${r.id}`, { status: 'PUBLISHED' }), 'Review published.')} className="h-10 rounded-full bg-[#111521] px-4 text-[0.85rem] font-semibold text-white">Publish</button>
              <button type="button" onClick={() => act(r.id, () => api.post(`/cc/reviews/${r.id}`, { status: 'HIDDEN' }), 'Review hidden.')} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#5d6474] ring-1 ring-[#e9e4da]">Hide</button>
            </div>
          </article>
        ))}

        {d && tab !== 'all' && tab !== 'history' && !empty && (tab === 'listings' ? !listings.length : tab === 'reports' ? !reports.length : tab === 'placeReviews' ? !placeReviews.length : !d[tab].length) && (
          <p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">Nothing here right now.</p>
        )}
      </div>
      {toast.node}
    </AdminShell>
  );
}

const HISTORY_ICON: Record<string, string> = { ACTIVITY: '⚡', EVENT: '🎟️', TRIP: '✈️', REPORT: '🚩', APPLICATION: '🪪' };

function History() {
  const h = useCached<{ items: { id: string; actorName: string; entityType: string; summary: string; createdAt: string }[] }>('/cc/moderation/history');
  const items = useMemo(() => h.data?.items ?? [], [h.data]);
  if (!h.data) return h.error ? <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{h.error}</p> : <div className="h-40 animate-pulse rounded-2xl bg-[#f4efe6]" />;
  if (!items.length) return <p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">No decisions yet.</p>;
  return (
    <ol className="relative grid gap-0 rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" data-testid="queue-history">
      {items.map((it, i) => (
        <li key={it.id} className="relative flex gap-3 pb-4 last:pb-0">
          {i < items.length - 1 && <span className="absolute left-[1.05rem] top-9 h-[calc(100%-1.75rem)] w-px bg-[#e9e4da]" aria-hidden />}
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f4efe6] text-base">{HISTORY_ICON[it.entityType] ?? '📝'}</span>
          <span className="min-w-0 flex-1 pt-0.5">
            <span className={`block text-[0.88rem] font-semibold ${INK}`}>{it.summary}</span>
            <span className="block text-[0.75rem] text-[#5d6474]">{it.actorName} · {ago(it.createdAt)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
