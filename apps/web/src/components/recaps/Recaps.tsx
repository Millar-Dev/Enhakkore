'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { useSession } from '@/lib/session';
import { askConfirm } from '@/components/ui/AskSheet';
import { heldForReview } from '@/components/moderation/HeldPostSheet';
import { ICONS, ReportSheet, Sheet, SheetButton } from '@/components/chat/Sheets';
import type { HeldPostReply } from '@enhakkore/shared';

/**
 * Activity Recaps: photos, short videos and a caption from people who took
 * part. Every recap links to its activity. "Attended" shows only when the
 * server says attendance was verified (checked-in pass or organiser).
 */

export interface Recap {
  id: string;
  caption: string;
  media: { url: string; kind: 'IMAGE' | 'VIDEO' }[];
  createdAt: string;
  /** Its page, with the activity's address when that is private. */
  href?: string;
  attended: boolean;
  author: { name: string; username: string | null; avatarUrl: string | null };
  activity: { id: string; slug: string; title: string; startsAt: string | null; coverImage: string | null; href: string };
  community: { slug: string; name: string } | null;
  reactions: Record<string, number>;
  mine: string[];
  comments: number;
  canDelete: boolean;
  status?: string;
  /** Someone else's published recap: the viewer may report it. */
  canReport?: boolean;
  /** Hidden by a moderator, and the viewer moderates recaps: it can be put back. */
  canRestore?: boolean;
}
interface Page { items: Recap[]; hasMore: boolean; next: string | null }
interface Comment { id: string; body: string; createdAt: string; author: { name: string; username: string | null; avatarUrl: string | null }; canDelete: boolean; canReport?: boolean }

/** Sends a report of a recap or a recap comment; the server's own message (thanks, or already reported) is shown. */
async function sendReport(targetType: 'RECAP' | 'RECAP_COMMENT', targetId: string, reason: string, activity: string) {
  const r = await api.post<{ message?: string }>('/community/reports', { targetType, targetId, reason, activity });
  return r.message ?? 'Thank you. The community team will look into it.';
}

/** The activity's address goes with every request about a recap: it opens a private activity's recap for someone who has that link. */
const via = (recap: Recap) => `?activity=${encodeURIComponent(recap.activity.slug)}`;

const REACTIONS = ['❤️', '🔥', '👏', '😂', '😮'];
const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};

/** A list of recaps: the feed, or one activity's, one member's or one community's. */
export function RecapFeed({ activity, user, community, empty, onlyWhenAny = false, title }: { activity?: string; user?: string; community?: string; empty?: React.ReactNode; onlyWhenAny?: boolean; title?: string }) {
  const [items, setItems] = useState<Recap[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = new URLSearchParams({ ...(activity ? { activity } : {}), ...(user ? { user } : {}), ...(community ? { community } : {}) }).toString();
  const { status } = useSession();

  const load = useCallback(async (before?: string | null) => {
    try {
      const r = await api.get<Page>(`/recaps?${qs}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      setItems((cur) => (before ? [...(cur ?? []), ...r.items.filter((x) => !(cur ?? []).some((c) => c.id === x.id))] : r.items));
      setNext(r.next); setHasMore(r.hasMore); setError(null);
    } catch (e) {
      if (!before) setItems([]);
      setError(e instanceof ApiError && e.status === 403 ? e.message : 'Recaps could not load. Check your connection and try again.');
    }
  }, [qs]);
  // Reload when the visitor signs in: members see recaps that visitors cannot.
  useEffect(() => { if (status !== 'loading') void load(); }, [load, status]);

  if (onlyWhenAny && (!items || !items.length)) return null;
  return (
    <section data-testid="recap-feed">
      {title ? <h2 className="mb-2 text-lg font-extrabold text-[#111521]">{title}</h2> : null}
      {error ? <p className="rounded-2xl bg-white p-4 text-center text-sm text-[#b42318]">{error}</p> : null}
      {items === null ? (
        <div className="space-y-3" aria-busy>{[0, 1].map((i) => <div key={i} className="h-80 animate-pulse rounded-2xl bg-[#f7f4ee]" />)}</div>
      ) : items.length ? (
        <ul className="mx-auto max-w-xl space-y-4">
          {items.map((r) => <li key={r.id}><RecapCard recap={r} showActivity={!activity} onRemoved={() => setItems((cur) => (cur ?? []).filter((x) => x.id !== r.id))} /></li>)}
        </ul>
      ) : !error ? (
        empty ?? <p className="rounded-2xl border border-dashed border-[#e9e4da] bg-white p-6 text-center text-sm text-[#5d6474]">No recaps yet.</p>
      ) : null}
      {hasMore && <button type="button" onClick={() => void load(next)} className="mx-auto mt-4 block h-10 rounded-full border border-[#111521] px-5 text-sm font-bold text-[#111521]" data-testid="recap-more">Show more</button>}
    </section>
  );
}

export function RecapCard({ recap, showActivity = true, onRemoved }: { recap: Recap; showActivity?: boolean; onRemoved?: () => void }) {
  const { status } = useSession();
  const [reactions, setReactions] = useState(recap.reactions);
  const [mine, setMine] = useState(recap.mine);
  const [openComments, setOpenComments] = useState(false);
  const [commentCount, setCommentCount] = useState(recap.comments);
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [status_, setStatus] = useState(recap.status ?? 'PUBLISHED');
  const [canRestore, setCanRestore] = useState(!!recap.canRestore);

  const react = async (emoji: string) => {
    if (status !== 'authenticated') { window.location.href = `/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`; return; }
    // Shown at once; the server's answer is what stays.
    const had = mine.includes(emoji);
    setMine((m) => (had ? m.filter((e) => e !== emoji) : [...m, emoji]));
    setReactions((r) => ({ ...r, [emoji]: Math.max(0, (r[emoji] ?? 0) + (had ? -1 : 1)) }));
    try {
      const res = await api.post<{ reactions: Record<string, number>; mine: string[] }>(`/recaps/${recap.id}/reactions${via(recap)}`, { emoji });
      setReactions(res.reactions); setMine(res.mine);
    } catch { setReactions(recap.reactions); setMine(recap.mine); setNote('Could not react. Try again.'); }
  };
  const share = async () => {
    const url = `${window.location.origin}${recap.href ?? `/recaps/${recap.id}`}`;
    const text = `${recap.author.name}’s recap of ${recap.activity.title}`;
    try {
      if (navigator.share) await navigator.share({ title: text, url });
      else { await navigator.clipboard.writeText(url); setNote('Link copied.'); }
    } catch { /* cancelled */ }
  };
  const remove = async () => {
    setMenu(false);
    if (!(await askConfirm('Remove this recap?'))) return;
    try { await api.delete(`/recaps/${recap.id}`); onRemoved?.(); } catch (e) { setNote(e instanceof ApiError ? e.message : 'Could not remove it.'); }
  };
  const restore = async () => {
    setMenu(false);
    try { await api.post(`/recaps/${recap.id}/restore`, {}); setStatus('PUBLISHED'); setCanRestore(false); setNote('Put back. Members can see it again.'); } catch (e) { setNote(e instanceof ApiError ? e.message : 'Could not put it back.'); }
  };
  const hidden = status_ === 'HIDDEN';
  const hasMenu = (recap.canDelete && !hidden) || (!!recap.canReport && !hidden) || canRestore;

  return (
    <article className="overflow-hidden rounded-2xl border border-[#e9e4da] bg-white" data-testid="recap-card" data-attended={recap.attended ? 'yes' : 'no'}>
      <header className="flex items-center gap-2.5 p-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[#111521] text-sm font-bold text-white">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {recap.author.avatarUrl ? <img src={recap.author.avatarUrl} alt="" className="h-full w-full object-cover" /> : (recap.author.username ?? recap.author.name)[0]?.toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.88rem] font-bold text-[#111521]">
            {recap.author.username ? <Link href={`/u/${recap.author.username}`}>@{recap.author.username}</Link> : recap.author.name}
            {recap.attended ? <span className="ml-1.5 rounded-full bg-[#eaf5ef] px-1.5 py-0.5 align-middle text-[0.62rem] font-bold text-[#1a6340]" data-testid="recap-attended" title="Attendance verified by check-in or the organiser">✓ Attended</span> : null}
          </p>
          <p className="truncate text-[0.72rem] text-[#5d6474]">{ago(recap.createdAt)}{recap.community ? <> · <Link href={`/experiences/communities/${recap.community.slug}`} className="underline">{recap.community.name}</Link></> : null}</p>
        </div>
        {hasMenu && <button type="button" onClick={() => setMenu(true)} aria-label="Recap options" className="grid h-9 w-9 place-items-center rounded-full text-[#5d6474] hover:bg-[#f4efe6]" data-testid="recap-menu">⋯</button>}
      </header>
      {hidden && <p className="mx-3 mb-2 rounded-xl bg-[#f7f4ee] px-3 py-2 text-[0.78rem] font-semibold text-[#5d6474]" data-testid="recap-hidden">Hidden from members by a moderator.</p>}
      <Sheet open={menu} onClose={() => setMenu(false)} title="Recap options">
        {recap.canReport && !hidden && <SheetButton icon={ICONS.flag} onClick={() => { setMenu(false); setReporting(true); }}>Report this recap</SheetButton>}
        {canRestore && <SheetButton icon={ICONS.check} tone="brand" onClick={() => void restore()}>Put back</SheetButton>}
        {recap.canDelete && !hidden && <SheetButton icon={ICONS.trash} tone="danger" onClick={() => void remove()}>Remove</SheetButton>}
      </Sheet>
      <ReportSheet open={reporting} what="recap" onClose={() => setReporting(false)} onSubmit={async (reason) => setNote(await sendReport('RECAP', recap.id, reason, recap.activity.slug))} />

      {recap.media.length > 0 && (
        <div className="relative bg-black">
          <div ref={strip} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))} className="no-scrollbar flex aspect-[4/5] snap-x snap-mandatory overflow-x-auto">
            {recap.media.map((m, i) => (
              <div key={m.url} className="h-full w-full shrink-0 snap-center">
                {m.kind === 'VIDEO'
                  ? <video src={m.url} controls playsInline preload="metadata" className="h-full w-full object-contain" />
                  // eslint-disable-next-line @next/next/no-img-element
                  : <img src={m.url} alt="" loading={i === 0 ? 'eager' : 'lazy'} decoding="async" className="h-full w-full object-cover" />}
              </div>
            ))}
          </div>
          {recap.media.length > 1 && <span className="absolute right-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[0.7rem] font-semibold text-white">{index + 1}/{recap.media.length}</span>}
        </div>
      )}

      <div className="p-3">
        {showActivity && (
          <Link href={recap.activity.href} className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-[#f7f4ee] px-2.5 py-1 text-[0.74rem] font-bold text-[#111521]" data-testid="recap-activity">
            <span aria-hidden>📍</span><span className="truncate">{recap.activity.title}</span>
          </Link>
        )}
        {recap.caption ? <p className="whitespace-pre-line text-[0.9rem] leading-relaxed text-[#232838]">{recap.caption}</p> : null}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {REACTIONS.map((e) => (
            <button key={e} type="button" onClick={() => void react(e)} aria-pressed={mine.includes(e)} className={`inline-flex h-8 items-center gap-1 rounded-full border px-2.5 text-[0.8rem] ${mine.includes(e) ? 'border-[#111521] bg-[#111521]/5 font-bold' : 'border-[#e9e4da]'}`}>
              {e}{reactions[e] ? <span className="text-[0.72rem]">{reactions[e]}</span> : null}
            </button>
          ))}
          <button type="button" onClick={() => setOpenComments((v) => !v)} className="ml-auto inline-flex h-8 items-center rounded-full px-2 text-[0.8rem] font-semibold text-[#111521]" data-testid="recap-comments-toggle">💬 {commentCount}</button>
          <button type="button" onClick={() => void share()} className="inline-flex h-8 items-center rounded-full px-2 text-[0.8rem] font-semibold text-[#111521]">Share</button>
        </div>
        {note && <p className="mt-1 text-[0.74rem] text-[#5d6474]" role="status">{note}</p>}
        {openComments && <Comments recapId={recap.id} via={via(recap)} activitySlug={recap.activity.slug} onCount={setCommentCount} />}
      </div>
    </article>
  );
}

function Comments({ recapId, via, activitySlug, onCount }: { recapId: string; via: string; activitySlug: string; onCount: (n: number) => void }) {
  const { status } = useSession();
  const [list, setList] = useState<Comment[] | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void api.get<Comment[]>(`/recaps/${recapId}/comments${via}`).then(setList).catch(() => setList([])); }, [recapId, via]);
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true); setError(null);
    try {
      const c = await api.post<Comment | HeldPostReply>(`/recaps/${recapId}/comments${via}`, { body });
      setText('');
      // Held for a moderator: not shown in the list until it is approved.
      if (heldForReview(c)) return;
      setList((cur) => { const n = [...(cur ?? []), c]; onCount(n.length); return n; });
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Not sent. Try again.'); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    try { await api.delete(`/recaps/${recapId}/comments/${id}`); setList((cur) => { const n = (cur ?? []).filter((c) => c.id !== id); onCount(n.length); return n; }); } catch { /* left as is */ }
  };
  return (
    <div className="mt-2 border-t border-[#f7f4ee] pt-2" data-testid="recap-comments">
      {list === null ? <p className="text-[0.78rem] text-[#5d6474]">Loading…</p> : list.map((c) => (
        <p key={c.id} className="py-1 text-[0.84rem] text-[#232838]">
          <strong className="text-[#111521]">{c.author.username ? `@${c.author.username}` : c.author.name}</strong> {c.body}
          {c.canDelete && <button type="button" onClick={() => void remove(c.id)} className="ml-2 text-[0.7rem] text-danger underline">remove</button>}
          {c.canReport && <button type="button" onClick={() => setReporting(c.id)} className="ml-2 text-[0.7rem] text-[#5d6474] underline" data-testid="recap-comment-report">report</button>}
        </p>
      ))}
      {note && <p className="mt-1 text-[0.74rem] text-[#5d6474]" role="status">{note}</p>}
      <ReportSheet open={!!reporting} what="comment" onClose={() => setReporting(null)} onSubmit={async (reason) => setNote(await sendReport('RECAP_COMMENT', reporting!, reason, activitySlug))} />
      {status === 'authenticated' ? (
        <form className="mt-1.5 flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Add a comment" aria-label="Add a comment" className="h-9 min-w-0 flex-1 rounded-full border border-[#e9e4da] px-3 text-[0.85rem]" />
          <button type="submit" disabled={busy || !text.trim()} className="h-9 rounded-full bg-[#111521] px-3.5 text-[0.8rem] font-bold text-white disabled:opacity-50">Post</button>
        </form>
      ) : <Link href="/signin" className="mt-1 inline-block text-[0.8rem] font-bold text-[#111521] underline">Sign in to comment</Link>}
      {error && <p className="mt-1 text-[0.76rem] text-[#b42318]">{error}</p>}
    </div>
  );
}

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);

/**
 * "Share a recap" on an activity page. Shown only to people the server says
 * may post (approved participants, checked-in pass holders, the organiser).
 */
export function RecapComposer({ activityId, onPosted }: { activityId: string; onPosted?: (r: Recap) => void }) {
  const { status } = useSession();
  const [eligible, setEligible] = useState<{ canPost: boolean; attended: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const [media, setMedia] = useState<{ url: string; kind: 'IMAGE' | 'VIDEO' }[]>([]);
  const [uploading, setUploading] = useState(0);
  const [progress, setProgress] = useState(0);
  const [share, setShare] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());

  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ canPost: boolean; attended: boolean }>(`/recaps/eligibility/${activityId}`).then(setEligible).catch(() => setEligible(null));
  }, [status, activityId]);
  if (!eligible?.canPost) return null;

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    for (const file of Array.from(files).slice(0, 10 - media.length)) {
      const isVideo = file.type.startsWith('video/');
      if (isVideo && file.size > 50 * 1024 * 1024) { setError(`${file.name} is over 50MB. Trim it to a short clip.`); continue; }
      setUploading((n) => n + 1); setProgress(0);
      try {
        const up = await uploadFile('RECAP_MEDIA', file, setProgress);
        if (up.url) setMedia((m) => [...m, { url: up.url!, kind: isVideo ? 'VIDEO' : 'IMAGE' }]);
      } catch (e) { setError(e instanceof ApiError ? e.message : `${file.name} did not upload. Try again.`); }
      finally { setUploading((n) => n - 1); }
    }
  };
  const post = async () => {
    setBusy(true); setError(null);
    try {
      // The same key on a retry: the server keeps one recap, however many times this is sent.
      const r = await api.post<Recap | HeldPostReply>('/recaps', { activityId, caption, media, shareToCommunity: share, clientKey: key.current });
      key.current = newKey(); setCaption(''); setMedia([]); setOpen(false);
      // Held for a moderator: nothing is added to the feed until it is approved.
      if (heldForReview(r)) return;
      onPosted?.(r);
      window.dispatchEvent(new CustomEvent('recap:posted', { detail: r }));
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Not posted — check your connection and try again. Your recap is kept here.'); }
    finally { setBusy(false); }
  };

  if (!open) return <button type="button" onClick={() => setOpen(true)} className="h-11 w-full rounded-full bg-[#111521] text-sm font-bold text-white" data-testid="recap-start">📸 Share a recap</button>;
  return (
    <div className="rounded-2xl border border-[#e9e4da] bg-white p-3" data-testid="recap-composer">
      <textarea value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={1000} placeholder="How was it?" aria-label="Caption" className="min-h-20 w-full rounded-xl border border-[#e9e4da] p-2.5 text-[0.9rem]" />
      {media.length > 0 && (
        <ul className="mt-2 grid grid-cols-4 gap-1.5">
          {media.map((m) => (
            <li key={m.url} className="relative aspect-square overflow-hidden rounded-lg bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {m.kind === 'VIDEO' ? <video src={m.url} muted playsInline preload="metadata" className="h-full w-full object-cover" /> : <img src={m.url} alt="" className="h-full w-full object-cover" />}
              <button type="button" aria-label="Remove" onClick={() => setMedia((cur) => cur.filter((x) => x.url !== m.url))} className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-xs text-white">✕</button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="inline-flex h-9 cursor-pointer items-center rounded-full border border-[#e9e4da] px-3 text-[0.8rem] font-semibold text-[#111521]">
          + Photos / short videos
          <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" multiple className="sr-only" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} data-testid="recap-file" />
        </label>
        {uploading > 0 && <span className="text-[0.76rem] text-[#5d6474]" role="status">Uploading… {Math.round(progress * 100)}%</span>}
        <label className="flex items-center gap-1.5 text-[0.78rem] text-[#232838]"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Also show in the activity’s community</label>
      </div>
      {error && <p className="mt-2 text-[0.8rem] text-[#b42318]" role="alert">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => void post()} disabled={busy || uploading > 0 || !media.length} className="h-10 flex-1 rounded-full bg-[#111521] text-sm font-bold text-white disabled:opacity-50" data-testid="recap-post">{busy ? 'Posting…' : 'Post recap'}</button>
        <button type="button" onClick={() => setOpen(false)} className="h-10 rounded-full border border-[#e9e4da] px-4 text-sm font-semibold">Later</button>
      </div>
      {!eligible.attended && <p className="mt-2 text-[0.72rem] text-[#5d6474]">“Attended” appears on your recap once the organiser confirms you were there or your pass is checked in.</p>}
    </div>
  );
}

/** The activity page's recap area: the composer for those who may post, then the recaps. */
export function ActivityRecaps({ activityId, slug }: { activityId: string; slug: string }) {
  const [version, setVersion] = useState(0);
  return (
    <section className="mt-6" data-testid="activity-recaps">
      <h2 className="mb-2 text-lg font-extrabold">Recaps</h2>
      <div className="mb-3"><RecapComposer activityId={activityId} onPosted={() => setVersion((v) => v + 1)} /></div>
      <RecapFeed key={version} activity={slug} empty={<p className="text-sm text-[#5d6474]">No recaps yet. People who took part can share photos and short videos here.</p>} />
    </section>
  );
}
