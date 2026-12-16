'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readCache, writeCache } from '@/lib/cache';
import { api } from '@/lib/api';
import { RecapFeed } from '@/components/recaps/Recaps';
import { VotingDiscovery } from '@/components/voting/VotingDiscovery';
import { pagePhoto } from '@/components/layout/HeroTop';
import type { HeaderProps } from '@/components/site/Header';
import { Button, CardSkeleton, ChipRow, EmptyState, FilterChip, Sheet, DsIcon } from '@/components/ds';
import { cx } from '@/components/ui';
import { ExploreBar, TextTabs } from './ExploreBar';
import { CarouselArrows, CarouselDots, CarouselTrack, useCarousel, type CarouselPer } from './Carousel';
import { ExploreCard, FeatureStory, SaveSync, distanceLine, flag, placeLine, type Card, type Tab } from './ExploreCards';

export { flag };

/**
 * Explore: the first screen.
 *
 * A compact action bar (Create & Host, Search, Notifications, Account), three
 * text tabs (Activities, Communities, Events), a compact secondary row
 * (Discover · Upcoming · Recaps for Activities; Discover · All for
 * Communities; All Events · Voting for Events), category chips and filters.
 *
 * Discover reads, in this order: Featured (records the team marked featured;
 * hidden when there are none), Upcoming (soonest first), Around you (nearest
 * to the chosen city first; View all continues into other countries) and
 * Discover worldwide (outside the chosen country). Every View all opens a
 * full listing inside Explore, with a back button, search, filters and
 * paging. Everything is read from /public/xp/explore; counts are real.
 *
 * Location is the member's own choice (a country and, optionally, a city),
 * remembered on this device. It is never guessed; "Use my current location"
 * asks the browser only when tapped.
 */

interface Result { total: number; all: number; page: number; hasMore: boolean; chips: { key: string; label: string; count: number }[]; cities: { name: string; count: number }[]; items: Card[] }
type View = 'discover' | 'upcoming' | 'recaps' | 'near' | 'world';

export const COUNTRY_KEY = 'enh.explore.country';
const CITY_KEY = 'enh.explore.city';
const DEFAULT_COUNTRY = 'TZ';

export function readCountry() {
  try { const v = localStorage.getItem(COUNTRY_KEY); if (v === 'ALL') return ''; if (v && /^[A-Z]{2}$/.test(v)) return v; } catch { /* private mode */ }
  return DEFAULT_COUNTRY;
}
function readHome(country: string) {
  try { const v = JSON.parse(localStorage.getItem(CITY_KEY) ?? 'null') as { country?: string; city?: string } | null; if (v?.country === country && v.city) return v.city; } catch { /* private mode */ }
  return '';
}

/** Cached copy at once, live copy when it arrives (no spinner on revisits). */
function useCachedGet<T>(path: string | null) {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    if (!path) { setValue(null); return; }
    let live = true;
    const key = `xp-explore:${path}`;
    setValue(readCache<T>(key));
    void api.get<T>(path).then((r) => { writeCache(key, r); if (live) setValue(r); }).catch(() => undefined);
    return () => { live = false; };
  }, [path]);
  return value;
}

const singular = (noun: string) => noun.replace(/ies$/, 'y').replace(/s$/, '');

export function ExploreApp({ heroImage, whatsapp = [], logoOnDarkUrl }: { heroImage?: string | null; whatsapp?: HeaderProps['whatsapp']; logoOnDarkUrl?: string }) {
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
  const rawView = params.get('view') ?? '';
  const view: View = rawView === 'near' || rawView === 'world' ? rawView : tab === 'activities' && (rawView === 'upcoming' || rawView === 'recaps') ? rawView : 'discover';
  // Events → Voting: campaigns live in their own tab, never mixed into the event list.
  const voting = tab === 'events' && rawView === 'voting';
  // The country: the address wins (shared links), then this device's choice, then Tanzania.
  const [country, setCountryState] = useState<string | null>(params.has('country') ? (params.get('country') ?? '').toUpperCase() : null);
  useEffect(() => { if (country === null) setCountryState(readCountry()); }, [country]);
  const effectiveCountry = country === 'ALL' ? '' : country;
  // "Your city": where distances are measured from (optional).
  const [home, setHome] = useState('');
  useEffect(() => { if (effectiveCountry !== null) setHome(effectiveCountry ? readHome(effectiveCountry) : ''); }, [effectiveCountry]);
  // Explore's navy scheme also on <body> while Explore is open, so its sheets (rendered at the body) match.
  useEffect(() => {
    const body = document.body;
    if (body.hasAttribute('data-theme')) return;
    body.classList.add('explore-navy');
    body.setAttribute('data-theme', 'dark');
    return () => { body.classList.remove('explore-navy'); body.removeAttribute('data-theme'); };
  }, []);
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
  const [locating, setLocating] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };
  const chooseCountry = (code: string) => {
    try { localStorage.setItem(COUNTRY_KEY, code || 'ALL'); } catch { /* private mode */ }
    setCountryState(code);
    set({ country: code || 'ALL', city: null, view: view === 'world' || view === 'near' ? null : params.get('view') });
  };
  const chooseHome = (name: string, code = effectiveCountry ?? '') => {
    try { localStorage.setItem(CITY_KEY, JSON.stringify({ country: code, city: name })); } catch { /* private mode */ }
    setHome(name);
  };

  const recaps = tab === 'activities' && view === 'recaps';
  // The full listing: any filter, a search, a chip, Upcoming, Around you / Worldwide "View all", or "View all".
  const listing = !voting && !recaps && (showAll || !!cat || !!city || !!q || !!from || whenAll || view === 'upcoming' || view === 'near' || view === 'world');
  const feed = !voting && !recaps && !listing;

  const query = useMemo(() => {
    if (effectiveCountry === null || voting || recaps) return null;
    const common = { tab, ...(cat ? { cat } : {}), ...(q ? { q } : {}), ...(from ? { from } : {}), ...(whenAll ? { when: 'all' } : {}) };
    // Around you: every country, nearest to your city (or your country) first.
    if (view === 'near') return new URLSearchParams({ ...common, ...(effectiveCountry ? { country: effectiveCountry } : {}), ...(home ? { city: home } : {}), sort: 'near' }).toString();
    // Worldwide: everything outside your country.
    if (view === 'world') return new URLSearchParams({ ...common, ...(effectiveCountry ? { exclude: effectiveCountry } : {}) }).toString();
    return new URLSearchParams({ ...common, ...(effectiveCountry ? { country: effectiveCountry } : {}), ...(city ? { city } : {}), ...(view === 'upcoming' ? { view } : {}) }).toString();
  }, [tab, effectiveCountry, cat, city, q, from, whenAll, view, voting, recaps, home]);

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

  // The feed's other two lists: nearest first, and outside the chosen country.
  const nearPath = feed && effectiveCountry ? `/public/xp/explore?${new URLSearchParams({ tab, country: effectiveCountry, ...(home ? { city: home } : {}), sort: 'near' })}` : null;
  const worldPath = feed && effectiveCountry ? `/public/xp/explore?${new URLSearchParams({ tab, exclude: effectiveCountry })}` : null;
  const near = useCachedGet<Result>(nearPath);
  const world = useCachedGet<Result>(worldPath);

  const countryName = effectiveCountry ? countries.find((c) => c.code === effectiveCountry)?.name ?? effectiveCountry : 'All countries';
  const place = effectiveCountry === null ? '…' : home ? `${home}, ${countryName}` : countryName;
  const filterCount = [view === 'near' || view === 'world' ? '' : city, from, whenAll ? 'x' : ''].filter(Boolean).length;
  const noun = voting ? 'campaigns or candidates' : tab === 'activities' ? 'activities' : tab === 'communities' ? 'communities' : 'events';
  const backToFeed = () => set({ cat: null, city: null, q: null, from: null, when: null, all: null, view: voting ? 'voting' : null });
  const listingTitle = q ? `Results for “${q}”` : view === 'near' ? 'Around you' : view === 'world' ? 'Discover worldwide' : cat ? data?.chips.find((c) => c.key === cat)?.label ?? 'Category' : view === 'upcoming' ? 'Upcoming activities' : `All ${noun}`;
  const listingPlace = view === 'near' ? `Closest to ${home || countryName} first · other countries after` : view === 'world' ? (effectiveCountry ? `Outside ${countryName}` : 'Every country') : city ? `${city}, ${countryName}` : countryName;

  const secondary: { value: string; label: string }[] | null = tab === 'activities'
    ? [{ value: 'discover', label: 'Discover' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'recaps', label: 'Recaps' }]
    : tab === 'events' ? [{ value: 'all', label: 'All Events' }, { value: 'voting', label: 'Voting' }]
      : [{ value: 'discover', label: 'Discover' }, { value: 'all', label: 'All communities' }];
  const secondaryValue = tab === 'activities' ? (view === 'upcoming' || view === 'recaps' ? view : 'discover') : tab === 'events' ? (voting ? 'voting' : 'all') : showAll ? 'all' : 'discover';
  const onSecondary = (v: string) => {
    if (tab === 'activities') set({ view: v === 'discover' ? null : v, all: null, cat: null, city: null, q: null });
    else if (tab === 'events') set({ view: v === 'voting' ? 'voting' : null, cat: null, all: null, q: null });
    else set({ all: v === 'all' ? '1' : null, view: null, q: null });
  };

  const emptyActions = (
    <div className="flex flex-wrap justify-center gap-2" data-testid="explore-empty">
      {effectiveCountry && <Button size="sm" onClick={() => chooseCountry('')}>See all countries</Button>}
      {tab === 'activities' && <Link href="/host?group=activities" className={chipLink}>Host an activity</Link>}
      {tab === 'communities' && <Link href="/experiences/suggest" className={chipLink}>Request a community</Link>}
      {tab === 'events' && <Link href="/host?group=events" className={chipLink}>Create an event</Link>}
    </div>
  );

  return (
    <div className="pb-12 text-ds-ink" data-testid="explore">
      <ExploreBar tab={tab} place={place} onPlace={() => setLocating(true)} whatsapp={whatsapp} logoOnDarkUrl={logoOnDarkUrl} heroPhoto={pagePhoto('explore', heroImage).src}
        onTab={(k) => set({ tab: k === 'activities' ? null : k, cat: null, all: null, city: null, q: null, from: k === 'communities' ? null : from || null, when: null, view: null })}
        searchLabel={noun === 'campaigns or candidates' ? 'events' : noun} onScopedSearch={(text) => set({ q: text, ...(voting ? {} : { view: view === 'near' || view === 'world' || view === 'upcoming' ? view : null }) })} />

      <div className="mx-auto w-full max-w-7xl">
        <div className="flex items-end gap-2 border-b border-ds-line px-[var(--ds-gutter)] pt-1">
          <div className="min-w-0 flex-1"><TextTabs options={secondary} value={secondaryValue} onChange={onSecondary} label={`${noun} views`} size="sm" testPrefix="explore-view" /></div>
          {!voting && !recaps && (
            <button type="button" onClick={() => setFilters(true)} aria-haspopup="dialog" aria-label={`Filters${filterCount ? `, ${filterCount} on` : ''}`} data-testid="explore-filters"
              className={cx('relative mb-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus', filterCount ? 'bg-ds-primary-soft text-ds-primary' : 'text-ds-ink hover:bg-ds-surface-sunken')}>
              <DsIcon.filter size={20} />
              {filterCount ? <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-ds-primary px-1 text-[0.65rem] font-bold text-ds-primary-ink">{filterCount}</span> : null}
            </button>
          )}
        </div>

        {voting ? <div className="mt-4 px-[var(--ds-gutter)]"><VotingDiscovery q={q} country={effectiveCountry ?? ''} /></div> : recaps ? (
          <div className="mt-4 px-[var(--ds-gutter)]"><RecapFeed empty={<EmptyState className="rounded-ds-lg border border-dashed border-ds-line" title="No recaps yet." body="After an activity, people who took part can share photos and short videos from its page." />} /></div>
        ) : (<>
          <div className="px-[var(--ds-gutter)]"><ChipRow className="mt-2" label="Category">
            <FilterChip selected={!cat} onToggle={() => set({ cat: null })} data-testid="explore-chip-all">All{data ? <Count n={data.all} /> : null}</FilterChip>
            {(data?.chips ?? []).filter((c) => c.count > 0 || c.key === cat || tab !== 'events').map((c) => (
              <FilterChip key={c.key} selected={cat === c.key} onToggle={(on) => set({ cat: on ? c.key : null })} data-testid={`explore-chip-${c.key}`}>{c.label}<Count n={c.count} /></FilterChip>
            ))}
          </ChipRow></div>

          {error ? (
            <EmptyState className="mx-[var(--ds-gutter)] mt-6" title="Explore could not load." body={error} action={<Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />
          ) : feed ? (
            <Feed tab={tab} data={data} items={items} near={near} world={world} countryName={countryName} country={effectiveCountry ?? ''} home={home} noun={noun}
              onView={(patch) => set(patch)} onPickPlace={() => setLocating(true)} empty={emptyActions} />
          ) : (
            <div className="px-[var(--ds-gutter)]"><Listing title={listingTitle} subtitle={listingPlace} onBack={backToFeed} data={data} items={items} noun={noun} q={q} city={view === 'near' || view === 'world' ? '' : city}
              mode={view === 'near' ? 'near' : view === 'world' ? 'world' : 'plain'} home={home}
              onSearch={(text) => set({ q: text || null })} onClearCity={() => set({ city: null })} onMore={() => void more()} loadingMore={loadingMore}
              empty={<EmptyState className="rounded-ds-lg border border-dashed border-ds-line" icon={<DsIcon.explore size={22} />} title={`No ${noun} ${cat ? 'in this category ' : ''}${view === 'world' ? 'outside ' + countryName + ' ' : effectiveCountry && view !== 'near' ? `in ${city || countryName} ` : ''}yet.`} body={effectiveCountry ? 'Explore another country or check back later.' : 'Check back later.'} action={emptyActions} />} /></div>
          )}
        </>)}
      </div>

      <Sheet open={filters && !voting} onClose={() => setFilters(false)} title="Filters" description={`${noun[0]!.toUpperCase()}${noun.slice(1)} · ${listing ? listingPlace : countryName}`}
        footer={<>
          <Button variant="ghost" size="sm" disabled={!filterCount} onClick={() => set({ city: null, from: null, when: null })}>Clear filters</Button>
          <Button className="ml-auto" size="md" onClick={() => setFilters(false)} data-testid="explore-filter-done">{data ? `Show ${data.total} ${data.total === 1 ? singular(noun) : noun}` : 'Done'}</Button>
        </>}>
        <div className="space-y-6 pt-2" data-testid="explore-filter-panel">
          {view === 'near' || view === 'world' ? (
            <p className="rounded-ds-md bg-ds-surface-sunken p-3 text-[0.8125rem] text-ds-ink-muted">{view === 'near' ? `Distances are measured from ${home || countryName}.` : `Showing everything outside ${countryName}.`} Change your location from the place button at the top.</p>
          ) : (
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
          )}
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

      <LocationSheet open={locating} onClose={() => setLocating(false)} countries={countries} country={effectiveCountry ?? ''} countryName={countryName} home={home}
        cities={(data?.cities?.length ? data.cities : near?.cities ?? []).map((c) => c.name)}
        onCountry={(code) => { chooseCountry(code); chooseHome('', code); }} onHome={(name) => chooseHome(name)}
        onBoth={(code, name) => { chooseCountry(code); chooseHome(name, code); }} />
      <SaveSync />
    </div>
  );
}

const chipLink = 'inline-flex h-9 items-center rounded-full border border-ds-line-strong bg-ds-surface-raised px-3.5 text-[0.8125rem] font-semibold text-ds-ink hover:border-ds-ink';

function Count({ n }: { n: number }) {
  return <span className="text-[0.75rem] font-medium text-ds-ink-muted">{n}</span>;
}

/* --------------------------------- feed --------------------------------- */

function Feed({ tab, data, items, near, world, countryName, country, home, noun, onView, onPickPlace, empty }: {
  tab: Tab; data: Result | null; items: Card[]; near: Result | null; world: Result | null; countryName: string; country: string; home: string; noun: string;
  onView: (patch: Record<string, string | null>) => void; onPickPlace: () => void; empty: ReactNode;
}) {
  if (!data) {
    return (
      <div className="px-[var(--ds-gutter)] py-5" aria-busy="true" aria-label="Loading">
        <div className="mb-6 aspect-[16/10] animate-pulse rounded-ds-lg bg-ds-surface-sunken sm:aspect-[2/1] lg:aspect-[3/1]" />
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
      </div>
    );
  }
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const key = (c: Card) => `${c.type}-${c.id}`;
  // A: Featured — only records the team marked featured, from your country first.
  const featured = [...items, ...(near?.items ?? []), ...(world?.items ?? [])].filter((c) => c.featured && !seen.has(key(c)) && seen.add(key(c))).slice(0, 6);
  const notFeatured = (c: Card) => !featured.some((f) => key(f) === key(c));
  // B: Upcoming — dated, soonest first (Activities and Events).
  const upcoming = tab === 'communities' ? [] : items.filter((c) => c.startsAt && c.startsAt >= now && notFeatured(c)).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')).slice(0, 10);
  // Communities: the official ones keep their own row.
  const official = tab === 'communities' ? items.filter((c) => c.official && notFeatured(c)).slice(0, 10) : [];
  // C: Around you — nearest first, within your country here (View all continues abroad).
  const around = (near?.items ?? []).filter((c) => !c.global && c.countryCode === country && notFeatured(c)).slice(0, 10);
  // D: Worldwide — outside your country (every country when none is chosen).
  const away = (country ? world?.items ?? [] : items.filter(notFeatured)).slice(0, 10);
  const dated = tab !== 'communities';

  if (items.length === 0 && away.length === 0 && featured.length === 0) {
    return <EmptyState className="mx-[var(--ds-gutter)] mt-6 rounded-ds-lg border border-dashed border-ds-line" icon={<DsIcon.explore size={22} />} title={`No ${noun} ${country ? `in ${countryName} ` : ''}yet.`} body={country ? 'Explore another country or check back later.' : 'Check back later.'} action={empty} />;
  }
  const aroundLead = (c: Card) => {
    // Distances only from a city the member chose (a country's centre point would mislead).
    const d = home ? distanceLine(c, home) : null;
    const where = c.city ?? c.where;
    return d?.startsWith('In ') ? d : [d, where].filter(Boolean).join(' · ') || undefined;
  };

  return (
    <div data-testid="explore-feed" className="enh-fade-in">
      {featured.length > 0 && <FeaturedRail items={featured} />}

      {upcoming.length > 0 && (
        <RailSection id="feed-upcoming" icon={<DsIcon.calendar size={20} />} title="Upcoming" context={`Soonest first · ${country ? countryName : 'all countries'}`}
          onViewAll={() => onView(tab === 'activities' ? { view: 'upcoming' } : { all: '1' })} per={{ base: 1.15, sm: 2.2, md: 3.2, lg: 4.2 }}>
          {upcoming.map((c, i) => <ExploreCard key={key(c)} c={c} priority={i === 0 && featured.length === 0} />)}
        </RailSection>
      )}

      {official.length > 0 && (
        <RailSection id="feed-official" icon={<DsIcon.check size={20} />} title="Official communities" context="Run by the Enhakkore team" per={{ base: 1.15, sm: 2.2, md: 3.2, lg: 4.2 }}>
          {official.map((c) => <ExploreCard key={key(c)} c={c} />)}
        </RailSection>
      )}

      {country && (
        <RailSection id="feed-around" icon={<DsIcon.location size={20} />} title="Around you" per={{ base: 1.18, sm: 2.25, md: 3.25, lg: 4.25 }}
          context={<span className="inline-flex min-w-0 items-center gap-1">{home ? `Closest to ${home} first` : `Across ${countryName}`} · <button type="button" onClick={onPickPlace} className="min-h-6 font-semibold text-ds-primary underline-offset-2 hover:underline" data-testid="explore-around-place">{home ? 'Change' : 'Pick your city'}</button></span>}
          onViewAll={near && near.total > 0 ? () => onView({ view: 'near' }) : undefined}
          fallback={near === null ? (
            <ul className="grid grid-cols-2 gap-3 px-[var(--ds-gutter)] md:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 2 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
          ) : around.length === 0 ? (
            <p className="mx-[var(--ds-gutter)] rounded-ds-md border border-dashed border-ds-line px-4 py-5 text-[0.875rem] text-ds-ink-muted">
              Nothing in {countryName} yet.{near.total > 0 ? <> <button type="button" className="font-semibold text-ds-primary hover:underline" onClick={() => onView({ view: 'near' })}>See the nearest, in other countries</button>.</> : null}
            </p>
          ) : null}>
          {around.map((c) => <ExploreCard key={key(c)} c={c} shape="wide" showAction={false} lead={aroundLead(c)} />)}
        </RailSection>
      )}

      {away.length > 0 && (
        <RailSection id="feed-world" icon={<GlobeIcon />} title="Discover worldwide" context={country ? `Outside ${countryName}` : 'Every country'} per={{ base: 1.18, sm: 2.25, md: 3.25, lg: 4.25 }}
          onViewAll={() => onView(country ? { view: 'world' } : { all: '1' })}>
          {away.map((c) => <ExploreCard key={key(c)} c={c} shape="wide" showAction={false} lead={c.countryCode && !c.global ? `${flag(c.countryCode)} ${placeLine(c)}` : placeLine(c) ?? undefined} />)}
        </RailSection>
      )}

      {items.length > 0 && (
        <div className="flex justify-center px-[var(--ds-gutter)] pt-4">
          <Button variant="secondary" onClick={() => onView({ all: '1' })} data-testid="explore-view-everything" icon={<DsIcon.explore size={18} />}>View all {data.total} {noun}{country ? ` in ${countryName}` : ''}</Button>
        </div>
      )}
    </div>
  );
}

function GlobeIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" /></svg>;
}

/** A titled carousel: icon, title, one quiet line, arrows (md+) and View all; the track runs edge to edge with gutter padding. */
function RailSection({ id, icon, title, context, onViewAll, per, children, fallback }: { id: string; icon: ReactNode; title: string; context?: ReactNode; onViewAll?: () => void; per: CarouselPer; children: ReactNode[]; fallback?: ReactNode }) {
  const api = useCarousel();
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="pt-6 md:pt-8">
      <div className="mb-2 flex items-end justify-between gap-3 px-[var(--ds-gutter)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-ds-primary">{icon}</span>
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="truncate text-[1.125rem] font-bold tracking-[-0.01em] text-ds-ink md:text-[1.25rem]">{title}</h2>
            {context && <p className="truncate text-[0.8125rem] text-ds-ink-muted">{context}</p>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {!fallback && <CarouselArrows api={api} label={title} />}
          {onViewAll && (
            <button type="button" onClick={onViewAll} aria-label={`View all: ${title}`} className="-mr-2 inline-flex min-h-11 items-center gap-1 rounded-full px-2 text-[0.875rem] font-semibold text-ds-primary hover:bg-ds-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus" data-testid={`${id}-viewall`}>
              View all <DsIcon.arrowRight size={16} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>
      {fallback ?? (
        <>
          <CarouselTrack api={api} label={title} per={per} testId={`${id}-track`}>{children}</CarouselTrack>
          <CarouselDots api={api} />
        </>
      )}
    </section>
  );
}

/** Featured: one hero on its own; several become a carousel with arrows at the sides (md+) and position dots. */
function FeaturedRail({ items }: { items: Card[] }) {
  const api = useCarousel();
  const many = items.length > 1;
  return (
    <section aria-labelledby="feed-featured-title" id="feed-featured" className="relative pt-4 md:pt-5">
      <h2 id="feed-featured-title" className="sr-only">Featured</h2>
      {/* From lg one hero shows at a time; the gap equals the gutter there, so no sliver of the next hero shows at the edge. */}
      <CarouselTrack api={api} label="Featured" per={many ? { base: 1.1, sm: 1.12, md: 1.08, lg: 1 } : { base: 1 }} testId="feed-featured-track" className="lg:[--rail-gap:var(--ds-gutter)]">
        {items.map((c, i) => <FeatureStory key={`${c.type}-${c.id}`} c={c} priority={i === 0} />)}
      </CarouselTrack>
      {many && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-[calc(50%+0.5rem)] hidden -translate-y-1/2 justify-between px-1 md:flex lg:px-2">
            <span className="pointer-events-auto"><CarouselArrowOne api={api} dir="prev" /></span>
            <span className="pointer-events-auto"><CarouselArrowOne api={api} dir="next" /></span>
          </div>
          <CarouselDots api={api} />
        </>
      )}
    </section>
  );
}

function CarouselArrowOne({ api, dir }: { api: ReturnType<typeof useCarousel>; dir: 'prev' | 'next' }) {
  const disabled = dir === 'prev' ? !api.canPrev : !api.canNext;
  return (
    <button type="button" onClick={dir === 'prev' ? api.prev : api.next} disabled={disabled} aria-label={dir === 'prev' ? 'Previous featured' : 'Next featured'} data-testid={`featured-${dir}`}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/45 text-white backdrop-blur-md transition-[opacity,transform] duration-[var(--ds-dur-base)] hover:bg-black/60 motion-safe:active:scale-90 disabled:pointer-events-none disabled:opacity-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      {dir === 'prev' ? <DsIcon.back size={18} /> : <DsIcon.chevronRight size={19} strokeWidth={2.2} />}
    </button>
  );
}

/* ------------------------------- listing -------------------------------- */

function Listing({ title, subtitle, onBack, data, items, noun, q, city, mode, home, onSearch, onClearCity, onMore, loadingMore, empty }: {
  title: string; subtitle: string; onBack: () => void; data: Result | null; items: Card[]; noun: string; q: string; city: string; mode: 'plain' | 'near' | 'world'; home: string;
  onSearch: (q: string) => void; onClearCity: () => void; onMore: () => void; loadingMore: boolean; empty: ReactNode;
}) {
  const [text, setText] = useState(q);
  useEffect(() => setText(q), [q]);
  return (
    <section className="pt-3" aria-labelledby="explore-listing-title" data-testid="explore-listing">
      <div className="flex items-center gap-1">
        <button type="button" onClick={onBack} aria-label="Back to Explore" className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ds-ink hover:bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-ds-focus" data-testid="explore-back">
          <DsIcon.back size={22} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 id="explore-listing-title" className="truncate text-[1.0625rem] font-bold md:text-[1.1875rem]">{title}</h2>
          <p className="truncate text-[0.8125rem] text-ds-ink-muted" data-testid="explore-count">{data ? `${data.total} ${data.total === 1 ? singular(noun) : noun} · ` : ''}{subtitle}</p>
        </div>
      </div>
      <form className="mt-2 flex items-center gap-2" role="search" onSubmit={(e) => { e.preventDefault(); onSearch(text.trim()); }}>
        <label className="relative min-w-0 flex-1 md:max-w-md">
          <span className="sr-only">Search {noun}</span>
          <DsIcon.search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ds-ink-muted" />
          <input value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="search" placeholder={`Search ${noun}`} data-testid="explore-search" className="h-10 w-full rounded-full border border-ds-line bg-ds-surface-raised pl-10 pr-4 text-[0.875rem] text-ds-ink outline-none transition-colors placeholder:text-ds-ink-muted focus:border-ds-primary" />
        </label>
        {q && <ClearChip label={`Clear search ${q}`} onClear={() => onSearch('')}>“{q}”</ClearChip>}
        {city && <ClearChip label={`Clear city ${city}`} onClear={onClearCity}>{city}</ClearChip>}
      </form>
      <div className="mt-4" aria-live="polite">
        {!data ? (
          <ul className="grid grid-cols-2 gap-x-3 gap-y-5 md:grid-cols-3 lg:grid-cols-4" aria-label="Loading">{Array.from({ length: 8 }, (_, i) => <li key={i}><CardSkeleton /></li>)}</ul>
        ) : items.length ? (
          <>
            <ul className="grid grid-cols-1 gap-x-4 gap-y-7 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4" data-testid="explore-list">
              {items.map((c) => (
                <li key={`${c.type}-${c.id}`} data-testid="explore-card" data-distance={c.distanceKm ?? ''} data-country={c.countryCode ?? ''}>
                  <ExploreCard c={c} lead={mode === 'near' ? [home ? distanceLine(c, home) ?? 'Distance unknown' : null, placeLine(c)].filter(Boolean).join(' · ') : mode === 'world' && c.countryCode && !c.global ? `${flag(c.countryCode)} ${placeLine(c)}` : undefined} />
                </li>
              ))}
            </ul>
            {data.hasMore && <div className="mt-8 flex justify-center"><Button variant="secondary" onClick={onMore} disabled={loadingMore} data-testid="explore-more">{loadingMore ? 'Loading…' : 'Show more'}</Button></div>}
          </>
        ) : empty}
      </div>
    </section>
  );
}

function ClearChip({ label, onClear, children }: { label: string; onClear: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClear} aria-label={label} className="inline-flex h-9 max-w-[40%] shrink-0 items-center gap-1.5 rounded-full bg-ds-primary-soft px-3.5 text-[0.8125rem] font-semibold text-ds-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus">
      <span className="truncate">{children}</span><DsIcon.close size={14} strokeWidth={2.2} className="shrink-0" />
    </button>
  );
}

/* ------------------------------- location -------------------------------- */

/**
 * Your location: a country (searchable list) and, optionally, your city —
 * cities with listings first, or any city in the country by name (the
 * worldwide city list the location pickers use). "Use my current location"
 * asks the browser only when tapped, and only the nearest city is kept.
 */
function LocationSheet({ open, onClose, countries, country, countryName, home, cities, onCountry, onHome, onBoth }: {
  open: boolean; onClose: () => void; countries: { code: string; name: string }[]; country: string; countryName: string; home: string; cities: string[];
  onCountry: (code: string) => void; onHome: (name: string) => void; onBoth: (code: string, name: string) => void;
}) {
  const [step, setStep] = useState<'city' | 'country'>('city');
  const [find, setFind] = useState('');
  const [cityFind, setCityFind] = useState('');
  const [found, setFound] = useState<string[]>([]);
  const [geo, setGeo] = useState<'idle' | 'busy' | 'denied' | 'failed'>('idle');
  useEffect(() => { if (open) { setStep(country ? 'city' : 'country'); setFind(''); setCityFind(''); setGeo('idle'); } }, [open, country]);
  useEffect(() => {
    const text = cityFind.trim();
    if (!country || text.length < 2) { setFound([]); return; }
    const t = setTimeout(() => {
      void api.get<{ items: { name: string }[] }>(`/public/geo/cities?country=${country}&q=${encodeURIComponent(text)}`).then((r) => setFound([...new Set(r.items.map((c) => c.name))].slice(0, 8))).catch(() => setFound([]));
    }, 200);
    return () => clearTimeout(t);
  }, [cityFind, country]);
  const list = countries.filter((c) => !find.trim() || c.name.toLowerCase().includes(find.trim().toLowerCase()) || c.code === find.trim().toUpperCase());
  const locate = () => {
    if (!navigator.geolocation) { setGeo('failed'); return; }
    setGeo('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void api.get<{ country: string; city: { name: string } }>(`/public/geo/nearest?lat=${pos.coords.latitude.toFixed(3)}&lng=${pos.coords.longitude.toFixed(3)}`)
          .then((r) => { onBoth(r.country, r.city.name); setGeo('idle'); onClose(); })
          .catch(() => setGeo('failed'));
      },
      (err) => setGeo(err.code === err.PERMISSION_DENIED ? 'denied' : 'failed'),
      { maximumAge: 600_000, timeout: 10_000 },
    );
  };
  const row = 'flex min-h-12 w-full items-center gap-3 rounded-ds-sm px-2 text-left text-[0.9375rem] text-ds-ink hover:bg-ds-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

  return (
    <Sheet open={open} onClose={onClose} title="Your location" description="Explore shows what is around this place first. It stays on this device." footer={<Button className="ml-auto" onClick={onClose} data-testid="explore-location-done">Done</Button>}>
      <div className="pt-1" data-testid="explore-location-sheet">
        <button type="button" onClick={locate} disabled={geo === 'busy'} className="flex min-h-12 w-full items-center gap-3 rounded-ds-md border border-ds-line px-3 text-left text-[0.875rem] font-semibold text-ds-ink hover:border-ds-line-strong">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-ds-coral-soft text-ds-coral-ink"><DsIcon.location size={17} /></span>
          {geo === 'busy' ? 'Finding your city…' : 'Use my current location'}
        </button>
        {geo === 'denied' && <p className="mt-1.5 text-[0.8125rem] text-ds-ink-muted">Location access is off for this site. Pick your place below instead.</p>}
        {geo === 'failed' && <p className="mt-1.5 text-[0.8125rem] text-ds-ink-muted">Your location could not be found. Pick your place below instead.</p>}

        <div className="mt-5 flex items-center justify-between gap-2">
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Country</p>
          {step === 'city' && <button type="button" onClick={() => setStep('country')} className="min-h-11 text-[0.8125rem] font-semibold text-ds-primary-strong" data-testid="explore-change-country">Change</button>}
        </div>
        {step === 'city' ? (
          <p className="flex min-h-11 items-center gap-2 text-[0.9375rem] font-semibold">{flag(country)} {countryName}</p>
        ) : (
          <div data-testid="explore-country">
            <label className="relative block">
              <span className="sr-only">Find a country</span>
              <DsIcon.search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ds-ink-muted" />
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a country" className="h-11 w-full rounded-ds-md border border-ds-line-strong bg-ds-surface-raised pl-9 pr-3 text-[0.9375rem] text-ds-ink outline-none focus:border-ds-primary" data-testid="explore-country-find" />
            </label>
            <ul className="mt-2 max-h-[40svh] overflow-y-auto">
              <li><button type="button" className={row} onClick={() => { onCountry(''); onClose(); }} aria-pressed={!country}>🌍 <span className="flex-1">All countries</span>{!country && <DsIcon.check size={17} className="text-ds-primary-strong" />}</button></li>
              {list.map((c) => (
                <li key={c.code}><button type="button" className={row} onClick={() => { onCountry(c.code); setStep('city'); }} aria-pressed={country === c.code} data-testid={`explore-country-${c.code}`}>
                  <span>{flag(c.code)}</span><span className="flex-1">{c.name}</span>{country === c.code && <DsIcon.check size={17} className="text-ds-primary-strong" />}
                </button></li>
              ))}
            </ul>
          </div>
        )}

        {step === 'city' && country && (
          <fieldset className="mt-5">
            <legend className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Your city (optional)</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              <FilterChip selected={!home} onToggle={() => onHome('')}>Anywhere in {countryName}</FilterChip>
              {[...new Set([...(home ? [home] : []), ...cities])].map((name) => <FilterChip key={name} selected={home === name} onToggle={(on) => onHome(on ? name : '')} data-testid="explore-home-city">{name}</FilterChip>)}
            </div>
            <label className="relative mt-3 block">
              <span className="sr-only">Find your city</span>
              <DsIcon.search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ds-ink-muted" />
              <input value={cityFind} onChange={(e) => setCityFind(e.target.value)} placeholder={`Another city in ${countryName}`} className="h-11 w-full rounded-ds-md border border-ds-line-strong bg-ds-surface-raised pl-9 pr-3 text-[0.9375rem] text-ds-ink outline-none focus:border-ds-primary" data-testid="explore-city-find" />
            </label>
            {found.length > 0 && (
              <ul className="mt-1">
                {found.map((name) => <li key={name}><button type="button" className={row} onClick={() => { onHome(name); setCityFind(''); }}><DsIcon.location size={16} className="text-ds-ink-muted" />{name}</button></li>)}
              </ul>
            )}
          </fieldset>
        )}
      </div>
    </Sheet>
  );
}
