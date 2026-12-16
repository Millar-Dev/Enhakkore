'use client';

import Link from 'next/link';
import { BackLink } from '@/components/ui/BackLink';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { BnbCard, BnbRow, type BnbPlace } from './BnbUI';

/* ------------------------------ Wishlists ------------------------------ */

interface Wishlist { id: string; name: string; count: number; cover: string | null }
interface SaveTarget { itemType: string; itemId: string; image?: string | null }

/**
 * The member's saved items (item → wishlist), loaded once and shared by every
 * heart on the page, plus the one sheet and toast those hearts open.
 */
let savedCache: Map<string, string | null> | null = null;
let savedLoading: Promise<Map<string, string | null>> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());
function loadSaved() {
  if (savedCache) return Promise.resolve(savedCache);
  savedLoading ??= api
    .get<{ itemType: string; itemId: string; wishlistId: string | null }[]>('/community/saved')
    .then((rows) => (savedCache = new Map(rows.map((r) => [`${r.itemType}:${r.itemId}`, r.wishlistId]))))
    .catch(() => (savedCache = new Map()));
  return savedLoading;
}

type HostEvent = { kind: 'sheet'; target: SaveTarget } | { kind: 'toast'; text: string; target?: SaveTarget; change?: boolean };
let host: ((e: HostEvent) => void) | null = null;

/** The pink heart on a picture. First save opens "Save to wishlist"; later saves go to the last list, with "Change". */
export function WishHeart({ itemId, itemType = 'PLACE', image, size = 26, className = '' }: { itemId: string; itemType?: string; image?: string | null; size?: number; className?: string }) {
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
        const was = saved;
        setSaved(!was);
        try {
          const r = await api.post<{ saved: boolean; wishlist?: { id: string; name: string } | null }>('/community/saved', { itemType, itemId });
          const map = await loadSaved();
          const target = { itemType, itemId, image };
          if (r.saved) {
            map.set(key, r.wishlist?.id ?? null);
            if (!r.wishlist) host?.({ kind: 'sheet', target }); // no wishlist yet: choose or create one
            else host?.({ kind: 'toast', text: `Saved to ${r.wishlist.name}`, target, change: true });
          } else {
            map.delete(key);
            host?.({ kind: 'toast', text: 'Removed from your wishlist' });
          }
          notify();
        } catch {
          setSaved(was);
        }
      }}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition active:scale-90 ${className}`}
    >
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden style={{ overflow: 'visible' }}>
        <path d="M16 28c7-4.733 14-10 14-17a6.98 6.98 0 0 0-7-7c-1.8 0-3.58.68-4.95 2.05L16 8.1l-2.05-2.05a6.98 6.98 0 0 0-9.9 0A6.98 6.98 0 0 0 2 11c0 7 7 12.267 14 17z" fill={saved ? '#b38a52' : 'rgba(0,0,0,.5)'} stroke="#fff" strokeWidth="2" />
      </svg>
    </button>
  );
}

/**
 * Mounted once per page: the "Save to wishlist" sheet (pick a list, or create
 * one — it saves straight away) and the "Saved to … · Change" toast.
 */
export function WishlistHost() {
  const [sheet, setSheet] = useState<SaveTarget | null>(null);
  const [toast, setToast] = useState<{ text: string; target?: SaveTarget; change?: boolean } | null>(null);
  const [lists, setLists] = useState<Wishlist[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((t: { text: string; target?: SaveTarget; change?: boolean }) => {
    setToast(t);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 5000);
  }, []);
  useEffect(() => {
    host = (e) => {
      if (e.kind === 'toast') return show(e);
      setToast(null);
      setSheet(e.target);
      setCreating(false);
      setName('');
      setError('');
      setLists(null);
      void api.get<{ items: Wishlist[] }>('/community/wishlists').then((r) => { setLists(r.items); if (!r.items.length) setCreating(true); }).catch(() => setLists([]));
    };
    return () => { host = null; };
  }, [show]);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  const choose = async (list: Wishlist) => {
    if (!sheet || busy) return;
    setBusy(true);
    try {
      await api.post('/community/saved', { itemType: sheet.itemType, itemId: sheet.itemId, wishlistId: list.id });
      (await loadSaved()).set(`${sheet.itemType}:${sheet.itemId}`, list.id);
      notify();
      show({ text: `Saved to ${list.name}`, target: sheet, change: true });
      setSheet(null);
    } catch (e) {
      setError((e as Error).message || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const create = async () => {
    if (!sheet || busy || !name.trim()) return;
    setBusy(true);
    try {
      const r = await api.post<{ wishlist: { id: string; name: string } }>('/community/wishlists', { name: name.trim(), itemType: sheet.itemType, itemId: sheet.itemId });
      (await loadSaved()).set(`${sheet.itemType}:${sheet.itemId}`, r.wishlist.id);
      notify();
      show({ text: `Saved to ${r.wishlist.name}`, target: sheet, change: true });
      setSheet(null);
    } catch (e) {
      setError((e as Error).message || 'Could not create the wishlist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-[70] flex justify-center px-4 md:bottom-8">
          <div className="flex w-full max-w-sm items-center gap-3 rounded-xl bg-ds-surface-raised p-2.5 pr-4 text-ds-ink shadow-[0_8px_28px_rgba(0,0,0,0.28)]">
            {toast.target?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={toast.target.image} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
            ) : null}
            <p className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">{toast.text}</p>
            {toast.change && toast.target && (
              <button type="button" onClick={() => host?.({ kind: 'sheet', target: toast.target! })} className="min-h-11 shrink-0 px-1 text-[0.9375rem] font-semibold underline underline-offset-2">Change</button>
            )}
          </div>
        </div>
      )}
      {sheet && (
        <div className="bnb fixed inset-0 z-[80] flex items-end justify-center bg-black/50 md:items-center" onClick={() => setSheet(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="wish-title" onClick={(e) => e.stopPropagation()} className="flex max-h-[88svh] w-full flex-col rounded-t-3xl bg-ds-surface-raised text-ds-ink shadow-2xl md:max-w-[34rem] md:rounded-3xl">
            <div className="relative flex h-16 shrink-0 items-center justify-center border-b border-ds-line px-14">
              <button type="button" aria-label={creating && lists?.length ? 'Back' : 'Close'} onClick={() => (creating && lists?.length ? setCreating(false) : setSheet(null))} className="absolute left-3 inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-ds-line">
                {creating && lists?.length ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                )}
              </button>
              <h2 id="wish-title" className="text-base font-semibold">{creating ? 'Create wishlist' : 'Save to wishlist'}</h2>
            </div>
            {creating ? (
              <form className="flex flex-1 flex-col p-6" onSubmit={(e) => { e.preventDefault(); void create(); }}>
                <label className="block rounded-xl border-2 border-ds-ink px-3 pb-2 pt-1.5">
                  <span className="block text-xs text-ds-ink-muted">Name</span>
                  <input autoFocus value={name} maxLength={50} onChange={(e) => setName(e.target.value)} className="w-full bg-transparent text-base outline-none" />
                </label>
                <p className="mt-2 text-xs text-ds-ink-muted">{name.length}/50 characters</p>
                {error && <p className="mt-2 text-sm text-ds-danger">{error}</p>}
                <div className="mt-auto flex items-center justify-between gap-3 border-t border-ds-line pt-4">
                  <button type="button" onClick={() => setName('')} className="min-h-11 px-2 text-[0.9375rem] font-semibold underline">Clear</button>
                  <button type="submit" disabled={!name.trim() || busy} className="min-h-12 rounded-lg bg-ds-primary px-6 text-[0.9375rem] font-semibold text-ds-primary-ink disabled:bg-ds-surface-sunken">{busy ? 'Creating…' : 'Create'}</button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-6">
                  {lists === null ? (
                    <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <li key={i} className="aspect-square animate-pulse rounded-xl bg-ds-surface-sunken" />)}</ul>
                  ) : (
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
                      {lists.map((list) => (
                        <li key={list.id}>
                          <button type="button" disabled={busy} onClick={() => void choose(list)} className="group block w-full text-left">
                            <span className="block aspect-square overflow-hidden rounded-xl bg-ds-surface-sunken shadow-[0_2px_10px_rgba(0,0,0,0.12)]">
                              {list.cover ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={list.cover} alt="" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                              ) : null}
                            </span>
                            <span className="mt-2 block truncate text-[0.9375rem] font-semibold">{list.name}</span>
                            <span className="block text-sm text-ds-ink-muted">{list.count} saved</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {error && <p className="mt-3 text-sm text-ds-danger">{error}</p>}
                </div>
                <div className="shrink-0 border-t border-ds-line p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:pb-4">
                  <button type="button" onClick={() => { setCreating(true); setError(''); }} className="min-h-12 w-full rounded-lg bg-ds-primary text-[0.9375rem] font-semibold text-ds-primary-ink">Create wishlist</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------ Recently viewed & for you ------------------------------ */

const RECENT_KEY = 'enh.recentPlaces';
type Recent = BnbPlace & { viewedAt: number };
export function readRecent(): Recent[] {
  try {
    const rows = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[];
    return Array.isArray(rows) ? rows.filter((r) => r && r.id && r.slug) : [];
  } catch {
    return [];
  }
}

/** On a listing: remembers it (in this browser only) for "Recently viewed" and "Because you viewed". */
export function RememberView({ place }: { place: BnbPlace }) {
  useEffect(() => {
    if (!place.coverImage) return;
    try {
      const keep: Recent = { id: place.id, slug: place.slug, name: place.name, coverImage: place.coverImage, category: place.category ?? null, city: place.city ? { name: place.city.name } : null, infoSource: place.infoSource, isDemo: place.isDemo, viewedAt: Date.now() };
      localStorage.setItem(RECENT_KEY, JSON.stringify([keep, ...readRecent().filter((r) => r.id !== place.id)].slice(0, 24)));
    } catch {
      /* storage blocked: nothing to remember */
    }
  }, [place]);
  return null;
}

/**
 * The rows that follow what this visitor opened: "Recently viewed" and
 * "Because you viewed …" (more of the same subcategory). In a category, only
 * that category's places count.
 */
export function PersonalRows({ section, rowItemClass }: { section?: string; rowItemClass: string }) {
  const [recent, setRecent] = useState<Recent[]>([]);
  const [similar, setSimilar] = useState<{ basis: Recent; items: BnbPlace[] } | null>(null);
  useEffect(() => {
    const rows = readRecent().filter((r) => !section || r.category?.group === section || r.category?.section === section);
    setRecent(rows);
    const basis = rows.find((r) => r.category?.slug);
    if (!basis?.category) return;
    const seen = new Set(rows.map((r) => r.id));
    const params = new URLSearchParams({ category: basis.category.slug, pageSize: '16', sort: 'recent' });
    fetch(`${API_URL}/public/places?${params}`)
      .then((r) => r.json() as Promise<{ items: BnbPlace[] }>)
      .then((d) => {
        const items = d.items.filter((p) => !seen.has(p.id)).slice(0, 10);
        if (items.length >= 2) setSimilar({ basis, items });
      })
      .catch(() => undefined);
  }, [section]);
  return (
    <>
      {recent.length > 0 && (
        <BnbRow title="Recently viewed">
          {recent.slice(0, 10).map((p) => <li key={p.id} className={rowItemClass}><BnbCard place={p} heart={<WishHeart itemId={p.id} image={p.coverImage} />} /></li>)}
        </BnbRow>
      )}
      {similar && (
        <BnbRow title={`Because you viewed ${similar.basis.name ?? 'a place'}`} href={`/explore?${similar.basis.category?.group ? `section=${similar.basis.category.group}&` : ''}category=${similar.basis.category!.slug}`}>
          {similar.items.map((p) => <li key={p.id} className={rowItemClass}><BnbCard place={p} heart={<WishHeart itemId={p.id} image={p.coverImage} />} /></li>)}
        </BnbRow>
      )}
    </>
  );
}

/** Keeps the chosen chip in view when the chip row scrolls sideways. */
export function ChipRow({ label, className, children }: { label: string; className: string; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>('[aria-current="page"]');
    on?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, []);
  return <nav ref={ref} aria-label={label} className={className}>{children}</nav>;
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
        {items.map((p) => <li key={p.id}><BnbCard place={p} heart={<WishHeart itemId={p.id} image={p.coverImage} />} big={big} /></li>)}
      </ul>
      <div ref={sentinel} aria-hidden className="h-4" />
      {busy && <p className="py-6 text-center text-sm text-ds-ink-muted">Loading more places…</p>}
      {done && items.length > 8 && <p className="py-8 text-center text-sm text-ds-ink-muted">You’ve seen all {items.length} places here.</p>}
    </>
  );
}

/* ------------------------------ Photo carousel ------------------------------ */

/** Swipe through every photo, with the counter, back, share and save over the picture. */
export function PhotoCarousel({ photos, title, placeId, backHref = '/experiences' }: { photos: string[]; title: string; placeId: string; backHref?: string }) {
  const [index, setIndex] = useState(0);
  const strip = useRef<HTMLDivElement>(null);
  const go = (to: number) => {
    const el = strip.current;
    if (!el) return;
    const next = Math.max(0, Math.min(photos.length - 1, to));
    el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };
  return (
    <div className="relative bg-ds-surface-sunken">
      <div ref={strip} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))} className="no-scrollbar flex h-[42svh] min-h-[16rem] snap-x snap-mandatory overflow-x-auto md:h-[60vh] md:rounded-2xl">
        {photos.map((src, i) => (
          <div key={src + i} className="relative h-full w-full shrink-0 snap-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={i === 0 ? title : ''} loading={i === 0 ? 'eager' : 'lazy'} className="h-full w-full object-cover" />
          </div>
        ))}
      </div>
      <BackLink fallback={backHref} className="absolute left-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full bg-ds-surface-raised text-ds-ink shadow-md">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
      </BackLink>
      <div className="absolute right-4 top-4 flex gap-2">
        <button type="button" aria-label="Share" onClick={() => { const url = window.location.href; if (navigator.share) void navigator.share({ title, url }).catch(() => undefined); else void navigator.clipboard?.writeText(url); }} className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-ds-surface-raised text-ds-ink shadow-md">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></svg>
        </button>
        <span className="rounded-full bg-ds-surface-raised shadow-md"><WishHeart itemId={placeId} size={20} /></span>
      </div>
      {photos.length > 1 && (
        <>
          <span className="absolute bottom-10 right-4 rounded-md bg-black/60 px-2.5 py-1 text-xs font-semibold text-white md:bottom-4">{index + 1} / {photos.length}</span>
          <button type="button" aria-label="Previous photo" onClick={() => go(index - 1)} disabled={index === 0} className="absolute left-4 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-ds-surface-raised/90 text-ds-ink shadow disabled:opacity-0 md:inline-flex">‹</button>
          <button type="button" aria-label="Next photo" onClick={() => go(index + 1)} disabled={index === photos.length - 1} className="absolute right-4 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-ds-surface-raised/90 text-ds-ink shadow disabled:opacity-0 md:inline-flex">›</button>
        </>
      )}
    </div>
  );
}
