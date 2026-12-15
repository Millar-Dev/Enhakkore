'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readCache, writeCache } from '@/lib/cache';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';
import { RecapFeed } from '@/components/recaps/Recaps';
import { VotingDiscovery } from '@/components/voting/VotingDiscovery';
import { pagePhoto } from '@/components/layout/HeroTop';
import {
  Badge, Button, CardSkeleton, ChipRow, EmptyState, FeatureCard, FilterChip, PhotoCard, Rail, SegmentedTabs, Section, Sheet, SmartImage, TileCard, DsIcon,
  type ImageCategory,
} from '@/components/ds';
import { cx } from '@/components/ui';

/**
 * Explore: the first screen. Three tabs (Activities, Communities, Events),
 * category chips, a searchable country picker (Tanzania until the member
 * picks another; remembered on this device), city, date and search.
 * Everything is read from /public/xp/explore; counts are real.
 *
 * With no filter on, the tab reads as one feed: upcoming in the chosen
 * place, its cities, what Enhakkore hosts, more from the place, and beyond
 * it. "View all", a chip, a search or a filter opens the full listing for
 * that tab (same page, with a back button), so nothing leaves Explore.
 * Location is city level only: the chosen country and city, never a guess.
 */

type Tab = 'activities' | 'communities' | 'events';
interface Card {
  type: 'ACTIVITY' | 'GATHERING' | 'EVENT' | 'COMMUNITY';
  id: string; slug: string; title: string; href: string; image: string | null; summary: string | null;
  category: string | null; chip: string; city: string | null; country: string | null; countryCode?: string | null; where: string | null;
  startsAt: string | null; recurring: boolean; count: number; countLabel: string; capacity: number | null;
  host: string | null; registration: 'OPEN' | 'FULL' | 'CLOSED' | null; official: boolean; global: boolean;
  /** A demonstration record (only ever true in a local preview). */
  isDemo?: boolean;
}
interface Result { total: number; all: number; page: number; hasMore: boolean; chips: { key: string; label: string; count: number }[]; cities: { name: string; count: number }[]; items: Card[] }

const TABS: { value: Tab; label: string }[] = [{ value: 'activities', label: 'Activities' }, { value: 'communities', label: 'Communities' }, { value: 'events', label: 'Events' }];
export const COUNTRY_KEY = 'enh.explore.country';
const DEFAULT_COUNTRY = 'TZ';
export const flag = (code: string) => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '🌍');
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
const SAVE_TYPE: Record<Card['type'], string | null> = { ACTIVITY: 'ACTIVITY', EVENT: 'EVENT', COMMUNITY: 'COMMUNITY', GATHERING: null };

export function readCountry() {
  try { const v = localStorage.getItem(COUNTRY_KEY); if (v === 'ALL') return ''; if (v && /^[A-Z]{2}$/.test(v)) return v; } catch { /* private mode */ }
  return DEFAULT_COUNTRY;
}

/** Cached copy at once, live copy when it arrives (no spinner on revisits). */
function useCachedGet<T>(path: string | null, key: string | null) {
  const [value, setValue] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path || !key) { setValue(null); return; }
    let live = true;
    const seen = readCache<T>(key);
    setValue(seen); setFailed(false);
    void api.get<T>(path).then((r) => { writeCache(key, r); if (live) setValue(r); }).catch(() => { if (live && !seen) setFailed(true); });
    return () => { live = false; };
  }, [path, key]);
  return { value, failed };
}

export function ExploreApp({ heroImage }: { heroImage?: string | null }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = (['activities', 'communities', 'events'].includes(params.get('tab') ?? '') ? params.get('tab') : 'activities') as Tab;
  const cat = params.get('cat') ?? '';
  const city = params.get('city') ?? '';
  const q = params.get('q') ?? '';
  const from = params.get('from') ?? '';
  const whenAll = params.get('when') === 'all';
  const showAll = params.get('all') === '1';
  const view = (['upcoming', 'recaps'].includes(params.get('view') ?? '') ? params.get('view') : 'discover') as 'discover' | 'upcoming' | 'recaps';
  // Events → Voting: campaigns live in their own tab, never mixed into the event list.
  const voting = tab === 'events' && params.get('view') === 'voting';
  // The country: the address wins (shared links), then this device's choice, then Tanzania.
  const [country, setCountryState] = useState<string | null>(params.has('country') ? (params.get('country') ?? '').toUpperCase() : null);
  useEffect(() => { if (country === null) setCountryState(readCountry()); }, [country]);
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => {
    const cached = readCache<{ code: string; name: string }[]>('countries');
    if (cached) setCountries(cached);
    void api.get<{ code: string; name: string }[]>('/public/countries').then((r) => { const list = r.map((c) => ({ code: c.code, name: c.name })); setCountries(list); writeCache('countries', list); }).catch(() => undefined);
  }, []);

  const [data, setData] = useState<Result | null>(null);
  const [items, setItems] = useState<Card[]>([]);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };
  const chooseCountry = (code: string) => {
    try { localStorage.setItem(COUNTRY_KEY, code || 'ALL'); } catch { /* private mode */ }
    setCountryState(code);
    set({ country: code || 'ALL', city: null });
  };
  const effectiveCountry = country === 'ALL' ? '' : country;

  const query = useMemo(() => {
    if (effectiveCountry === null || voting) return null;
    const s = new URLSearchParams({ tab, ...(effectiveCountry ? { country: effectiveCountry } : {}), ...(cat ? { cat } : {}), ...(city ? { city } : {}), ...(q ? { q } : {}), ...(from ? { from } : {}), ...(whenAll ? { when: 'all' } : {}), ...(tab === 'activities' && view === 'upcoming' ? { view } : {}) });
    return s.toString();
  }, [tab, effectiveCountry, cat, city, q, from, whenAll, view, voting]);

  // First page whenever the filters change; later pages append.
  const live = useRef(0);
  useEffect(() => {
    if (!query) return;
    const id = ++live.current;
    // What this device saw last time for these filters shows at once; the live answer replaces it.
    const seen = readCache<Result>(`xp-explore:${query}`);
    setData(seen); setItems(seen?.items ?? []); setError(null); setPage(1);
    void api.get<Result>(`/public/xp/explore?${query}`).then((r) => { writeCache(`xp-explore:${query}`, r); if (live.current === id) { setData(r); setItems(r.items); } }).catch(() => { if (live.current === id && !seen) setError('Explore could not load. Check your connection and try again.'); });
  }, [query, attempt]);
  const more = async () => {
    if (!query || !data) return;
    const next = page + 1;
    setLoadingMore(true);
    const r = await api.get<Result>(`/public/xp/explore?${query}&page=${next}`).catch(() => null);
    setLoadingMore(false);
    if (r) { setItems((prev) => [...prev, ...r.items]); setData(r); setPage(next); }
  };

  const countryName = effectiveCountry ? countries.find((c) => c.code === effectiveCountry)?.name ?? effectiveCountry : 'All countries';
  const filterCount = [city, from, whenAll ? 'x' : ''].filter(Boolean).length;
  const noun = voting ? 'campaigns or candidates' : tab === 'activities' ? 'activities' : tab === 'communities' ? 'communities' : 'events';
  const recaps = tab === 'activities' && view === 'recaps';
  // The full listing: any filter, a search, a chip, Upcoming, or "View all".
  const listing = !voting && !recaps && (showAll || !!cat || !!city || !!q || !!from || whenAll || (tab === 'activities' && view === 'upcoming'));
  const feed = !voting && !recaps && !listing;

  // "Beyond": the same tab across every country, minus the chosen one (feed only).
  const beyondQuery = feed && effectiveCountry ? new URLSearchParams({ tab }).toString() : null;
  const beyond = useCachedGet<Result>(beyondQuery ? `/public/xp/explore?${beyondQuery}` : null, beyondQuery ? `xp-explore:${beyondQuery}` : null);

  const place = city ? `${city}, ${countryName}` : countryName;
  const backToFeed = () => set({ cat: null, city: null, q: null, from: null, when: null, all: null, view: tab === 'activities' && view === 'upcoming' ? null : params.get('view') });
  const listingTitle = q ? `Results for “${q}”` : cat ? data?.chips.find((c) => c.key === cat)?.label ?? 'Category' : tab === 'activities' && view === 'upcoming' ? 'Upcoming activities' : `All ${noun}`;

  return (
    <div className="pb-12 text-ds-ink" data-testid="explore">
      <header className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)] pt-3 md:pt-5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1 text-[0.75rem] font-medium text-ds-ink-muted">
              <DsIcon.location size={14} />
              <span className="truncate" data-testid="explore-place">Near you · {effectiveCountry === null ? '…' : place}</span>
            </p>
            <h1 className="text-[1.25rem] font-bold leading-tight tracking-[-0.01em] md:text-[1.5rem]">Explore</h1>
          </div>
          <label className="shrink-0" aria-label="Country">
            <Select value={effectiveCountry ?? ''} onChange={(e) => chooseCountry(e.target.value)} searchAt={1} data-testid="explore-country" className="h-10 max-w-[11rem] rounded-full border border-ds-line bg-ds-surface-raised pl-3 pr-8 text-[0.8125rem] font-semibold text-ds-ink">
              <option value="">🌍 All countries</option>
              {countries.map((c) => <option key={c.code} value={c.code}>{flag(c.code)} {c.name}</option>)}
            </Select>
          </label>
        </div>

        <form className="mt-3 flex items-center gap-2" role="search" onSubmit={(e) => { e.preventDefault(); set({ q: search.trim() || null }); }}>
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Search {noun}</span>
            <DsIcon.search size={19} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ds-ink-muted" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} enterKeyHint="search" placeholder={`Search ${noun}`} data-testid="explore-search" className="h-12 w-full rounded-full border border-ds-line bg-ds-surface-raised pl-11 pr-4 text-[0.9375rem] text-ds-ink shadow-ds-1 outline-none transition-colors placeholder:text-ds-ink-muted focus:border-ds-primary" />
          </label>
          {!voting && (
            <button type="button" onClick={() => setFilters(true)} aria-haspopup="dialog" aria-label={`Filters${filterCount ? `, ${filterCount} on` : ''}`} data-testid="explore-filters" className={cx('relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border shadow-ds-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus', filterCount ? 'border-transparent bg-ds-primary-soft text-ds-primary-strong' : 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong')}>
              <DsIcon.filter size={20} />
              {filterCount ? <span className="absolute -right-0.5 -top-0.5 grid h-5 w-5 place-items-center rounded-full bg-ds-primary text-[0.65rem] font-bold text-ds-primary-ink">{filterCount}</span> : null}
            </button>
          )}
        </form>

        <SegmentedTabs className="mt-4 md:max-w-md" label="Explore" options={TABS} value={tab} onChange={(k) => set({ tab: k === 'activities' ? null : k, cat: null, all: null, from: k === 'communities' ? null : from || null, when: null, view: null })} />

        {tab === 'activities' && (
          <SegmentedTabs className="mt-1" variant="underline" label="Activities" value={view} onChange={(k) => set({ view: k === 'discover' ? null : k, all: null })}
            options={[{ value: 'discover', label: 'Discover' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'recaps', label: 'Recaps' }]} />
        )}
        {tab === 'events' && (
          <SegmentedTabs className="mt-1" variant="underline" label="Events" value={voting ? 'voting' : 'all'} onChange={(k) => set({ view: k === 'voting' ? 'voting' : null, cat: null, all: null })}
            options={[{ value: 'all', label: 'All Events' }, { value: 'voting', label: 'Voting' }]} />
        )}
      </header>

      <div className="mx-auto w-full max-w-7xl px-[var(--ds-gutter)]">
        <HostStrip photo={pagePhoto('explore', heroImage).src} />

        {voting ? <div className="mt-4"><VotingDiscovery q={q} country={effectiveCountry ?? ''} /></div> : recaps ? (
          <div className="mt-4"><RecapFeed empty={<EmptyState className="rounded-ds-lg border border-dashed border-ds-line" title="No recaps yet." body="After an activity, people who took part can share photos and short videos from its page." />} /></div>
        ) : (<>
          <ChipRow className="mt-3" label="Category">
            <FilterChip selected={!cat} onToggle={() => set({ cat: null })} data-testid="explore-chip-all">All{data ? <Count n={data.all} /> : null}</FilterChip>
            {(data?.chips ?? []).filter((c) => c.count > 0 || c.key === cat || tab !== 'events').map((c) => (
              <FilterChip key={c.key} selected={cat === c.key} onToggle={(on) => set({ cat: on ? c.key : null })} data-testid={`explore-chip-${c.key}`}>{c.label}<Count n={c.count} /></FilterChip>
            ))}
          </ChipRow>

          {error ? (
            <EmptyState title="Explore could not load." body={error} action={<Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />
          ) : feed ? (
            <Feed tab={tab} data={data} items={items} countryName={countryName} country={effectiveCountry ?? ''} beyond={beyond.value} noun={noun}
              onViewAll={(patch) => set({ all: '1', ...patch })} onCity={(name) => set({ city: name })} onAllCountries={() => chooseCountry('')} />
          ) : (
            <Listing title={listingTitle} onBack={backToFeed} data={data} items={items} noun={noun} place={place} q={q} city={city}
              onClearQ={() => set({ q: null })} onClearCity={() => set({ city: null })} onMore={() => void more()} loadingMore={loadingMore}
              empty={
                <EmptyState className="rounded-ds-lg border border-dashed border-ds-line" icon={<DsIcon.explore size={22} />} title={`No ${noun} ${cat ? 'in this category ' : ''}${effectiveCountry ? `in ${city || countryName} ` : ''}yet.`} body={effectiveCountry ? 'Explore another country or check back later.' : 'Check back later.'}
                  action={<div className="flex flex-wrap justify-center gap-2" data-testid="explore-empty">
                    {effectiveCountry && <Button size="sm" onClick={() => chooseCountry('')}>See all countries</Button>}
                    {tab === 'activities' && <Link href="/experiences/create" className={chipLink}>Host an activity</Link>}
                    {tab === 'communities' && <Link href="/experiences/suggest" className={chipLink}>Request a community</Link>}
                  </div>} />
              } />
          )}
        </>)}
      </div>

      <Sheet open={filters && !voting} onClose={() => setFilters(false)} title="Filters" description={`${noun[0]!.toUpperCase()}${noun.slice(1)} in ${countryName}`}
        footer={<>
          <Button variant="ghost" size="sm" disabled={!filterCount} onClick={() => set({ city: null, from: null, when: null })}>Clear filters</Button>
          <Button className="ml-auto" size="md" onClick={() => setFilters(false)} data-testid="explore-filter-done">{data ? `Show ${data.total} ${data.total === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun}` : 'Done'}</Button>
        </>}>
        <div className="space-y-6 pt-2" data-testid="explore-filter-panel">
          <fieldset>
            <legend className="text-[0.8125rem] font-semibold text-ds-ink">City</legend>
            {effectiveCountry ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <FilterChip selected={!city} onToggle={() => set({ city: null })}>All of {countryName}</FilterChip>
                {(data?.cities ?? []).map((c) => <FilterChip key={c.name} selected={city === c.name} onToggle={(on) => set({ city: on ? c.name : null })}>{c.name}<Count n={c.count} /></FilterChip>)}
                {city && !(data?.cities ?? []).some((c) => c.name === city) && <FilterChip selected onToggle={() => set({ city: null })}>{city}</FilterChip>}
              </div>
            ) : <p className="mt-1 text-[0.8125rem] text-ds-ink-muted">Pick a country first to choose a city.</p>}
          </fieldset>
          {tab !== 'communities' && (
            <label className="block">
              <span className="text-[0.8125rem] font-semibold text-ds-ink">From date</span>
              <input type="date" value={from} onChange={(e) => set({ from: e.target.value || null })} className="mt-2 h-11 w-full rounded-ds-md border border-ds-line-strong bg-ds-surface-raised px-3 text-[0.9375rem] text-ds-ink outline-none focus:border-ds-primary" />
            </label>
          )}
          {tab === 'events' && (
            <div>
              <p className="text-[0.8125rem] font-semibold text-ds-ink">Past events</p>
              <FilterChip className="mt-2" selected={whenAll} onToggle={(on) => set({ when: on ? 'all' : null })}>Include past events</FilterChip>
            </div>
          )}
        </div>
      </Sheet>
      <SaveSync />
    </div>
  );
}

const chipLink = 'inline-flex h-9 items-center rounded-full border border-ds-line-strong bg-ds-surface-raised px-3.5 text-[0.8125rem] font-semibold text-ds-ink hover:border-ds-ink';

function Count({ n }: { n: number }) {
  return <span className="text-[0.75rem] font-medium text-ds-ink-muted">{n}</span>;
}

/** Create & host: the page photo (set in the control centre) behind a compact call to action. */
function HostStrip({ photo }: { photo: string }) {
  return (
    <Link href="/host" data-testid="explore-host-banner" className="group relative mt-4 flex min-h-[4.25rem] items-center gap-3 overflow-hidden rounded-ds-lg px-4 py-3 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      <SmartImage src={photo} alt="" sizes="(max-width: 1280px) 100vw, 1280px" className="transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.02]" />
      <span className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/50 to-black/20" aria-hidden />
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ds-primary text-ds-primary-ink" aria-hidden><DsIcon.plus size={20} strokeWidth={2.2} /></span>
      <span className="relative min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold leading-tight">Create &amp; host</span>
        <span className="block truncate text-[0.8125rem] text-white/85">Activities, events and trips — live in minutes</span>
      </span>
      <DsIcon.arrowRight size={20} className="relative transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

/* --------------------------------- feed --------------------------------- */

const imageCat = (c: Card): ImageCategory => (c.type === 'EVENT' ? 'event' : 'community');
const dateLine = (c: Card) => (c.startsAt ? when(c.startsAt) : c.recurring ? 'Repeats — see the dates' : c.type === 'COMMUNITY' ? null : 'Date to be announced');
const whereLine = (c: Card) => (c.global ? 'Worldwide' : c.where ?? ([c.city, c.country].filter(Boolean).join(', ') || null));
function countLine(c: Card) {
  return c.count > 0 ? `${c.count.toLocaleString()} ${c.countLabel}${c.capacity ? ` of ${c.capacity}` : ''}` : c.type === 'COMMUNITY' ? 'Be one of the first to join' : c.capacity ? `${c.capacity} places` : null;
}
function RegBadge({ c }: { c: Card }) {
  if (c.registration === 'FULL') return <Badge tone="danger">Full</Badge>;
  if (c.registration === 'CLOSED') return <Badge tone="neutral">{c.type === 'EVENT' ? 'Ended' : 'Closed'}</Badge>;
  return null;
}
function Badges({ c }: { c: Card }) {
  return <>{c.official && <Badge tone="overlay">{c.type === 'COMMUNITY' ? 'Official' : 'By Enhakkore'}</Badge>}<RegBadge c={c} /></>;
}

function cardProps(c: Card) {
  const save = SAVE_TYPE[c.type];
  return {
    href: c.href, title: c.title, image: c.image, isDemo: !!c.isDemo, category: imageCat(c), prefetch: false,
    eyebrow: c.type === 'COMMUNITY' ? c.category ?? 'Community' : dateLine(c),
    location: whereLine(c),
    meta: [c.type === 'COMMUNITY' ? null : c.category, countLine(c)],
    badges: <Badges c={c} />,
    action: save ? <SaveHeart type={save} id={c.id} title={c.title} /> : undefined,
  };
}

function Feed({ tab, data, items, countryName, country, beyond, noun, onViewAll, onCity, onAllCountries }: {
  tab: Tab; data: Result | null; items: Card[]; countryName: string; country: string; beyond: Result | null; noun: string;
  onViewAll: (patch?: Record<string, string | null>) => void; onCity: (name: string) => void; onAllCountries: () => void;
}) {
  if (!data) {
    return (
      <div className="py-5" aria-busy="true" aria-label="Loading">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
      </div>
    );
  }
  const now = new Date().toISOString();
  const upcoming = items.filter((c) => c.startsAt && c.startsAt >= now).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')).slice(0, 6);
  const shown = new Set(upcoming.map((c) => c.id));
  const featured = items.filter((c) => c.official && !shown.has(c.id)).slice(0, 5);
  const used = new Set([...upcoming, ...featured].map((c) => c.id));
  const rest = items.filter((c) => !used.has(c.id)).slice(0, 10);
  const cities = (data.cities ?? []).slice(0, 8).map((c) => ({ ...c, image: items.find((i) => i.city === c.name && i.image)?.image ?? null }));
  const away = (beyond?.items ?? []).filter((c) => !c.global && c.countryCode && c.countryCode !== country).slice(0, 10);
  const inPlace = country ? `in ${countryName}` : 'worldwide';

  if (items.length === 0 && away.length === 0) {
    return (
      <EmptyState className="mt-4 rounded-ds-lg border border-dashed border-ds-line" icon={<DsIcon.explore size={22} />} title={`No ${noun} ${country ? `in ${countryName} ` : ''}yet.`} body={country ? 'Explore another country or check back later.' : 'Check back later.'}
        action={<div className="flex flex-wrap justify-center gap-2" data-testid="explore-empty">
          {country && <Button size="sm" onClick={onAllCountries}>See all countries</Button>}
          {tab === 'activities' && <Link href="/experiences/create" className={chipLink}>Host an activity</Link>}
          {tab === 'communities' && <Link href="/experiences/suggest" className={chipLink}>Request a community</Link>}
        </div>} />
    );
  }

  return (
    <div data-testid="explore-feed">
      {upcoming.length > 0 && (
        <Section id="feed-upcoming" title={country ? 'Upcoming near you' : 'Upcoming'} context={`Soonest first, ${inPlace}`} onViewAll={() => onViewAll(tab === 'activities' ? { all: null, view: 'upcoming' } : undefined)}>
          <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Upcoming" gridFrom={4}>
            {upcoming.map((c, i) => <li key={`${c.type}-${c.id}`} className="w-[72%] shrink-0 snap-start sm:w-[40%] lg:w-auto"><PhotoCard {...cardProps(c)} priority={i === 0} /></li>)}
          </Rail>
        </Section>
      )}

      {country && cities.length > 0 && (
        <Section id="feed-cities" title="Around you" context={`Pick a city in ${countryName}`}>
          <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Cities" gridFrom={4}>
            {cities.map((c) => (
              <li key={c.name} className="w-[42%] shrink-0 snap-start sm:w-[28%] lg:w-auto">
                <button type="button" onClick={() => onCity(c.name)} className="group relative block aspect-[4/3] w-full overflow-hidden rounded-ds-md bg-ds-surface-sunken text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus" data-testid="explore-city">
                  <SmartImage src={c.image} alt="" category="travel" sizes="(max-width: 640px) 42vw, 25vw" className="transition-transform duration-[var(--ds-dur-slow)] group-hover:scale-[1.03]" />
                  <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/70 to-transparent" aria-hidden />
                  <span className="absolute inset-x-0 bottom-0 p-3 text-white">
                    <span className="block truncate text-[0.9375rem] font-semibold">{c.name}</span>
                    <span className="block text-[0.75rem] text-white/85">{c.count} {c.count === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun}</span>
                  </span>
                </button>
              </li>
            ))}
          </Rail>
        </Section>
      )}

      {featured.length > 0 && (
        <Section id="feed-featured" title={tab === 'communities' ? 'Official communities' : 'Hosted by Enhakkore'} context={tab === 'communities' ? 'Run by the Enhakkore team' : `Organised by the Enhakkore team, ${inPlace}`}>
          <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
            <FeatureCard {...cardProps(featured[0]!)} />
            {featured.length > 1 && (
              <ul className="grid grid-cols-2 gap-3 self-start">
                {featured.slice(1, 5).map((c) => <li key={c.id}><TileCard {...cardProps(c)} badges={undefined} action={undefined} /></li>)}
              </ul>
            )}
          </div>
        </Section>
      )}

      {rest.length > 0 && (
        <Section id="feed-more" title={`More ${country ? `in ${countryName}` : 'to discover'}`} context={`${data.total} ${noun} in all`} onViewAll={() => onViewAll()}>
          <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label={`More ${noun}`} gridFrom={4}>
            {rest.map((c) => <li key={`${c.type}-${c.id}`} className="w-[72%] shrink-0 snap-start sm:w-[40%] lg:w-auto"><PhotoCard {...cardProps(c)} /></li>)}
          </Rail>
        </Section>
      )}

      {away.length > 0 && (
        <Section id="feed-beyond" title="Discover beyond your area" context={`Outside ${countryName}`} onViewAll={onAllCountries} viewAllLabel="All countries">
          <Rail className="scroll-px-[var(--ds-gutter)] lg:scroll-px-0" label="Beyond your area" gridFrom={4}>
            {away.map((c) => <li key={`${c.type}-${c.id}`} className="w-[72%] shrink-0 snap-start sm:w-[40%] lg:w-auto"><PhotoCard {...cardProps(c)} /></li>)}
          </Rail>
        </Section>
      )}

      {items.length > 0 && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" onClick={() => onViewAll()} data-testid="explore-view-all" icon={<DsIcon.explore size={18} />}>View all {data.total} {noun}</Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- listing -------------------------------- */

function Listing({ title, onBack, data, items, noun, place, q, city, onClearQ, onClearCity, onMore, loadingMore, empty }: {
  title: string; onBack: () => void; data: Result | null; items: Card[]; noun: string; place: string; q: string; city: string;
  onClearQ: () => void; onClearCity: () => void; onMore: () => void; loadingMore: boolean; empty: ReactNode;
}) {
  return (
    <section className="pt-3" aria-labelledby="explore-listing-title" data-testid="explore-listing">
      <div className="flex items-center gap-1">
        <button type="button" onClick={onBack} aria-label="Back to Explore" className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink hover:bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-ds-focus" data-testid="explore-back">
          <DsIcon.back size={22} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 id="explore-listing-title" className="truncate text-[1.0625rem] font-bold md:text-[1.1875rem]">{title}</h2>
          {data && <p className="truncate text-[0.8125rem] text-ds-ink-muted" data-testid="explore-count">{data.total} {data.total === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun} · {place}</p>}
        </div>
      </div>
      {(q || city) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {q && <ClearChip label={`Clear search ${q}`} onClear={onClearQ}>“{q}”</ClearChip>}
          {city && <ClearChip label={`Clear city ${city}`} onClear={onClearCity}>{city}</ClearChip>}
        </div>
      )}
      <div className="mt-4" aria-live="polite">
        {!data ? (
          <ul className="grid grid-cols-2 gap-x-3 gap-y-5 md:grid-cols-3 lg:grid-cols-4" aria-label="Loading">{Array.from({ length: 8 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
        ) : items.length ? (
          <>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 lg:grid-cols-4" data-testid="explore-list">
              {items.map((c) => <li key={`${c.type}-${c.id}`} data-testid="explore-card"><PhotoCard {...cardProps(c)} /></li>)}
            </ul>
            {data.hasMore && <div className="mt-6 flex justify-center"><Button variant="secondary" onClick={onMore} disabled={loadingMore} data-testid="explore-more">{loadingMore ? 'Loading…' : 'Show more'}</Button></div>}
          </>
        ) : empty}
      </div>
    </section>
  );
}

function ClearChip({ label, onClear, children }: { label: string; onClear: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClear} aria-label={label} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-ds-primary-soft px-3.5 text-[0.8125rem] font-semibold text-ds-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      {children}<DsIcon.close size={14} strokeWidth={2.2} />
    </button>
  );
}

/* ---------------------- saved hearts (one request) ---------------------- */

const savedState = { ids: new Set<string>(), loaded: false, listeners: new Set<() => void>() };
function SaveSync() {
  const { status } = useSession();
  useEffect(() => {
    if (status !== 'authenticated' || savedState.loaded) return;
    savedState.loaded = true;
    void api.get<string[]>('/community/saved/ids').then((ids) => { savedState.ids = new Set(ids); savedState.listeners.forEach((f) => f()); }).catch(() => { savedState.loaded = false; });
  }, [status]);
  return null;
}

const HEART = 'inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md transition-colors hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
function HeartIcon({ on }: { on: boolean }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden fill={on ? 'var(--ds-accent-coral)' : 'none'} stroke={on ? 'var(--ds-accent-coral)' : 'currentColor'} strokeWidth="1.9" strokeLinejoin="round"><path d="M12 20.5s-7.5-4.6-9.2-9.4C1.6 7.6 3.9 4.5 7.2 4.5c2 0 3.6 1.1 4.8 2.8 1.2-1.7 2.8-2.8 4.8-2.8 3.3 0 5.6 3.1 4.4 6.6-1.7 4.8-9.2 9.4-9.2 9.4Z" /></svg>;
}
function SaveHeart({ type, id, title }: { type: string; id: string; title: string }) {
  const { status } = useSession();
  const key = `${type}:${id}`;
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const f = () => tick((n) => n + 1); savedState.listeners.add(f); return () => { savedState.listeners.delete(f); }; }, []);
  const on = savedState.ids.has(key);
  if (status !== 'authenticated') return <Link href="/signin" aria-label={`Sign in to save ${title}`} className={HEART}><HeartIcon on={false} /></Link>;
  return (
    <button type="button" disabled={busy} aria-pressed={on} aria-label={on ? `Remove ${title} from saved` : `Save ${title}`} data-testid="explore-save" className={HEART}
      onClick={async (e) => {
        e.preventDefault(); e.stopPropagation();
        setBusy(true);
        try {
          const r = await api.post<{ saved: boolean }>('/community/saved', { itemType: type, itemId: id });
          if (r.saved) savedState.ids.add(key); else savedState.ids.delete(key);
          savedState.listeners.forEach((f) => f());
        } catch { /* left as it was */ } finally { setBusy(false); }
      }}><HeartIcon on={on} /></button>
  );
}
