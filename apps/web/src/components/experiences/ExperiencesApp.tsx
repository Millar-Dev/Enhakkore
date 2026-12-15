'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { readCache, writeCache } from '@/lib/cache';
import { api } from '@/lib/api';
import { Select } from '@/components/ui/Select';
import { cx } from '@/components/ui';
import { COUNTRY_KEY, flag, readCountry } from '@/components/explore/ExploreApp';
import { readRecent } from '@/components/explore/BnbClient';
import { pagePhoto } from '@/components/layout/HeroTop';
import { Badge, Button, CardSkeleton, EmptyState, FeatureCard, PhotoCard, Rail, Section, SmartImage, DsIcon, type ImageCategory } from '@/components/ds';

/**
 * Experiences: discovery of places — restaurants, stays, venues and
 * attractions — with the places Enhakkore genuinely visited and its latest
 * videos. No booking and no reservations; every label comes from the record
 * itself, and a row only appears when real data fills it.
 */

const SECTIONS = [
  { key: 'FOOD', label: 'Restaurants & Cuisine', short: 'Restaurants', cat: 'food' as ImageCategory },
  { key: 'STAYS', label: 'Hotels & Stays', short: 'Hotels', cat: 'stay' as ImageCategory },
  { key: 'VENUES', label: 'Venues & Spaces', short: 'Venues', cat: 'venue' as ImageCategory },
  { key: 'ATTRACTIONS', label: 'Places & Attractions', short: 'Attractions', cat: 'attraction' as ImageCategory },
] as const;

interface PlaceCard { id: string; slug: string; name: string; summary: string | null; image: string | null; href: string; section?: string | null; category: string | null; where: string; sponsored: boolean; submittedByBusiness: boolean; verified?: boolean; visitedAt: string | null; isDemo?: boolean }
interface VideoCard { url: string; title: string; poster: string | null; addedAt: string; place: { slug: string; name: string; href: string; where: string; sponsored: boolean } }
interface Banner { key: string; stock?: { url: string; credit: string; source: string | null } | null; image: string | null; video: { url: string; poster: string | null; place: string; href: string } | null; credit: { name: string; href: string; where: string; visited: boolean; sponsored: boolean } | null }
interface Showcase { country: string | null; sections: { key: string; count: number }[]; visits: PlaceCard[]; featured?: PlaceCard[]; banners?: Banner[]; videos: VideoCard[] }
interface PlaceRow { id: string; slug: string; name: string; summary?: string | null; coverImage?: string | null; sponsored?: boolean; infoSource?: string; visitedAt?: string | null; area?: string | null; isDemo?: boolean; category?: { name: string; section?: string | null } | null; city?: { name: string } | null; country?: { name: string } | null }
interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

const PAGE = 24;

function toCard(p: PlaceRow): PlaceCard {
  return {
    id: p.id, slug: p.slug, name: p.name, summary: p.summary ?? null, image: p.coverImage ?? null, href: `/experiences/places/${p.slug}`,
    section: p.category?.section ?? null, category: p.category?.name ?? null, where: [p.area, p.city?.name, p.country?.name].filter(Boolean).join(', '),
    sponsored: !!p.sponsored, submittedByBusiness: p.infoSource === 'BUSINESS_SUBMITTED', verified: p.infoSource === 'VERIFIED', visitedAt: p.visitedAt ?? null, isDemo: !!p.isDemo,
  };
}

const ytThumb = (url: string) => { const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{6,})/.exec(url); return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : null; };
const catOf = (section?: string | null, category?: string | null): ImageCategory => SECTIONS.find((s) => s.key === section)?.cat ?? (/(restaurant|caf|bar|food)/i.test(category ?? '') ? 'food' : /(hotel|lodge|stay|villa|apartment|guest|hostel|resort)/i.test(category ?? '') ? 'stay' : /(venue|hall|rooftop|space)/i.test(category ?? '') ? 'venue' : 'attraction');

/** A small public list, cached on this device and refreshed in the background. */
function useCachedList(path: string | null) {
  const [items, setItems] = useState<PlaceCard[]>([]);
  useEffect(() => {
    if (!path) { setItems([]); return; }
    let live = true;
    const key = `xp-places:${path}`;
    const seen = readCache<Paged<PlaceRow>>(key);
    setItems(seen ? seen.items.map(toCard) : []);
    void api.get<Paged<PlaceRow>>(path).then((r) => { writeCache(key, r); if (live) setItems(r.items.map(toCard)); }).catch(() => undefined);
    return () => { live = false; };
  }, [path]);
  return items;
}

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
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState(q);
  const [recent, setRecent] = useState<PlaceCard[]>([]);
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
  }, [effectiveCountry, section, q, attempt]);

  // Places this browser opened recently (kept on this device only).
  useEffect(() => {
    setRecent(readRecent().filter((r) => !section || r.category?.section === section).slice(0, 10).map((r) => ({
      id: r.id, slug: r.slug, name: r.name ?? '', summary: null, image: r.coverImage ?? null, href: `/experiences/places/${r.slug}`, section: r.category?.section ?? null,
      category: r.category?.name ?? null, where: r.city?.name ?? '', sponsored: false, submittedByBusiness: r.infoSource === 'BUSINESS_SUBMITTED', visitedAt: null, isDemo: !!r.isDemo,
    })));
  }, [section]);

  const more = () => {
    const next = page + 1;
    const c: Record<string, string> = effectiveCountry ? { country: effectiveCountry } : {};
    setLoadingMore(true);
    void api.get<Paged<PlaceRow>>(`/public/places?${new URLSearchParams({ ...c, ...(section ? { section } : {}), ...(q ? { q } : {}), pageSize: String(PAGE), page: String(next), sort: 'recent' })}`)
      .then((r) => { setItems((cur) => [...(cur ?? []), ...r.items.map(toCard)]); setPage(next); }).catch(() => undefined).finally(() => setLoadingMore(false));
  };

  const browsing = !q;
  const listBase = effectiveCountry === null ? null : new URLSearchParams({ ...(effectiveCountry ? { country: effectiveCountry } : {}), ...(section ? { section } : {}), pageSize: '10' }).toString();
  // Only real flags and real engagement: hidden gems the team marked, and places people actually open and save.
  const gems = useCachedList(browsing && listBase ? `/public/places?${listBase}&hiddenGem=true` : null);
  const popular = useCachedList(browsing && listBase ? `/public/places?${listBase}&sort=trending` : null);

  const countryName = effectiveCountry ? countries.find((c) => c.code === effectiveCountry)?.name ?? effectiveCountry : 'All countries';
  const count = (key: string) => show?.sections.find((s) => s.key === key)?.count;
  const current = SECTIONS.find((x) => x.key === section);
  const inSection = (p: PlaceCard) => !section || p.section === section;
  const featured = (show?.featured ?? []).filter(inSection);
  const featuredIds = new Set(featured.map((p) => p.id));
  const visits = (show?.visits ?? []).filter((p) => inSection(p) && !featuredIds.has(p.id));
  const videos = (show?.videos ?? []);
  const reel = videos.map((v) => ({ key: v.url, href: `${v.place.href}?tab=media`, image: v.poster || ytThumb(v.url), title: v.title, where: v.place.name, sponsored: v.place.sponsored }));
  const banner = (key: string) => show?.banners?.find((b) => b.key === key);
  const bannerSrc = (key: string) => { const b = banner(key); return b?.stock?.url ?? b?.image ?? b?.video?.poster ?? null; };
  const credits = SECTIONS.map((x): { key: string; label: string; href: string | null } | null => {
    const b = banner(x.key);
    if (!b) return null;
    if (b.stock?.url) return { key: x.key, label: b.stock.credit, href: b.stock.source };
    if (b.image && b.credit) return { key: x.key, label: `${b.credit.name}${b.credit.sponsored ? ' (paid promotion)' : ''}`, href: b.credit.href };
    return null;
  }).filter((x): x is { key: string; label: string; href: string | null } => !!x && !!x.label);
  const toList = () => document.getElementById('all-places')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const intro = pagePhoto('experiences', heroImage);
  const rail = 'w-[72%] shrink-0 snap-start sm:w-[40%] lg:w-auto';

  return (
    <div className="pb-12 text-ds-ink" data-testid="experiences">
      <header className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)] pt-3 md:pt-5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-[0.75rem] font-medium text-ds-ink-muted"><DsIcon.location size={14} /><span className="truncate">{effectiveCountry === null ? '…' : effectiveCountry ? `In ${countryName}` : 'Every country'}</span></p>
            <h1 className="text-[1.25rem] font-bold leading-tight tracking-[-0.01em] md:text-[1.5rem]">{current ? current.short : 'Experiences'}</h1>
          </div>
          <label className="shrink-0" aria-label="Country">
            <Select value={effectiveCountry ?? ''} onChange={(e) => chooseCountry(e.target.value)} searchAt={1} data-testid="xp-country" className="h-10 max-w-[11rem] rounded-full border border-ds-line bg-ds-surface-raised pl-3 pr-8 text-[0.8125rem] font-semibold text-ds-ink">
              <option value="">🌍 All countries</option>
              {countries.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}
            </Select>
          </label>
        </div>
        <form className="mt-3" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || null }); }}>
          <label className="relative block">
            <span className="sr-only">Search places</span>
            <DsIcon.search size={19} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ds-ink-muted" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search" placeholder="Search restaurants, hotels, venues, attractions" data-testid="xp-search" className="h-12 w-full rounded-full border border-ds-line bg-ds-surface-raised pl-11 pr-4 text-[0.9375rem] text-ds-ink shadow-ds-1 outline-none transition-colors placeholder:text-ds-ink-muted focus:border-ds-primary" />
          </label>
        </form>

        {/* The four categories, each with its own photo (never a stock picture standing in for a listing). */}
        <div className="mt-4 grid grid-cols-4 gap-2 md:gap-4" role="tablist" aria-label="Categories">
          {SECTIONS.map((x) => {
            const on = section === x.key;
            const n = count(x.key);
            return (
              <button key={x.key} type="button" role="tab" aria-selected={on} data-testid={`xp-chip-${x.key}`} onClick={() => set({ section: on ? null : x.key })} className="group text-left focus-visible:outline-none">
                <span className={cx('relative block aspect-square overflow-hidden rounded-ds-md bg-ds-surface-sunken ring-offset-2 ring-offset-ds-surface transition-shadow md:aspect-[16/9] lg:aspect-[16/7]', on ? 'ring-2 ring-ds-primary' : 'group-focus-visible:ring-2 group-focus-visible:ring-ds-focus')}>
                  <SmartImage src={bannerSrc(x.key)} alt="" category={x.cat} sizes="(max-width: 768px) 25vw, 300px" className="transition-transform duration-[var(--ds-dur-slow)] group-hover:scale-[1.04]" />
                </span>
                <span className={cx('mt-1.5 block truncate text-[0.8125rem] font-semibold md:text-[0.9375rem]', on ? 'text-ds-primary-strong' : 'text-ds-ink')}>{x.short}</span>
                {typeof n === 'number' && <span className="block text-[0.6875rem] text-ds-ink-muted md:text-[0.75rem]">{n} {n === 1 ? 'place' : 'places'}</span>}
              </button>
            );
          })}
        </div>
        {credits.length > 0 && (
          <p className="mt-2 truncate text-[0.6875rem] text-ds-ink-muted" data-testid="hero-credit">
            Photos: {credits.map((c, i) => <span key={c.key}>{i ? ' · ' : ''}{c.href ? <a href={c.href} target={c.href.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer" className="underline-offset-2 hover:underline">{c.label}</a> : c.label}</span>)}
          </p>
        )}
      </header>

      <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)]">
        {browsing && !section && (
          <div className="relative mt-5 overflow-hidden rounded-ds-lg" data-testid="xp-hero">
            <div className="relative h-36 md:h-52">
              <SmartImage src={intro.src} alt={intro.alt} priority sizes="(max-width: 1280px) 100vw, 1280px" style={{ objectPosition: intro.focus ?? '50% 50%' }} />
              <span className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/35 to-transparent" aria-hidden />
              <div className="absolute inset-y-0 left-0 flex max-w-xl flex-col justify-end p-4 text-white md:p-7">
                <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-white/85">Eat · Stay · Gather · Explore</p>
                <p className="mt-1 font-display text-[1.375rem] leading-tight md:text-[2rem]">Places worth discovering{effectiveCountry ? ` in ${countryName}` : ''}</p>
              </div>
            </div>
          </div>
        )}

        {browsing && featured.length > 0 && (
          <Section id="xp-featured" title="Featured by Enhakkore" context="Places our team visited and recommend" onViewAll={toList}>
            <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]" data-testid="xp-featured">
              <FeatureCard {...placeProps(featured[0]!)} priority />
              {featured.length > 1 && (
                <ul className="grid grid-cols-2 gap-3 self-start">{featured.slice(1, 5).map((p) => <li key={p.id}><PhotoCard {...placeProps(p)} /></li>)}</ul>
              )}
            </div>
          </Section>
        )}

        {browsing && reel.length > 0 && (
          <Section id="xp-videos" title="Latest visits & videos" context="Filmed by Enhakkore at the place">
            <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Videos" gridFrom={4}>
              {reel.map((r) => (
                <li key={r.key} className={rail}>
                  <Link href={r.href} className="group block rounded-ds-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus" data-testid="xp-video">
                    <span className="relative block aspect-video overflow-hidden rounded-ds-md bg-ds-surface-sunken">
                      <SmartImage src={r.image} alt="" category="venue" sizes="(max-width: 640px) 72vw, 320px" className="transition-transform duration-[var(--ds-dur-slow)] group-hover:scale-[1.03]" />
                      <span className="absolute inset-0 grid place-items-center" aria-hidden><span className="grid h-12 w-12 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg></span></span>
                      {r.sponsored && <span className="absolute left-2 top-2"><Badge tone="overlay">Paid promotion</Badge></span>}
                    </span>
                    <span className="mt-2 block truncate text-[0.9375rem] font-semibold">{r.title}</span>
                    <span className="block truncate text-[0.8125rem] text-ds-ink-muted">{r.where}</span>
                  </Link>
                </li>
              ))}
            </Rail>
          </Section>
        )}

        {browsing && visits.length > 0 && (
          <Section id="xp-visits" title="Recently visited by Enhakkore" context="Each with the date our team was there">
            <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Recently visited" gridFrom={4}>
              {visits.map((p) => <li key={p.id} className={rail} data-testid="xp-visit"><PhotoCard {...placeProps(p)} /></li>)}
            </Rail>
          </Section>
        )}

        {browsing && gems.length > 0 && (
          <Section id="xp-gems" title="Hidden gems" context="Marked by our team">
            <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Hidden gems" gridFrom={4}>
              {gems.map((p) => <li key={p.id} className={rail}><PhotoCard {...placeProps(p)} /></li>)}
            </Rail>
          </Section>
        )}

        {browsing && popular.length > 0 && (
          <Section id="xp-popular" title="Popular right now" context="Most opened and saved in recent weeks">
            <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Popular" gridFrom={4}>
              {popular.map((p) => <li key={p.id} className={rail}><PhotoCard {...placeProps(p)} /></li>)}
            </Rail>
          </Section>
        )}

        {browsing && recent.length > 0 && (
          <Section id="xp-recent" title="Recently explored" context="On this device">
            <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Recently explored" gridFrom={5}>
              {recent.map((p) => <li key={p.id} className="w-[42%] shrink-0 snap-start sm:w-[28%] lg:w-auto"><PhotoCard {...placeProps(p)} /></li>)}
            </Rail>
          </Section>
        )}

        <Section id="all-places" className="scroll-mt-20" title={q ? `Results for “${q}”` : current ? current.label : 'All places'}
          context={items ? <span data-testid="xp-count">{total} {total === 1 ? 'place' : 'places'} · {countryName}</span> : undefined}>
          {(q || section) && (
            <div className="-mt-1 mb-3 flex flex-wrap gap-2">
              {q && <button type="button" onClick={() => set({ q: null })} className={clearChip}>“{q}” <DsIcon.close size={14} strokeWidth={2.2} /><span className="sr-only">Clear search</span></button>}
              {section && <button type="button" onClick={() => set({ section: null })} className={clearChip}>{current?.short} <DsIcon.close size={14} strokeWidth={2.2} /><span className="sr-only">Show every category</span></button>}
            </div>
          )}
          {error ? (
            <EmptyState title="Places could not load." body={error} action={<Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />
          ) : items === null ? (
            <ul className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 lg:grid-cols-4" aria-busy>{Array.from({ length: 8 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
          ) : items.length === 0 ? (
            <EmptyState className="rounded-ds-lg border border-dashed border-ds-line" icon={<DsIcon.experiences size={22} />} title={`No places ${section || q ? 'match ' : ''}${effectiveCountry ? `in ${countryName} ` : ''}yet.`}
              action={effectiveCountry ? <Button size="sm" onClick={() => chooseCountry('')} data-testid="xp-empty">See all countries</Button> : undefined} />
          ) : (
            <>
              <ul className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 lg:grid-cols-4" data-testid="xp-list">
                {items.map((p) => <li key={p.id} data-testid="xp-card"><PhotoCard {...placeProps(p)} /></li>)}
              </ul>
              {items.length < total && <div className="mt-6 flex justify-center"><Button variant="secondary" onClick={more} disabled={loadingMore} data-testid="xp-more">{loadingMore ? 'Loading…' : 'Show more'}</Button></div>}
            </>
          )}
        </Section>

        <nav aria-label="More to explore" className="border-t border-ds-line pt-5">
          <h2 className="text-[1.0625rem] font-bold">More to explore</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {[['Sports & Fitness', '/experiences/sports'], ['Entertainment', '/experiences/entertainment'], ['Social & Nightlife', '/experiences/nightlife'], ['Arts & Culture', '/experiences/arts'], ['Learning', '/experiences/learning'], ['Gaming Hub', '/experiences/gaming']].map(([label, href]) => (
              <li key={href}><Link href={href!} className="inline-flex h-9 items-center rounded-full border border-ds-line bg-ds-surface-raised px-3.5 text-[0.8125rem] font-semibold text-ds-ink hover:border-ds-line-strong">{label}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

const clearChip = 'inline-flex h-9 items-center gap-1.5 rounded-full bg-ds-primary-soft px-3.5 text-[0.8125rem] font-semibold text-ds-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

function placeProps(p: PlaceCard) {
  return {
    href: p.href, title: p.name, image: p.image, isDemo: !!p.isDemo, category: catOf(p.section, p.category),
    eyebrow: p.category, location: p.where || null,
    meta: [p.visitedAt ? `Visited ${new Date(p.visitedAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : null],
    badges: <>{p.visitedAt && <Badge tone="overlay" icon={<DsIcon.check size={12} strokeWidth={2.6} />}>Visited</Badge>}{p.sponsored && <Badge tone="citrus">Paid promotion</Badge>}</>,
  };
}
