'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { readCache, writeCache } from '@/lib/cache';
import { api } from '@/lib/api';
import { Select } from '@/components/ui/Select';
import { COUNTRY_KEY, flag, readCountry } from '@/components/explore/ExploreApp';
import { HeroTop, pagePhoto, type HeroSlide } from '@/components/layout/HeroTop';

/**
 * Experiences: a curated showcase of places — restaurants, stays, venues and
 * attractions — with the places Enhakkore genuinely visited and its latest
 * videos. No booking, no maps; every label comes from the record itself.
 */

const SECTIONS = [
  { key: 'FOOD', label: 'Restaurants & Cuisine', short: 'Restaurants', icon: '🍽️' },
  { key: 'STAYS', label: 'Hotels & Stays', short: 'Hotels', icon: '🛏️' },
  { key: 'VENUES', label: 'Venues & Spaces', short: 'Venues', icon: '🏛️' },
  { key: 'ATTRACTIONS', label: 'Places & Attractions', short: 'Attractions', icon: '🗺️' },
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

export function ExperiencesApp({ heroImage }: { heroImage?: string | null }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const section = SECTIONS.find((s) => s.key === (params.get('section') ?? '').toUpperCase())?.key ?? '';
  const q = params.get('q') ?? '';
  const [country, setCountryState] = useState<string | null>(params.has('country') ? (params.get('country') ?? '').toUpperCase() : null);
  useEffect(() => { if (country === null) setCountryState(readCountry()); }, [country]);
  const effectiveCountry = country === 'ALL' ? '' : country;
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => {
    const cached = readCache<{ code: string; name: string }[]>('countries');
    if (cached) setCountries(cached);
    void api.get<{ code: string; name: string }[]>('/public/countries').then((r) => { const list = r.map((c) => ({ code: c.code, name: c.name })); setCountries(list); writeCache('countries', list); }).catch(() => undefined);
  }, []);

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
    // Show what this device saw last time at once; the live answer replaces it.
    const showKey = `xp-show:${effectiveCountry}`;
    const listQuery = new URLSearchParams({ ...c, ...(section ? { section } : {}), ...(q ? { q } : {}), pageSize: String(PAGE), page: '1', sort: 'recent' }).toString();
    const listKey = `xp-places:${listQuery}`;
    const seenShow = readCache<Showcase>(showKey);
    if (seenShow) setShow(seenShow);
    void api.get<Showcase>(`/public/xp/showcase?${new URLSearchParams(c)}`).then((r) => { if (live) setShow(r); writeCache(showKey, r); }).catch(() => { if (live && !seenShow) setShow({ country: null, sections: [], visits: [], videos: [] }); });
    const seenList = readCache<Paged<PlaceRow>>(listKey);
    setItems(seenList ? seenList.items.map(toCard) : null);
    if (seenList) setTotal(seenList.total);
    setPage(1);
    void api.get<Paged<PlaceRow>>(`/public/places?${listQuery}`)
      .then((r) => { writeCache(listKey, r); if (!live) return; setItems(r.items.map(toCard)); setTotal(r.total); })
      .catch(() => { if (live && !seenList) { setItems([]); setError('Could not load places. Check your connection and try again.'); } });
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

  const current = SECTIONS.find((x) => x.key === section);
  const slideOf = (key: string): HeroSlide | null => {
    const b = show?.banners?.find((x) => x.key === key);
    const src = b?.stock?.url ?? b?.image ?? b?.video?.poster ?? null;
    if (!b || !src) return null;
    const label = SECTIONS.find((x) => x.key === key)?.label ?? '';
    return b.stock?.url === src
      ? { src, alt: label, credit: b.stock.credit, creditHref: b.stock.source }
      : { src, alt: label, credit: b.credit ? `Photo: ${b.credit.name}${b.credit.sponsored ? ' · Paid promotion' : ''}` : null };
  };
  const photo = pagePhoto('experiences', heroImage);
  const categorySlides = SECTIONS.map((x) => slideOf(x.key)).filter((x): x is HeroSlide => !!x);
  const chosen = section ? slideOf(section) : null;
  const slides = (chosen ? [chosen, photo] : [photo, ...categorySlides]).slice(0, 3);
  const place = effectiveCountry ? countryName : 'every country';
  const videos = show?.videos ?? [];
  const reel = [
    ...videos.map((v) => ({ key: v.url, href: `${v.place.href}?tab=media`, image: v.poster || ytThumb(v.url), label: `${v.title} — ${v.place.name}`, video: true, sponsored: v.place.sponsored })),
    ...recent.map((p) => ({ key: p.id, href: p.href, image: p.image, label: `${p.name}${p.where ? `, ${p.where}` : ''}`, video: false, sponsored: p.sponsored })),
  ].slice(0, 12);
  const toList = () => document.getElementById('all-places')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="pb-10" data-testid="experiences">
      <HeroTop title="Experiences" slides={slides} lead={current ? `Discover ${current.short}` : 'Discover Experiences'} place={place} tagline="Eat · Stay · Gather · Explore" testId="xp-hero">
        <label className="inline-block" aria-label="Country">
          <Select value={effectiveCountry ?? ''} onChange={(e) => chooseCountry(e.target.value)} searchAt={1} data-testid="xp-country" className="h-9 max-w-[12rem] rounded-full border border-white/45 bg-white/15 pl-3 pr-8 text-[0.8rem] font-semibold text-white backdrop-blur">
            <option value="">🌍 All countries</option>
            {countries.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}
          </Select>
        </label>
      </HeroTop>

      <div className="relative z-10 mx-auto -mt-7 max-w-5xl px-4">
        <form role="search" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || null }); }}>
          <label className="relative block">
            <span className="sr-only">Search places</span>
            <svg className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-[#232838]" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search" placeholder="Search restaurants, hotels, venues, attractions..." data-testid="xp-search" className="h-14 w-full rounded-full border border-[#f7f4ee] bg-white pl-14 pr-5 text-[0.95rem] text-[#111521] shadow-[0_12px_30px_-14px_rgba(7,9,15,0.35)] outline-none placeholder:text-[#5d6474] focus:border-[#d4b07a]" />
          </label>
        </form>
      </div>

      <div className="mx-auto max-w-5xl px-4">
        <div className="mt-5 grid grid-cols-4 border-b border-[#f7f4ee]" role="tablist" aria-label="Categories">
          {SECTIONS.map((x) => {
            const on = section === x.key;
            return (
              <button key={x.key} type="button" role="tab" aria-selected={on} data-testid={`xp-chip-${x.key}`} onClick={() => set({ section: on ? null : x.key })} className="flex flex-col items-center gap-1.5 pb-3 pt-1">
                <CategoryIcon kind={x.key} />
                <span className="text-[0.92rem] font-bold text-[#111521]">{x.short}</span>
                <span className={`mt-1 h-[3px] w-16 rounded-full ${on ? 'bg-[#d4b07a]' : 'bg-transparent'}`} aria-hidden />
              </button>
            );
          })}
        </div>

        {browsing && show && (show.featured?.length ?? 0) > 0 && (
          <section className="mt-6" data-testid="xp-featured">
            <SectionHead title="Featured by Enhakkore" mark={<span className="h-7 w-1.5 rounded-full bg-[#b42318]" aria-hidden />} onAll={toList} />
            <div className="no-scrollbar -mx-4 mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
              {show.featured!.map((p) => <FeaturedCard key={p.id} place={p} />)}
            </div>
          </section>
        )}

        {browsing && show && reel.length > 0 && (
          <section className="mt-7" data-testid="xp-videos">
            <SectionHead title="Latest Visits & Vlogs" mark={<span className="grid h-8 w-8 place-items-center rounded-full bg-[#d4b07a] text-[#0b0d14]" aria-hidden><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z" /></svg></span>} onAll={toList} />
            <div className="no-scrollbar -mx-4 mt-3 flex snap-x gap-2.5 overflow-x-auto px-4 pb-1">
              {reel.map((r) => (
                <Link key={r.key} href={r.href} aria-label={r.label} title={r.label} className="relative block aspect-[16/10.5] w-[31%] min-w-[8.5rem] max-w-[13rem] shrink-0 snap-start overflow-hidden rounded-2xl bg-[#f7f4ee]" data-testid={r.video ? 'xp-video' : 'xp-visit'}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {r.image ? <img src={r.image} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center text-2xl" aria-hidden>📍</span>}
                  {r.video ? <span className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white ring-2 ring-white/90" aria-hidden><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4v16l13-8z" /></svg></span> : null}
                  {r.sponsored ? <span className="absolute bottom-1.5 left-1.5 rounded-full bg-[#a87d45] px-1.5 py-0.5 text-[0.56rem] font-bold text-white">Paid promotion</span> : null}
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="mt-8 scroll-mt-4" id="all-places">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="text-[1.6rem] font-black tracking-tight text-[#111521]">{q ? `Results for “${q}”` : current ? current.label : 'All Places'}</h2>
            {items && <p className="shrink-0 text-[0.88rem] text-[#5d6474]" data-testid="xp-count">{total} {total === 1 ? 'place' : 'places'} · {countryName}</p>}
          </div>
          {error && <p className="rounded-xl bg-[#fdf0ee] p-3 text-sm text-[#b42318]">{error}</p>}
          {items === null ? (
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" aria-busy>{Array.from({ length: 6 }, (_, i) => <li key={i} className="aspect-[4/5] animate-pulse rounded-2xl bg-[#f7f4ee]" />)}</ul>
          ) : items.length === 0 && !error ? (
            <div className="rounded-2xl border border-dashed border-[#e9e4da] p-6 text-center" data-testid="xp-empty">
              <p className="font-bold text-[#111521]">No places {section || q ? 'match ' : ''}{effectiveCountry ? `in ${countryName} ` : ''}yet.</p>
              {effectiveCountry ? <button type="button" onClick={() => chooseCountry('')} className="mt-2 text-sm font-bold text-[#8a6630] underline">See all countries</button> : null}
            </div>
          ) : (
            <>
              <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4" data-testid="xp-list">
                {items.map((p) => <li key={p.id}><Tile place={p} /></li>)}
              </ul>
              {items.length < total && <button type="button" onClick={more} data-testid="xp-more" className="mx-auto mt-4 block h-11 rounded-full bg-[#d4b07a] px-6 text-sm font-bold text-[#0b0d14] shadow-[0_10px_20px_-10px_rgba(212,176,122,0.9)]">Show more</button>}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function SectionHead({ title, mark, onAll }: { title: string; mark: React.ReactNode; onAll: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="flex min-w-0 items-center gap-2.5 text-[1.35rem] font-extrabold tracking-tight text-[#111521]">{mark}<span className="truncate">{title}</span></h2>
      <button type="button" onClick={onAll} className="inline-flex shrink-0 items-center gap-1 text-[0.95rem] font-bold text-[#8a6630]">See all <span aria-hidden>→</span></button>
    </div>
  );
}

/** A wide card for a place the team featured. The tick means Enhakkore really visited it. */
function FeaturedCard({ place }: { place: PlaceCard }) {
  return (
    <Link href={place.href} className="group relative block aspect-[16/8.4] w-[86%] max-w-[27rem] shrink-0 snap-start overflow-hidden rounded-[1.4rem] bg-[#111521] shadow-[0_12px_26px_-14px_rgba(0,0,0,0.5)]" data-testid="xp-card">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {place.image ? <img src={place.image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" /> : <span className="absolute inset-0 grid place-items-center text-4xl" aria-hidden>📍</span>}
      <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" aria-hidden />
      {place.sponsored ? <span className="absolute left-3 top-3 rounded-full bg-[#a87d45] px-2 py-0.5 text-[0.62rem] font-bold text-white">Paid promotion</span> : null}
      <span className="absolute inset-x-0 bottom-0 p-4">
        {place.category ? <span className="mb-2 inline-flex rounded-full bg-[#d4b07a] px-3 py-1 text-[0.74rem] font-bold text-[#0b0d14]">{place.category}</span> : null}
        <span className="flex items-center gap-1.5 text-[1.3rem] font-extrabold leading-tight text-white drop-shadow">
          <span className="truncate">{place.name}</span>
          {place.visitedAt ? <span title="Visited by Enhakkore" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[#d4b07a] text-[#0b0d14]" aria-label="Visited by Enhakkore"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5L20 7" /></svg></span> : null}
        </span>
        {place.where ? <span className="mt-1 flex items-center gap-1.5 text-[0.88rem] text-white/90"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" /><circle cx="12" cy="9" r="2.5" /></svg><span className="truncate">{place.where}</span></span> : null}
      </span>
    </Link>
  );
}

/** The four category icons, drawn for Enhakkore. */
function CategoryIcon({ kind }: { kind: string }) {
  const size = { width: 38, height: 38, viewBox: '0 0 40 40', 'aria-hidden': true } as const;
  if (kind === 'FOOD') return (
    <svg {...size} fill="none" stroke="var(--t-acc, #b38a52)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5v9a4 4 0 0 0 4 4v0a4 4 0 0 0 4-4V5M13 5v30" /><path d="M24 35 33 8c-6 1-9 6-9 12v4l-3 2" /><path d="m19 23 12 12" /></svg>
  );
  if (kind === 'STAYS') return (
    <svg {...size} fill="var(--t-acc, #b38a52)"><rect x="3" y="11" width="4" height="22" rx="1.5" /><rect x="6" y="24" width="31" height="6" rx="2" /><rect x="33" y="22" width="4" height="11" rx="1.5" /><circle cx="12.5" cy="18" r="3.6" /><path d="M18 14.5h13a6 6 0 0 1 6 6V23H18z" /></svg>
  );
  if (kind === 'VENUES') return (
    <svg {...size} fill="none" stroke="var(--t-acc, #b38a52)" strokeWidth="3" strokeLinecap="round"><rect x="5" y="8" width="30" height="27" rx="4" /><path d="M5 15h30M13 4v7M27 4v7" /><g fill="var(--t-acc, #b38a52)" stroke="none"><circle cx="13" cy="21.5" r="1.9" /><circle cx="20" cy="21.5" r="1.9" /><circle cx="27" cy="21.5" r="1.9" /><circle cx="13" cy="28" r="1.9" /><circle cx="20" cy="28" r="1.9" /><circle cx="27" cy="28" r="1.9" /></g></svg>
  );
  return (
    <svg {...size}><path d="M2 34 15 9l13 25Z" fill="var(--t-acc, #217a4d)" /><path d="M18 34 28 15l10 19Z" fill="var(--t-acc, #217a4d)" /></svg>
  );
}

function Tile({ place, wide = false }: { place: PlaceCard; wide?: boolean }) {
  return (
    <Link href={place.href} className="group block" data-testid="xp-card">
      <div className={`relative ${wide ? 'aspect-[4/3]' : 'aspect-[4/5]'} overflow-hidden rounded-xl bg-[#f7f4ee]`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {place.image ? <img src={place.image} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" /> : <span className="grid h-full place-items-center text-3xl" aria-hidden>📍</span>}
        <div className="absolute left-1.5 top-1.5 flex flex-col items-start gap-1">
          {place.visitedAt ? <span className="rounded-full bg-[#111521]/90 px-2 py-0.5 text-[0.625rem] font-bold text-[#ecd9ae]">★ Visited</span> : null}
          {place.sponsored ? <span className="rounded-full bg-[#a87d45] px-2 py-0.5 text-[0.625rem] font-bold text-white">Paid promotion</span> : null}
        </div>
      </div>
      <p className="mt-1.5 truncate text-[0.86rem] font-bold text-[#111521]">{place.name}</p>
      <p className="truncate text-[0.72rem] text-[#5d6474]">{[place.category, place.where].filter(Boolean).join(' · ')}</p>
    </Link>
  );
}
