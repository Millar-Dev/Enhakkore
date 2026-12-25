'use client';

import { useEffect, useMemo, useState } from 'react';
import { HELD_POST_SURFACES, MODERATION_CATEGORIES } from '@enhakkore/shared';
import { Sheet, input, textarea } from '@/components/ui/canvas';
import { ApiError, api } from '@/lib/api';
import { ago, fail } from '@/components/admin/kit';
import { Count, Initial, Locked, Marked, Skeleton, chip, forget, useLive, when, type HeldItem, type HeldPage, type Reason } from './common';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'ALL';
const STATUSES: { key: Status; label: string }[] = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Published' },
  { key: 'REJECTED', label: 'Not published' },
  { key: 'WITHDRAWN', label: 'Withdrawn' },
  { key: 'ALL', label: 'All' },
];
const TONE: Record<HeldItem['status'], string> = {
  PENDING: 'bg-[#fff4e0] text-[#8a5a00]',
  APPROVED: 'bg-[#e6f4ec] text-[#1f6f4a]',
  REJECTED: 'bg-[#fde8e4] text-[#9f1d10]',
  WITHDRAWN: 'bg-[#f0eeea] text-[#5d6474]',
};
const ICON: Record<HeldItem['status'], string> = { PENDING: '⏳', APPROVED: '✓', REJECTED: '✕', WITHDRAWN: '↩' };

const rangesFor = (item: HeldItem, field: string) => item.matches.filter((m) => m.field === field).map((m) => ({ start: m.start, end: m.end, label: m.categoryLabel }));

/** The held-post review queue: filters, cards, a detail sheet with the words marked, approve and reject. */
export function HeldQueue({ toast, onDecided }: { toast: (text: string, tone?: 'ok' | 'bad') => void; onDecided: () => void }) {
  const [status, setStatus] = useState<Status>('PENDING');
  const [surface, setSurface] = useState('');
  const [category, setCategory] = useState('');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [extra, setExtra] = useState<HeldItem[]>([]);
  const [open, setOpen] = useState<HeldItem | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());

  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 300); return () => clearTimeout(t); }, [typed]);
  useEffect(() => { setPage(1); setExtra([]); }, [status, surface, category, q]);

  const params = useMemo(() => {
    const p = new URLSearchParams({ status, limit: '20' });
    if (surface) p.set('surface', surface);
    if (category) p.set('category', category);
    if (q) p.set('q', q);
    return p.toString();
  }, [status, surface, category, q]);
  const first = useLive<HeldPage>(`/cc/content-moderation/holds?${params}`);
  const data = first.data;
  const items = [...(data?.items ?? []), ...extra].filter((x) => !gone.has(x.id));
  const canDecide = data?.canDecide ?? false;

  const more = async () => {
    const next = page + 1;
    try {
      const r = await api.get<HeldPage>(`/cc/content-moderation/holds?${params}&page=${next}`);
      setExtra((e) => [...e, ...r.items]);
      setPage(next);
    } catch (e) { toast(fail(e), 'bad'); }
  };

  const refresh = async () => {
    forget('/cc/content-moderation/holds');
    forget('/cc/content-moderation/history');
    setExtra([]);
    setPage(1);
    await first.reload();
    setGone(new Set());
    onDecided();
  };

  const filtered = !!(surface || category || q);
  const counts = data?.counts;

  return (
    <div className="grid gap-4">
      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 pb-1" role="tablist" aria-label="Status">
        {STATUSES.map((s) => {
          const n = s.key === 'ALL' ? Object.values(counts?.byStatus ?? {}).reduce((a, b) => a + b, 0) : counts?.byStatus[s.key] ?? 0;
          return (
            <button key={s.key} type="button" role="tab" aria-selected={status === s.key} onClick={() => setStatus(s.key)} className={chip(status === s.key)} data-testid={`queue-status-${s.key}`}>
              {s.label} <Count n={n} on={status === s.key} />
            </button>
          );
        })}
      </div>

      <div className="grid gap-2.5 rounded-[1.25rem] bg-white p-3 ring-1 ring-black/5 md:p-4">
        <div className="relative">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8d93a1]" aria-hidden>⌕</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search by author name or @username" className={`${input} pl-9`} aria-label="Search by author" data-testid="queue-search" />
        </div>
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" aria-label="Kind of post">
          <button type="button" onClick={() => setSurface('')} className={chip(!surface)}>All kinds</button>
          {HELD_POST_SURFACES.map((s) => {
            const n = counts?.pendingBySurface.find((c) => c.key === s.key)?.count ?? 0;
            return (
              <button key={s.key} type="button" onClick={() => setSurface(surface === s.key ? '' : s.key)} className={chip(surface === s.key)} data-testid={`queue-surface-${s.key}`}>
                {s.label}{n > 0 && <Count n={n} on={surface === s.key} />}
              </button>
            );
          })}
        </div>
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1" aria-label="Category">
          <button type="button" onClick={() => setCategory('')} className={chip(!category)}>Any category</button>
          {MODERATION_CATEGORIES.map((c) => (
            <button key={c.key} type="button" onClick={() => setCategory(category === c.key ? '' : c.key)} className={chip(category === c.key)} data-testid={`queue-category-${c.key}`}>{c.label}</button>
          ))}
        </div>
      </div>

      {data && !canDecide && <Locked testId="queue-view-only">You can view held posts, but your role cannot approve or reject them (needs “Review queue: decide”).</Locked>}
      {first.error && !data && <p className="rounded-2xl bg-[#fde8e4] p-4 text-[0.88rem] font-semibold text-[#9f1d10]" role="alert">{first.error}</p>}

      {!data ? (
        <Skeleton />
      ) : items.length === 0 ? (
        <div className="grid place-items-center rounded-[1.25rem] bg-white px-6 py-12 text-center ring-1 ring-black/5" data-testid="queue-empty">
          <span className="text-4xl" aria-hidden>{status === 'PENDING' && !filtered ? '🎉' : '🔍'}</span>
          <p className="mt-3 text-[1rem] font-bold text-[#0b0e16]">{status === 'PENDING' && !filtered ? 'Nothing waiting for review' : 'No posts match'}</p>
          <p className="mt-1 max-w-sm text-[0.85rem] text-[#5d6474]">{status === 'PENDING' && !filtered ? 'Held posts appear here, oldest first, while moderation is on and a post contains a listed word.' : 'Try another filter or clear the search.'}</p>
        </div>
      ) : (
        <ul className="grid gap-3" data-testid="queue-list">
          {items.map((it) => (
            <li key={it.id}>
              <button type="button" onClick={() => setOpen(it)} className="block w-full rounded-[1.25rem] bg-white p-4 text-left shadow-[0_6px_20px_-16px_rgba(0,0,0,0.4)] ring-1 ring-black/5 transition hover:ring-[#c9a66b] active:scale-[0.995] md:p-5" data-testid="queue-card">
                <div className="flex flex-wrap items-center gap-2 text-[0.75rem]">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-bold ${TONE[it.status]}`}><span aria-hidden>{ICON[it.status]}</span>{it.statusLabel}</span>
                  <span className="font-semibold text-[#5d6474]">{it.surfaceLabel} · {it.context.label}</span>
                  <span className="ml-auto text-[#8d93a1]" title={when(it.createdAt)}>{ago(it.createdAt)}</span>
                </div>
                <div className="mt-3 flex items-start gap-3">
                  <Initial name={it.author.name} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[0.86rem] font-bold text-[#0b0e16]">{it.author.name}{it.author.username && <span className="font-medium text-[#8d93a1]"> @{it.author.username}</span>}{!it.author.active && <span className="ml-2 rounded-full bg-[#fde8e4] px-2 py-0.5 text-[0.68rem] font-bold text-[#9f1d10]">account not active</span>}</p>
                    {it.content.removed && <p className="mt-1 text-[0.85rem] italic text-[#5d6474]" data-testid="held-content-removed">Content removed: the author deleted their account more than 90 days ago.</p>}
                    {it.content.fields.slice(0, 2).map((f) => (
                      <p key={f.key} className={`mt-1 line-clamp-3 text-[0.9rem] ${f.key === 'title' ? 'font-bold text-[#0b0e16]' : 'text-[#232838]'}`}>
                        <Marked text={f.text} ranges={rangesFor(it, f.key)} />
                      </p>
                    ))}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {it.categories.map((c) => <span key={c.key} className="rounded-full bg-[#fbf6ec] px-2 py-0.5 text-[0.7rem] font-bold text-[#8a6630]">{c.label}</span>)}
                    </div>
                    {it.decision && <p className="mt-2 text-[0.75rem] text-[#5d6474]">{it.statusLabel} by {it.decision.by?.name ?? 'System'} · {when(it.decision.at)}{it.decision.reasonLabel ? ` · ${it.decision.reasonLabel}` : ''}</p>}
                  </div>
                  <span className="self-center text-[#c9a66b]" aria-hidden>›</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data?.hasMore && extra.length + (data.items.length ?? 0) < data.total && (
        <button type="button" onClick={() => void more()} className="mx-auto inline-flex min-h-11 items-center rounded-full bg-white px-5 text-[0.88rem] font-bold text-[#232838] ring-1 ring-[#e9e4da]">Show more</button>
      )}

      {open && (
        <HeldSheet
          item={open}
          canDecide={canDecide}
          reasons={data?.reasons ?? []}
          onClose={() => setOpen(null)}
          onDecided={(msg) => {
            setGone((g) => new Set(g).add(open.id));
            setOpen(null);
            toast(msg);
            void refresh();
          }}
          onConflict={(msg) => { setOpen(null); toast(msg, 'bad'); void refresh(); }}
          toast={toast}
        />
      )}
    </div>
  );
}

function HeldSheet({ item, canDecide, reasons, onClose, onDecided, onConflict, toast }: {
  item: HeldItem;
  canDecide: boolean;
  reasons: Reason[];
  onClose: () => void;
  onDecided: (msg: string) => void;
  onConflict: (msg: string) => void;
  toast: (text: string, tone?: 'ok' | 'bad') => void;
}) {
  const [mode, setMode] = useState<'view' | 'approve' | 'reject'>('view');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = item.status === 'PENDING';
  const details = item.content.details as { rating?: number; media?: unknown[]; photos?: unknown[]; kind?: string; url?: string; flag?: string };

  const decide = async () => {
    if (busy) return;
    if (mode === 'reject' && !reason) return;
    setBusy(true);
    try {
      if (mode === 'approve') {
        await api.post(`/cc/content-moderation/holds/${item.id}/approve`, { note: note.trim() || undefined });
        onDecided('Approved. The post is published under its author, who has been told.');
      } else {
        await api.post(`/cc/content-moderation/holds/${item.id}/reject`, { reason, note: note.trim() || undefined });
        onDecided('Rejected. Nothing was published; the author was told the reason.');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { onConflict(e.message); return; }
      if (e instanceof ApiError && e.status === 404) { onConflict(e.message); return; }
      toast(fail(e), 'bad');
      setBusy(false);
    }
  };

  const footer = !pending ? undefined : !canDecide ? (
    <Locked>Your role can view this post but cannot decide it.</Locked>
  ) : mode === 'view' ? (
    <div className="flex gap-2">
      <button type="button" onClick={() => setMode('reject')} className="h-12 flex-1 rounded-full bg-[#fde8e4] text-[0.95rem] font-bold text-[#9f1d10]" data-testid="held-reject">Reject</button>
      <button type="button" onClick={() => setMode('approve')} className="h-12 flex-[1.3] rounded-full bg-[#1f6f4a] text-[0.95rem] font-bold text-white" data-testid="held-approve">Approve &amp; publish</button>
    </div>
  ) : (
    <div className="flex gap-2">
      <button type="button" onClick={() => { setMode('view'); setReason(''); setNote(''); }} className="h-12 flex-1 rounded-full bg-[#f4efe6] text-[0.95rem] font-semibold text-[#232838]">Back</button>
      <button
        type="button"
        disabled={busy || (mode === 'reject' && !reason)}
        onClick={() => void decide()}
        className={`h-12 flex-[1.3] rounded-full text-[0.95rem] font-bold text-white disabled:opacity-40 ${mode === 'approve' ? 'bg-[#1f6f4a]' : 'bg-[#b42318]'}`}
        data-testid="held-confirm"
      >
        {busy ? 'Saving…' : mode === 'approve' ? 'Publish now' : 'Reject post'}
      </button>
    </div>
  );

  return (
    <Sheet title={`${item.surfaceLabel} · ${item.statusLabel}`} onClose={onClose} footer={footer}>
      <div className="grid gap-4" data-testid="held-sheet">
        <div className="flex items-center gap-3 rounded-2xl bg-[#faf8f4] p-3">
          <Initial name={item.author.name} />
          <div className="min-w-0 flex-1 text-[0.84rem]">
            <p className="font-bold text-[#0b0e16]">{item.author.name}{item.author.username && <span className="font-medium text-[#8d93a1]"> @{item.author.username}</span>}</p>
            <p className="text-[#5d6474]">{item.context.kind}: {item.context.link ? <a href={item.context.link} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#8a6630] underline">{item.context.label}</a> : item.context.label}</p>
            <p className="text-[0.75rem] text-[#8d93a1]">Sent {when(item.createdAt)}</p>
          </div>
        </div>
        {!item.author.active && item.status === 'PENDING' && <p className="rounded-2xl bg-[#fde8e4] p-3 text-[0.82rem] font-semibold text-[#9f1d10]">This account is not active. Approving will be refused; reject it or leave it waiting.</p>}
        {item.content.removed && <p className="rounded-2xl bg-[#faf8f4] p-3 text-[0.84rem] text-[#5d6474]" data-testid="held-detail-content-removed">Content removed: the author deleted their account more than 90 days ago. The decision, the categories and the listed words that matched are kept.</p>}

        {item.content.fields.map((f) => (
          <div key={f.key}>
            <p className="text-[0.72rem] font-extrabold uppercase tracking-[0.12em] text-[#8d93a1]">{f.label}</p>
            <p className={`mt-1 text-[0.95rem] leading-relaxed ${f.key === 'title' ? 'font-bold' : ''} text-[#0b0e16]`}><Marked text={f.text} ranges={rangesFor(item, f.key)} testId={`held-field-${f.key}`} /></p>
          </div>
        ))}
        {(details.rating !== undefined || details.media?.length || details.photos?.length || details.url || details.kind || details.flag) && (
          <div className="flex flex-wrap gap-2 text-[0.78rem]">
            {details.rating !== undefined && <span className="rounded-full bg-[#fbf6ec] px-2.5 py-1 font-bold text-[#8a6630]">★ {details.rating}</span>}
            {details.media?.length ? <span className="rounded-full bg-[#f4efe6] px-2.5 py-1 font-semibold text-[#5d6474]">{details.media.length} photo/video</span> : null}
            {details.photos?.length ? <span className="rounded-full bg-[#f4efe6] px-2.5 py-1 font-semibold text-[#5d6474]">{details.photos.length} photo(s)</span> : null}
            {details.flag && <span className="rounded-full bg-[#fdecea] px-2.5 py-1 font-semibold text-[#a3341f]">{details.flag}</span>}
            {details.kind && <span className="rounded-full bg-[#f4efe6] px-2.5 py-1 font-semibold text-[#5d6474]">{details.kind.toLowerCase()}</span>}
            {details.url && <a href={details.url} target="_blank" rel="noopener noreferrer nofollow" className="max-w-full truncate rounded-full bg-[#f4efe6] px-2.5 py-1 font-semibold text-[#8a6630] underline">{details.url}</a>}
          </div>
        )}

        <div>
          <p className="text-[0.72rem] font-extrabold uppercase tracking-[0.12em] text-[#8d93a1]">Detected words</p>
          <ul className="mt-1.5 grid gap-1.5" data-testid="held-matches">
            {item.matches.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#fff7f5] px-3 py-2 text-[0.82rem] ring-1 ring-[#f6d5cf]">
                <span className="font-bold text-[#9f1d10]">“{m.found}”</span>
                {m.found.toLowerCase() !== m.term.toLowerCase() && <span className="text-[#5d6474]">matched “{m.term}”</span>}
                <span className="rounded-full bg-white px-2 py-0.5 text-[0.7rem] font-bold text-[#8a6630] ring-1 ring-[#efe2c6]">{m.categoryLabel}</span>
                <span className="ml-auto text-[0.7rem] text-[#8d93a1]">in {m.field}</span>
              </li>
            ))}
          </ul>
        </div>

        {item.decision && (
          <div className="rounded-2xl bg-[#faf8f4] p-3 text-[0.84rem]" data-testid="held-decision">
            <p className="font-bold text-[#0b0e16]">{item.statusLabel} by {item.decision.by?.name ?? 'System'}</p>
            <p className="text-[#5d6474]">{when(item.decision.at)}{item.decision.reasonLabel ? ` · ${item.decision.reasonLabel}` : ''}</p>
            {item.decision.note && <p className="mt-1 text-[#232838]">Team note: {item.decision.note}</p>}
            {item.publishedLink && <a href={item.publishedLink} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex font-bold text-[#8a6630] underline">See the published post →</a>}
          </div>
        )}

        {mode === 'approve' && (
          <div className="grid gap-2 rounded-2xl bg-[#e6f4ec] p-3" data-testid="approve-step">
            <p className="text-[0.86rem] font-bold text-[#14532d]">Publish this {item.surfaceLabel.toLowerCase()} now?</p>
            <p className="text-[0.8rem] text-[#1f5137]">It appears under {item.author.name} as if it had just been posted, with the usual notifications. The author is told it was approved.</p>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Team note (optional, never shown to the author)" className={textarea} aria-label="Team note" aria-describedby="note-guidance-approve" />
            <NoteGuidance id="note-guidance-approve" />
          </div>
        )}
        {mode === 'reject' && (
          <div className="grid gap-2 rounded-2xl bg-[#fff1ee] p-3" data-testid="reject-step">
            <p className="text-[0.86rem] font-bold text-[#7a1a10]">Why is it not published?</p>
            <p className="text-[0.78rem] text-[#7a3a30]">The author sees this reason and the category, never the word or your note.</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Reason">
              {reasons.map((r) => (
                <button key={r.key} type="button" role="radio" aria-checked={reason === r.key} onClick={() => setReason(r.key)} className={`rounded-full px-3 py-1.5 text-[0.8rem] font-semibold ring-1 transition ${reason === r.key ? 'bg-[#b42318] text-white ring-[#b42318]' : 'bg-white text-[#232838] ring-[#f1cfc8] hover:ring-[#b42318]'}`} data-testid={`reason-${r.key}`}>{r.label}</button>
              ))}
            </div>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Team note (optional, internal)" className={textarea} aria-label="Team note" aria-describedby="note-guidance-reject" />
            <NoteGuidance id="note-guidance-reject" />
          </div>
        )}
      </div>
    </Sheet>
  );
}

/** Shown under every team-note box: notes outlive the post, so they must not carry its content. */
function NoteGuidance({ id }: { id: string }) {
  return (
    <p id={id} className="text-[0.76rem] text-[#5b6170]" data-testid="note-guidance">
      Describe the issue in your own words. Don’t paste the post or personal details such as names, phone numbers, email addresses or links.
    </p>
  );
}
