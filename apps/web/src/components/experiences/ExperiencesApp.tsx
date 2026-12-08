'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { Select } from '@/components/ui/Select';
import { COUNTRY_KEY, flag, readCountry } from '@/components/explore/ExploreApp';

/**
 * Experiences: a curated showcase of places — restaurants, stays, venues and
 * attractions — with the places Enhakkore genuinely visited and its latest
 * videos. No booking, no maps; every label comes from the record itself.
 */

const SECTIONS = [
  { key: 'FOOD', label: 'Restaurants & Cuisine', icon: '🍽️', caption: 'Street food to fine dining', tint: 'from-[#7a2e12] to-[#d9822b]', accent: '#ff6b3d' },
  { key: 'STAYS', label: 'Hotels & Stays', icon: '🛏️', caption: 'Lodges, resorts, pools and rooms', tint: 'from-[#0b1f3a] to-[#3a6ea5]', accent: '#22b8f0' },
  { key: 'VENUES', label: 'Venues & Spaces', icon: '🏛️', caption: 'Gardens, halls and event spaces', tint: 'from-[#3b1d5c] to-[#9b5fc0]', accent: '#b26bff' },
  { key: 'ATTRACTIONS', label: 'Places & Attractions', icon: '🗺️', caption: 'Beaches, parks and landmarks', tint: 'from-[#0f4a3c] to-[#4fa37f]', accent: '#19c58a' },
] as const;

interface PlaceCard { id: string; slug: string; name: string; summary: string | null; image: string | null; href: string; category: string | null; where: string; sponsored: boolean; submittedByBusiness: boolean; visitedAt: string | null }
interface VideoCard { url: string; title: string; poster: string | null; addedAt: string; place: { slug: string; name: string; href: string; where: string; sponsored: boolean } }
interface Banner { key: string; stock?: { url: string; credit: string; source: string | null } | null; image: string | null; video: { url: string; poster: string | null; place: string; href: string } | null; credit: { name: string; href: string; where: string; visited: boolean; sponsored: boolean } | null }
interface Showcase { country: string | null; sections: { key: string; count: number }[]; visits: PlaceCard[]; featured?: PlaceCard[]; banners?: Banner[]; videos: VideoCard[] }
interface PlaceRow { id: string; slug: string; name: string; summary?: string | null; coverImage?: string | null; sponsored?: boolean; infoSource?: string; visitedAt?: string | null; area?: string | null; category?: { name: string } | null; city?: { name: string } | null; country?: { name: string } | null }
interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

const PAGE = 24;

function toCard(p: PlaceRow): PlaceCard {
  return {
    id: p.id, slug: p.slug, name: p.name, summary: p.summary ?? null, image: p.coverImage ?? null, href: `/experiences/places/${p.slug}`,
    category: p.category?.name ?? null, where: [p.area, p.city?.name, p.country?.name].filter(Boolean).join(', '),
    sponsored: !!p.sponsored, submittedByBusiness: p.infoSource === 'BUSINESS_SUBMITTED', visitedAt: p.visitedAt ?? null,
  };
}

const ytThumb = (url: string) => { const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/.exec(url); return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null; };

export function ExperiencesApp() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const section = SECTIONS.find((s) => s.key === (params.get('section') ?? '').toUpperCase())?.key ?? '';
  const q = params.get('q') ?? '';
  const [country, setCountryState] = useState<string | null>(params.has('country') ? (params.get('country') ?? '').toUpperCase() : null);
  useEffect(() => { if (country === null) setCountryState(readCountry()); }, [country]);
  const effectiveCountry = country === 'ALL' ? '' : country;
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => { void api.get<{ code: string; name: string }[]>('/public/countries').then((r) => setCountries(r.map((c) => ({ code: c.code, name: c.name })))).catch(() => undefined); }, []);

  const [show, setShow] = useState<Showcase | null>(null);
  const [items, setItems] = useState<PlaceCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };
  const chooseCountry = (code: string) => {
    try { localStorage.setItem(COUNTRY_KEY, code || 'ALL'); } catch { /* private mode */ }
    setCountryState(code || 'ALL');
    set({ country: code || 'ALL' });
  };

  useEffect(() => {
    if (effectiveCountry === null) return;
    let live = true;
    setError(null);
    const c: Record<string, string> = effectiveCountry ? { country: effectiveCountry } : {};
    void api.get<Showcase>(`/public/xp/showcase?${new URLSearchParams(c)}`).then((r) => live && setShow(r)).catch(() => live && setShow({ country: null, sections: [], visits: [], videos: [] }));
    setItems(null);
    setPage(1);
    void api.get<Paged<PlaceRow>>(`/public/places?${new URLSearchParams({ ...c, ...(section ? { section } : {}), ...(q ? { q } : {}), pageSize: String(PAGE), page: '1', sort: 'recent' })}`)
      .then((r) => { if (!live) return; setItems(r.items.map(toCard)); setTotal(r.total); })
      .catch(() => { if (live) { setItems([]); setError('Could not load places. Check your connection and try again.'); } });
    return () => { live = false; };
  }, [effectiveCountry, section, q]);

  const more = () => {
    const next = page + 1;
    const c: Record<string, string> = effectiveCountry ? { country: effectiveCountry } : {};
    void api.get<Paged<PlaceRow>>(`/public/places?${new URLSearchParams({ ...c, ...(section ? { section } : {}), ...(q ? { q } : {}), pageSize: String(PAGE), page: String(next), sort: 'recent' })}`)
      .then((r) => { setItems((cur) => [...(cur ?? []), ...r.items.map(toCard)]); setPage(next); }).catch(() => undefined);
  };

  const countryName = effectiveCountry ? countries.find((c) => c.code === effectiveCountry)?.name ?? effectiveCountry : 'All countries';
  const count = (key: string) => show?.sections.find((s) => s.key === key)?.count;
  const allCount = show ? show.sections.reduce((n, s) => n + s.count, 0) : undefined;
  const browsing = !section && !q;
  const featuredIds = new Set((show?.featured ?? []).map((p) => p.id));
  const recent = (show?.visits ?? []).filter((p) => !featuredIds.has(p.id));

  return (
    <div className="mx-auto max-w-5xl px-4 pb-10 pt-3" data-testid="experiences">
      <div className="flex items-center justify-between gap-3">
        {/* The page title is the bar above (one heading, no logos). */}
        <p className="min-w-0 text-[0.84rem] leading-snug text-[#5b6577]">Places to eat, stay, gather and see — and where we’ve been.</p>
        <label className="shrink-0" aria-label="Country">
          <Select value={effectiveCountry ?? ''} onChange={(e) => chooseCountry(e.target.value)} searchAt={1} data-testid="xp-country" className="h-9 max-w-[11rem] rounded-full border border-[#d8dde6] bg-white pl-3 pr-8 text-[0.8rem] font-semibold text-[#0b1f3a]">
            <option value="">🌍 All countries</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}
          </Select>
        </label>
      </div>

      <form className="mt-3" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || null }); }}>
        <label className="relative block">
          <span className="sr-only">Search places</span>
          <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8a93a3]" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search" placeholder="Search restaurants, hotels, venues, places" data-testid="xp-search" className="h-11 w-full rounded-full border border-[#d8dde6] bg-white pl-9 pr-3 text-[0.9rem] text-[#0b1f3a] outline-none focus:border-[#0b1f3a]" />
        </label>
      </form>

      <div className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4" role="tablist" aria-label="Categories">
        {[{ key: '', label: 'All', icon: '' }, ...SECTIONS].map((s) => {
          const n = s.key ? count(s.key) : allCount;
          const on = section === s.key;
          return (
            <button key={s.key || 'all'} type="button" role="tab" aria-selected={on} data-testid={`xp-chip-${s.key || 'all'}`} onClick={() => set({ section: s.key || null })} className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[0.78rem] font-semibold ${on ? 'border-transparent bg-gradient-to-r from-[#ff3d7f] to-[#ff8a3d] text-white shadow-sm' : 'border-[#d8dde6] bg-white text-[#0b1f3a]'}`}>
              {s.icon ? <span aria-hidden>{s.icon}</span> : null}{s.label}{n !== undefined ? <span className={on ? 'text-white/85' : 'text-[#8a93a3]'}>{n}</span> : null}
            </button>
          );
        })}
      </div>

      {/* Category banners: a swipeable row on the main view, the chosen category's own banner once one is picked. */}
      {!q && (section ? (() => {
        const sec = SECTIONS.find((s) => s.key === section)!;
        return (
          <section className="mt-4" aria-label={sec.label} data-testid="xp-banners">
            <CategoryBanner section={sec} banner={show?.banners?.find((b) => b.key === sec.key) ?? null} loading={!show} count={count(sec.key)} eager wide />
          </section>
        );
      })() : (
        <section className="no-scrollbar -mx-4 mt-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 pb-1" aria-label="Categories" data-testid="xp-banners">
          {SECTIONS.map((sec, i) => (
            <div key={sec.key} className="w-[78%] max-w-[20rem] shrink-0 snap-center sm:w-[46%] md:w-[24%]">
              <CategoryBanner section={sec} banner={show?.banners?.find((b) => b.key === sec.key) ?? null} loading={!show} count={count(sec.key)} eager={i < 2} onOpen={() => set({ section: sec.key })} />
            </div>
          ))}
        </section>
      ))}

      {browsing && show && (show.featured?.length ?? 0) > 0 && (
        <section className="mt-6" data-testid="xp-featured">
          <h2 className="text-[1.05rem] font-extrabold text-[#0b1f3a]">Featured Enhakkore Visits</h2>
          <p className="text-[0.75rem] text-[#5b6577]">Places our team has been to and recommends.</p>
          <div className="no-scrollbar -mx-4 mt-2 flex snap-x gap-3 overflow-x-auto px-4">
            {show.featured!.map((p) => <div key={p.id} className="w-[15rem] shrink-0 snap-start"><Tile place={p} wide /></div>)}
          </div>
        </section>
      )}

      {browsing && show && show.videos.length > 0 && (
        <section className="mt-6" data-testid="xp-videos">
          <h2 className="text-[1.05rem] font-extrabold text-[#0b1f3a]">Latest vlogs & videos</h2>
          <div className="no-scrollbar -mx-4 mt-2 flex snap-x gap-3 overflow-x-auto px-4">
            {show.videos.map((v) => {
              const poster = v.poster || ytThumb(v.url);
              return (
                <Link key={v.url} href={`${v.place.href}?tab=media`} className="block w-[13rem] shrink-0 snap-start" data-testid="xp-video">
                  <div className="relative aspect-[9/12] overflow-hidden rounded-xl bg-[#0b1f3a]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {poster ? <img src={poster} alt="" loading="lazy" className="h-full w-full object-cover opacity-90" /> : null}
                    <span className="absolute inset-0 grid place-items-center"><span className="grid h-11 w-11 place-items-center rounded-full bg-white/90 text-[#0b1f3a]" aria-hidden>▶</span></span>
                    {v.place.sponsored ? <span className="absolute left-2 top-2 rounded-full bg-[#b8862b] px-2 py-0.5 text-[0.625rem] font-bold text-white">Paid promotion</span> : null}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[0.82rem] font-bold text-[#0b1f3a]">{v.title}</p>
                  <p className="truncate text-[0.72rem] text-[#5b6577]">{v.place.name}</p>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {browsing && show && recent.length > 0 && (
        <section className="mt-6" data-testid="xp-visits">
          <h2 className="text-[1.05rem] font-extrabold text-[#0b1f3a]">Recently visited</h2>
          <p className="text-[0.75rem] text-[#5b6577]">Places our team has genuinely been to, newest first.</p>
          <div className="no-scrollbar -mx-4 mt-2 flex snap-x gap-3 overflow-x-auto px-4">
            {recent.map((p) => <div key={p.id} className="w-[10.5rem] shrink-0 snap-start"><Tile place={p} /></div>)}
          </div>
        </section>
      )}

      <section className="mt-6">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[1.05rem] font-extrabold text-[#0b1f3a]">{q ? `Results for “${q}”` : section ? SECTIONS.find((s) => s.key === section)?.label : 'All places'}</h2>
          {items && <p className="shrink-0 text-[0.74rem] font-semibold text-[#5b6577]" data-testid="xp-count">{total} · {countryName}</p>}
        </div>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {items === null ? (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" aria-busy>{Array.from({ length: 6 }, (_, i) => <li key={i} className="aspect-[4/5] animate-pulse rounded-xl bg-[#eef0f4]" />)}</ul>
        ) : items.length === 0 && !error ? (
          <div className="rounded-xl border border-dashed border-[#d7dbe2] p-6 text-center" data-testid="xp-empty">
            <p className="font-bold text-[#0b1f3a]">No places {section || q ? 'match ' : ''}{effectiveCountry ? `in ${countryName} ` : ''}yet.</p>
            {effectiveCountry ? <button type="button" onClick={() => chooseCountry('')} className="mt-2 text-sm font-bold text-[#b8862b] underline">See all countries</button> : null}
          </div>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" data-testid="xp-list">
              {items.map((p) => <li key={p.id}><Tile place={p} /></li>)}
            </ul>
            {items.length < total && <button type="button" onClick={more} data-testid="xp-more" className="mx-auto mt-4 block h-10 rounded-full border border-[#0b1f3a] px-5 text-sm font-bold text-[#0b1f3a]">Show more</button>}
          </>
        )}
      </section>
    </div>
  );
}

function Tile({ place, wide = false }: { place: PlaceCard; wide?: boolean }) {
  return (
    <Link href={place.href} className="group block" data-testid="xp-card">
      <div className={`relative ${wide ? 'aspect-[4/3]' : 'aspect-[4/5]'} overflow-hidden rounded-xl bg-[#eef0f4]`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {place.image ? <img src={place.image} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" /> : <span className="grid h-full place-items-center text-3xl" aria-hidden>📍</span>}
        <div className="absolute left-1.5 top-1.5 flex flex-col items-start gap-1">
          {place.visitedAt ? <span className="rounded-full bg-[#0b1f3a]/90 px-2 py-0.5 text-[0.625rem] font-bold text-[#f3d48a]">★ Visited</span> : null}
          {place.sponsored ? <span className="rounded-full bg-[#b8862b] px-2 py-0.5 text-[0.625rem] font-bold text-white">Paid promotion</span> : null}
        </div>
      </div>
      <p className="mt-1.5 truncate text-[0.86rem] font-bold text-[#0b1f3a]">{place.name}</p>
      <p className="truncate text-[0.72rem] text-[#5b6577]">{[place.category, place.where].filter(Boolean).join(' · ')}</p>
    </Link>
  );
}

type Section = (typeof SECTIONS)[number];

/**
 * A large photographic category banner. Its picture is, in order: the
 * category's own freely licensed photo (stored with us, credited to its
 * author), a real photo from a listing in that category, or an original
 * drawing labelled "Illustration". A short muted video plays only when a real
 * video file is attached to a listing. Never presented as an Enhakkore visit.
 */
function CategoryBanner({ section, banner, loading, count, eager, wide = false, onOpen }: { section: Section; banner: Banner | null; loading: boolean; count?: number; eager: boolean; wide?: boolean; onOpen?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [playVideo, setPlayVideo] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    if (!banner?.video || !box.current) return;
    // No autoplay for people who asked for less motion or less data.
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (reduce || saveData || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setPlayVideo(!!entry?.isIntersecting && entry.intersectionRatio > 0.6), { threshold: [0, 0.6, 1] });
    io.observe(box.current);
    return () => io.disconnect();
  }, [banner?.video]);

  const options = [banner?.stock?.url, banner?.image, banner?.video?.poster].filter((u): u is string => !!u && !failed.includes(u));
  const image = options[0] ?? null;
  const fromStock = !!image && image === banner?.stock?.url;
  const generic = !loading && !image;
  const showVideo = !!banner?.video && playVideo && !videoFailed;
  const credit = showVideo ? `Video: ${banner!.video!.place}` : fromStock ? banner!.stock!.credit : image && banner?.credit ? `Photo: ${banner.credit.name}${banner.credit.sponsored ? ' · Paid promotion' : ''}` : null;
  const Tag = onOpen ? 'button' : 'div';
  return (
    <div ref={box} data-testid={`xp-banner-${section.key}`} data-media={generic ? 'generic' : showVideo ? 'video' : fromStock ? 'stock' : 'photo'} className={`group relative w-full overflow-hidden rounded-[1.4rem] bg-[#1b1b22] shadow-[0_10px_28px_-12px_rgba(0,0,0,0.45)] ${wide ? 'aspect-[16/10] md:aspect-[3/1]' : 'aspect-[3/4]'}`}>
      <Tag {...(onOpen ? { type: 'button' as const, onClick: onOpen, 'aria-label': `Explore ${section.label}` } : {})} className="absolute inset-0 block h-full w-full text-left">
        {loading ? <span className="absolute inset-0 animate-pulse bg-[#2a2a33]" aria-hidden /> : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {generic ? <img src={`/media/illustrations/${section.key.toLowerCase()}.svg`} alt="" className={`absolute inset-0 h-full w-full bg-gradient-to-br object-cover ${section.tint}`} aria-hidden /> : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image ? <img src={image} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" fetchPriority={eager ? 'high' : 'auto'} onError={() => setFailed((f) => [...f, image])} className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-[1.05]" /> : null}
        {showVideo ? <video src={banner!.video!.url} poster={banner!.video!.poster ?? undefined} muted autoPlay loop playsInline preload="metadata" onError={() => setVideoFailed(true)} className="absolute inset-0 h-full w-full object-cover" aria-hidden /> : null}
        <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/10" aria-hidden />
        <span className="absolute inset-x-0 bottom-0 p-4">
          <span className="mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.68rem] font-extrabold uppercase tracking-wide text-white" style={{ background: section.accent }}><span aria-hidden>{section.icon}</span>{count ? `${count} place${count === 1 ? '' : 's'}` : count === 0 ? 'No places yet' : 'Explore'}</span>
          <span className={`block font-black leading-[1.05] tracking-tight text-white drop-shadow ${wide ? 'text-[1.6rem]' : 'text-[1.55rem]'}`}>{section.label}</span>
          <span className="mt-1 block text-[0.82rem] font-medium text-white/90">{section.caption}</span>
          {onOpen ? <span className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-[0.8rem] font-extrabold text-[#111]">Explore <span aria-hidden>→</span></span> : null}
        </span>
      </Tag>
      {generic ? (
        <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/40 px-2 py-0.5 text-[0.62rem] font-semibold text-white" data-testid="xp-banner-generic">Illustration</span>
      ) : credit ? (
        fromStock && banner?.stock?.source && !showVideo
          ? <a href={banner.stock.source} target="_blank" rel="noopener noreferrer" className="absolute left-3 top-3 max-w-[85%] truncate rounded-full bg-black/45 px-2 py-0.5 text-[0.6rem] font-semibold text-white/90" data-testid="xp-banner-credit">{credit}</a>
          : <span className="pointer-events-none absolute left-3 top-3 max-w-[85%] truncate rounded-full bg-black/45 px-2 py-0.5 text-[0.6rem] font-semibold text-white/90" data-testid="xp-banner-credit">{credit}</span>
      ) : null}
    </div>
  );
}
