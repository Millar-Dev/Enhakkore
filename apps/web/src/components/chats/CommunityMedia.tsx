'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { uploadFile } from '@/lib/upload';

interface MediaItem {
  id: string;
  messageId: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string;
  caption: string;
  createdAt: string;
  author: { id: string; name: string; username: string | null; avatarUrl: string | null };
}
interface MediaPage { chatId: string | null; canPost: boolean; items: MediaItem[]; next: string | null }

const when = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const looksLikeFileName = (s: string) => /\.(jpe?g|png|webp|heic|heif|gif|avif|mp4|webm|mov)$/i.test(s.trim());

/**
 * A community's Media: a grid of every photo and video its members posted
 * in the community chat. Members can add photos here; they are posted to
 * the chat too (with the same safety checks) and stay in this grid.
 */
export function CommunityMedia({ slug, signedIn, member, kindLabel }: { slug: string; signedIn: boolean; member: boolean; kindLabel: string }) {
  const [page, setPage] = useState<MediaPage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [caption, setCaption] = useState('');
  const [picked, setPicked] = useState<File[]>([]);
  const [more, setMore] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => picked.map((f) => URL.createObjectURL(f)), [picked]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const load = useCallback(async () => {
    setError('');
    try { setPage(await api.get<MediaPage>(`/community/xp/communities/${slug}/media`)); } catch (e) { setPage({ chatId: null, canPost: false, items: [], next: null }); setError(e instanceof ApiError ? e.message : 'Could not load the photos.'); }
  }, [slug]);
  useEffect(() => { if (signedIn && member) void load(); }, [signedIn, member, load]);

  async function loadMore() {
    if (!page?.next) return;
    setMore(true);
    try {
      const next = await api.get<MediaPage>(`/community/xp/communities/${slug}/media?before=${encodeURIComponent(page.next)}`);
      setPage({ ...next, items: [...page.items, ...next.items.filter((i) => !page.items.some((p) => p.id === i.id))] });
    } catch { /* keep what we have */ } finally { setMore(false); }
  }

  async function share() {
    if (!page?.chatId || !picked.length) return;
    setError('');
    try {
      const urls: string[] = [];
      for (let i = 0; i < picked.length; i++) {
        setBusy(`Uploading ${i + 1} of ${picked.length}…`);
        const stored = await uploadFile('CHAT_MEDIA', picked[i]);
        if (stored.url) urls.push(stored.url);
      }
      if (!urls.length) throw new Error('upload');
      setBusy('Sharing…');
      await api.post(`/experience-chats/${page.chatId}/messages`, { body: caption.trim() || (urls.length === 1 ? 'Photo' : `${urls.length} photos`), kind: 'IMAGE', attachments: urls });
      setPicked([]);
      setCaption('');
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The photo could not be shared. Try again.');
    } finally { setBusy(null); }
  }

  if (!signedIn) return <p className="py-8 text-center text-sm text-ds-ink-muted"><Link href={`/signin?next=/chats/c/${slug}`} className="font-bold text-ds-primary-strong underline">Sign in</Link> to see the photos shared in this {kindLabel.toLowerCase()}.</p>;
  if (!member) return <p className="py-8 text-center text-sm text-ds-ink-muted">Join the {kindLabel.toLowerCase()} to see and share its photos.</p>;
  if (!page) return <div className="mt-3 grid grid-cols-3 gap-1">{Array.from({ length: 9 }, (_, i) => <div key={i} className="aspect-square animate-pulse rounded-lg bg-ds-surface-sunken" />)}</div>;

  const items = page.items;
  const shown = open === null ? null : items[open];

  return (
    <div className="mt-3">
      {page.canPost && page.chatId && (
        <div className="mb-3 rounded-ds-md border border-dashed border-ds-line-strong bg-ds-surface-raised p-3">
          <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => { setPicked(Array.from(e.target.files ?? []).slice(0, 6)); e.target.value = ''; }} />
          {!picked.length ? (
            <button type="button" onClick={() => input.current?.click()} className="flex min-h-12 w-full items-center gap-3 text-left">
              <span aria-hidden className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ds-primary text-ds-primary-ink">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="15" rx="3" /><circle cx="9" cy="11" r="2" /><path d="m21 17-5-5-8 8M19 2v5M16.5 4.5h5" /></svg>
              </span>
              <span className="min-w-0 flex-1"><span className="block font-bold text-ds-primary-strong">Add photos</span><span className="block text-[0.8125rem] leading-snug text-ds-ink-muted">Up to 6 at a time. Everyone in the {kindLabel.toLowerCase()} can see them.</span></span>
            </button>
          ) : (
            <div>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {previews.map((u, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={u} src={u} alt={`Selected photo ${i + 1}`} className="h-20 w-20 shrink-0 rounded-xl object-cover" />
                ))}
              </div>
              <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} placeholder="Add a caption (optional)" aria-label="Caption" className="h-11 w-full rounded-full bg-ds-surface-raised px-4 text-sm outline-none ring-1 ring-ds-line" />
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => void share()} className="inline-flex h-10 flex-1 items-center justify-center rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink disabled:opacity-70">{busy ?? `Share ${picked.length === 1 ? 'photo' : `${picked.length} photos`}`}</button>
                <button type="button" disabled={!!busy} onClick={() => { setPicked([]); setCaption(''); }} className="inline-flex h-10 items-center rounded-full bg-ds-surface-raised px-4 text-sm font-bold text-ds-ink-muted ring-1 ring-ds-line">Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mb-2 rounded-xl bg-ds-danger-soft px-3 py-2 text-sm font-semibold text-ds-danger">{error}</p>}
      {!items.length ? (
        <p className="py-8 text-center text-sm text-ds-ink-muted">No photos yet. {page.canPost ? 'Be the first to share one.' : ''}</p>
      ) : (
        <>
          <p className="px-1 pb-2 text-[0.8125rem] font-semibold text-ds-ink-muted">{items.length}{page.next ? '+' : ''} {items.length === 1 ? 'item' : 'items'} shared</p>
          <ul className="grid grid-cols-3 gap-1 sm:grid-cols-4">
            {items.map((m, i) => (
              <li key={m.id}>
                <button type="button" onClick={() => setOpen(i)} aria-label={`Open ${m.kind === 'VIDEO' ? 'video' : 'photo'} from ${m.author.name}`} className="relative block aspect-square w-full overflow-hidden rounded-lg bg-ds-surface-sunken">
                  {m.kind === 'VIDEO' ? (
                    <>
                      <video src={`${m.url}#t=0.1`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
                      <span aria-hidden className="absolute inset-0 flex items-center justify-center"><span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white">▶</span></span>
                    </>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.url} alt={looksLikeFileName(m.caption) ? '' : m.caption} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 hover:scale-105" />
                  )}
                </button>
              </li>
            ))}
          </ul>
          {page.next && <button type="button" disabled={more} onClick={() => void loadMore()} className="mx-auto mt-3 flex h-10 items-center rounded-full bg-ds-surface-sunken px-5 text-sm font-bold text-ds-ink">{more ? 'Loading…' : 'Show more'}</button>}
        </>
      )}

      {shown && (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-[80] flex flex-col bg-black/95 text-white" onClick={() => setOpen(null)}>
          <div className="flex items-center gap-3 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+0.75rem)]" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-2xl">×</button>
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{shown.author.username ? `@${shown.author.username}` : shown.author.name}</p>
              <p className="text-[0.8125rem] text-white/70">{when(shown.createdAt)}</p>
            </div>
            <a href={shown.url} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center rounded-full bg-white/10 px-4 text-sm font-bold">Open</a>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-2" onClick={(e) => e.stopPropagation()}>
            {open! > 0 && <button type="button" aria-label="Previous" onClick={() => setOpen(open! - 1)} className="absolute left-2 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-2xl">‹</button>}
            {shown.kind === 'VIDEO' ? <video src={shown.url} controls autoPlay playsInline className="max-h-full max-w-full" /> : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown.url} alt={looksLikeFileName(shown.caption) ? '' : shown.caption} className="max-h-full max-w-full object-contain" />
            )}
            {open! < items.length - 1 && <button type="button" aria-label="Next" onClick={() => setOpen(open! + 1)} className="absolute right-2 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-2xl">›</button>}
          </div>
          {!looksLikeFileName(shown.caption) && !/^(Photo|\d+ photos)$/.test(shown.caption) && <p className="px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3 text-center text-sm text-white/90" onClick={(e) => e.stopPropagation()}>{shown.caption}</p>}
        </div>
      )}
    </div>
  );
}
