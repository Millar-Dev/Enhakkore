'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { BnbCard, type BnbPlace } from './BnbUI';

/* ------------------------------ Wishlist heart ------------------------------ */

/** The member's saved items, loaded once and shared by every heart on the page. */
let savedCache: Set<string> | null = null;
let savedLoading: Promise<Set<string>> | null = null;
const listeners = new Set<() => void>();
function loadSaved() {
  if (savedCache) return Promise.resolve(savedCache);
  savedLoading ??= api.get<string[]>('/community/saved/ids').then((ids) => (savedCache = new Set(ids))).catch(() => (savedCache = new Set()));
  return savedLoading;
}

/** The pink heart on a picture: tap to add to (or remove from) the wishlist. */
export function WishHeart({ itemId, itemType = 'PLACE', size = 26, className = '' }: { itemId: string; itemType?: string; size?: number; className?: string }) {
  const { status } = useSession();
  const router = useRouter();
  const key = `${itemType}:${itemId}`;
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (status !== 'authenticated') return;
    const sync = () => setSaved(!!savedCache?.has(key));
    listeners.add(sync);
    void loadSaved().then(sync);
    return () => void listeners.delete(sync);
  }, [status, key]);
  return (
    <button
      type="button"
      aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
      aria-pressed={saved}
      onClick={async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (status !== 'authenticated') return router.push(`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        setSaved((v) => !v);
        try {
          const r = await api.post<{ saved: boolean }>('/community/saved', { itemType, itemId });
          const set = await loadSaved();
          if (r.saved) set.add(key); else set.delete(key);
          listeners.forEach((fn) => fn());
        } catch {
          setSaved((v) => !v);
        }
      }}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition active:scale-90 ${className}`}
    >
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden style={{ overflow: 'visible' }}>
        <path d="M16 28c7-4.733 14-10 14-17a6.98 6.98 0 0 0-7-7c-1.8 0-3.58.68-4.95 2.05L16 8.1l-2.05-2.05a6.98 6.98 0 0 0-9.9 0A6.98 6.98 0 0 0 2 11c0 7 7 12.267 14 17z" fill={saved ? '#FF385C' : 'rgba(0,0,0,.5)'} stroke="#fff" strokeWidth="2" />
      </svg>
    </button>
  );
}

/* ------------------------------ Endless scrolling ------------------------------ */

/**
 * Keeps loading more places as the visitor scrolls — no pages to click through.
 * `query` is the filter (section, category, city…) the list was opened with.
 */
export function InfiniteFeed({ initial, total, query, big = false }: { initial: BnbPlace[]; total: number; query: Record<string, string>; big?: boolean }) {
  const [items, setItems] = useState(initial);
  const [page, setPage] = useState(1);
  const [done, setDone] = useState(initial.length >= total);
  const [busy, setBusy] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useCallback(async () => {
    if (busy || done) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({ ...query, page: String(page + 1), pageSize: '24' });
      const response = await fetch(`${API_URL}/public/places?${params}`);
      const data = (await response.json()) as { items: BnbPlace[]; total: number };
      setItems((list) => {
        const seen = new Set(list.map((p) => p.id));
        return [...list, ...data.items.filter((p) => !seen.has(p.id))];
      });
      setPage((p) => p + 1);
      if (!data.items.length || items.length + data.items.length >= data.total) setDone(true);
    } catch {
      setDone(true);
    } finally {
      setBusy(false);
    }
  }, [busy, done, page, query, items.length]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void more(), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more]);
  return (
    <>
      <ul className={big ? 'grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4' : 'grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'}>
        {items.map((p) => <li key={p.id}><BnbCard place={p} heart={<WishHeart itemId={p.id} />} big={big} /></li>)}
      </ul>
      <div ref={sentinel} aria-hidden className="h-4" />
      {busy && <p className="py-6 text-center text-sm text-[#717171]">Loading more places…</p>}
      {done && items.length > 8 && <p className="py-8 text-center text-sm text-[#717171]">You’ve seen all {items.length} places here.</p>}
    </>
  );
}

/* ------------------------------ Photo carousel ------------------------------ */

/** Swipe through every photo, with the counter, back, share and save over the picture. */
export function PhotoCarousel({ photos, title, placeId, backHref = '/explore' }: { photos: string[]; title: string; placeId: string; backHref?: string }) {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const go = (to: number) => {
    const el = strip.current;
    if (!el) return;
    const next = Math.max(0, Math.min(photos.length - 1, to));
    el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };
  return (
    <div className="relative bg-[#f7f7f7]">
      <div ref={strip} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))} className="no-scrollbar flex h-[42svh] min-h-[16rem] snap-x snap-mandatory overflow-x-auto md:h-[60vh] md:rounded-2xl">
        {photos.map((src, i) => (
          <div key={src + i} className="relative h-full w-full shrink-0 snap-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={i === 0 ? title : ''} loading={i === 0 ? 'eager' : 'lazy'} className="h-full w-full object-cover" />
          </div>
        ))}
      </div>
      <Link href={backHref} aria-label="Back" className="absolute left-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#222] shadow-md">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
      </Link>
      <div className="absolute right-4 top-4 flex gap-2">
        <button type="button" aria-label="Share" onClick={() => { const url = window.location.href; if (navigator.share) void navigator.share({ title, url }).catch(() => undefined); else void navigator.clipboard?.writeText(url); }} className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#222] shadow-md">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>
        </button>
        <span className="rounded-full bg-white shadow-md"><WishHeart itemId={placeId} size={20} /></span>
      </div>
      {photos.length > 1 && (
        <>
          <span className="absolute bottom-10 right-4 rounded-md bg-black/60 px-2.5 py-1 text-xs font-semibold text-white md:bottom-4">{index + 1} / {photos.length}</span>
          <button type="button" aria-label="Previous photo" onClick={() => go(index - 1)} disabled={index === 0} className="absolute left-4 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#222] shadow disabled:opacity-0 md:inline-flex">‹</button>
          <button type="button" aria-label="Next photo" onClick={() => go(index + 1)} disabled={index === photos.length - 1} className="absolute right-4 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-[#222] shadow disabled:opacity-0 md:inline-flex">›</button>
        </>
      )}
    </div>
  );
}
