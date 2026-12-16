import type { Metadata } from 'next';
import Link from 'next/link';
import { EXPLORE_SECTIONS } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { ExploreGlobe } from '@/components/maps/ExploreGlobe';
import { ChipRow, InfiniteFeed, PersonalRows, WishHeart, WishlistHost } from '@/components/explore/BnbClient';
import { BnbCard, BnbIcon, BnbRow, DestinationCard, ROW_ITEM, type BnbPlace } from '@/components/explore/BnbUI';
import { getCatalogue, getList, pick } from '@/lib/public';

export const metadata: Metadata = {
  title: 'Explore',
  description: 'Stays, food and dining, venues and event spaces, places and attractions — every listing with photos.',
};
export const revalidate = 60;

type Place = BnbPlace & { city?: { name: string; slug?: string } | null };

/** How each category titles its rows: "Places to stay in Arusha". */
const ROW_TITLE: Record<string, (where: string) => string> = {
  STAYS: (w) => `Places to stay in ${w}`,
  FOOD: (w) => `Food & dining in ${w}`,
  VENUES: (w) => `Venues & event spaces in ${w}`,
  ATTRACTIONS: (w) => `Things to see in ${w}`,
};
const SHORT: Record<string, string> = { STAYS: 'Stays', FOOD: 'Food & dining', VENUES: 'Venues', ATTRACTIONS: 'Attractions' };

/** Groups listings by town, biggest groups first. */
function byCity(items: Place[], min = 3) {
  const groups = new Map<string, { name: string; slug?: string; items: Place[] }>();
  for (const p of items) {
    if (!p.city?.name) continue;
    const g = groups.get(p.city.name) ?? { name: p.city.name, slug: p.city.slug, items: [] };
    g.items.push(p);
    groups.set(p.city.name, g);
  }
  return [...groups.values()].filter((g) => g.items.length >= min).sort((a, b) => b.items.length - a.items.length);
}

export default async function ExplorePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['section', 'category', 'q', 'country', 'city', 'go']);

  // Turn-by-turn directions (from a listing's "Directions" button) still open on the map.
  if (params.go) {
    return (
      <PublicShell footer={false}>
        <ExploreGlobe tour={false}>
          <div className="min-h-[70svh]" />
        </ExploreGlobe>
      </PublicShell>
    );
  }

  const active = EXPLORE_SECTIONS.find((s) => s.key === params.section?.toUpperCase());
  const catalogue = await getCatalogue();
  const subcategories = active
    ? catalogue.categories
        .filter((c) => c.kind === 'PLACE' && c.section === active.key)
        .sort((a, b) => {
          const order = active.kinds as readonly string[];
          const ia = order.indexOf(a.name);
          const ib = order.indexOf(b.name);
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        })
    : [];
  const chosenSub = subcategories.find((c) => c.slug === params.category);
  const query: Record<string, string> = Object.fromEntries(Object.entries({ section: active?.key, category: params.category, q: params.q, country: params.country, city: params.city }).filter(([, v]) => !!v)) as Record<string, string>;

  // Rows follow what was clicked: everything, one category, or one subcategory.
  // A town or a search shows the plain list.
  const showRows = !params.q && !params.city;
  const rowSections = active ? [active] : EXPLORE_SECTIONS;
  const scope = { ...(params.country ? { country: params.country } : {}), ...(chosenSub ? { category: chosenSub.slug } : {}) };
  const [feed, trending, ...sectionSamples] = await Promise.all([
    getList<Place>('/public/places', { ...query, pageSize: '24', sort: 'recent' }),
    showRows ? getList<Place>('/public/places', { ...scope, ...(active ? { section: active.key } : {}), pageSize: '12', sort: 'trending' }) : null,
    ...(showRows ? rowSections.map((s) => getList<Place>('/public/places', { section: s.key, pageSize: '60', ...scope })) : []),
  ]);
  const sample = sectionSamples.flatMap((r) => r?.items ?? []);
  const label = chosenSub ? chosenSub.name : active ? SHORT[active.key]! : null;
  const rows = showRows
    ? rowSections.flatMap((s, i) => {
        const items = sectionSamples[i]?.items ?? [];
        const cities = byCity(items, chosenSub ? 2 : 3).slice(0, active ? 5 : 2);
        const out = cities.map((c) => ({
          key: `${s.key}-${c.name}`,
          title: chosenSub ? `${chosenSub.name} in ${c.name}` : ROW_TITLE[s.key]!(c.name),
          href: `/explore?section=${s.key}${chosenSub ? `&category=${chosenSub.slug}` : ''}${c.slug ? `&city=${c.slug}` : ''}`,
          items: c.items.slice(0, 10),
        }));
        // In one category, also a row for each of its subcategories that has places.
        if (active && !chosenSub) {
          for (const sub of subcategories) {
            const its = items.filter((p) => p.category?.slug === sub.slug);
            if (its.length >= 2) out.push({ key: `sub-${sub.slug}`, title: sub.name, href: `/explore?section=${s.key}&category=${sub.slug}`, items: its.slice(0, 10) });
          }
        }
        return out;
      })
    : [];
  // "Destinations for you": the towns with the most listings here, each with one of its pictures.
  const destinations = showRows ? byCity(sample, 2).slice(0, 10) : [];
  const trendingItems = (trending?.items ?? []).filter((p) => p.coverImage);
  const chipHref = (section?: string) => (section ? `/explore?section=${section}` : '/explore');

  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="bnb min-h-[70svh] bg-ds-surface-raised text-ds-ink">
        {/* Search and categories, kept at the top while scrolling. */}
        <div className="sticky top-0 z-30 border-b border-ds-line bg-ds-surface-raised/95 pb-2 pt-3 backdrop-blur">
          <div className="mx-auto max-w-[90rem] px-4 sm:px-6 lg:px-10">
            <form action="/explore" className="mx-auto flex h-14 max-w-xl items-center gap-3 rounded-full border border-ds-line bg-ds-surface-raised px-5 shadow-[0_3px_12px_rgba(0,0,0,0.1)]">
              {active && <input type="hidden" name="section" value={active.key} />}
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0b0e16" strokeWidth="2.6" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input name="q" defaultValue={params.q ?? ''} placeholder="Start your search" aria-label="Search places" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] font-semibold text-ds-ink outline-none placeholder:text-ds-ink" />
            </form>
            <ChipRow label="Categories" className="no-scrollbar -mx-1 mt-2 flex gap-2 overflow-x-auto px-1 py-1.5">
              {[{ key: '', label: 'All' }, ...EXPLORE_SECTIONS.map((s) => ({ key: s.key, label: s.label }))].map((s) => {
                const on = (active?.key ?? '') === s.key;
                return (
                  <Link key={s.key || 'all'} href={chipHref(s.key)} aria-current={on ? 'page' : undefined} className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-[0.875rem] font-semibold transition ${on ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-ink'}`}>
                    <BnbIcon name={s.key || 'ALL'} size={18} />
                    <span className="whitespace-nowrap">{s.key ? SHORT[s.key] : s.label}</span>
                  </Link>
                );
              })}
            </ChipRow>
            {active && subcategories.length > 0 && (
              // Its own row with room above and below, so no chip is cut off under the categories.
              <ChipRow label={`${active.label} types`} className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-1.5">
                <Link href={chipHref(active.key)} aria-current={!chosenSub ? 'page' : undefined} className={`inline-flex min-h-10 shrink-0 items-center rounded-full border px-3.5 text-[0.8125rem] font-medium ${!chosenSub ? 'border-ds-ink bg-ds-surface-sunken text-ds-ink' : 'border-transparent text-ds-ink-muted hover:bg-ds-line'}`}>All {SHORT[active.key]!.toLowerCase()}</Link>
                {subcategories.map((c) => (
                  <Link key={c.slug} href={`/explore?section=${active.key}&category=${c.slug}`} aria-current={chosenSub?.slug === c.slug ? 'page' : undefined} className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[0.8125rem] font-medium ${chosenSub?.slug === c.slug ? 'border-ds-ink bg-ds-surface-sunken text-ds-ink' : 'border-transparent text-ds-ink-muted hover:bg-ds-line'}`}>
                    {c.icon && <span aria-hidden>{c.icon}</span>}{c.name}
                  </Link>
                ))}
              </ChipRow>
            )}
          </div>
        </div>

        <div className="mx-auto max-w-[90rem] px-4 pb-10 pt-4 sm:px-6 lg:px-10">
          {showRows && <PersonalRows section={active?.key} rowItemClass={ROW_ITEM} />}
          {destinations.length >= 2 && (
            <BnbRow title={label ? `Destinations for ${label.toLowerCase()}` : 'Destinations for you'}>
              {destinations.map((d) => (
                <li key={d.name} className={ROW_ITEM}>
                  <DestinationCard
                    name={d.name}
                    count={d.items.length}
                    image={d.items.find((p) => p.coverImage)?.coverImage ?? null}
                    href={`/explore?${new URLSearchParams({ ...(active ? { section: active.key } : {}), ...(chosenSub ? { category: chosenSub.slug } : {}), ...(d.slug ? { city: d.slug } : {}) })}`}
                  />
                </li>
              ))}
            </BnbRow>
          )}
          {trendingItems.length >= 3 && (
            <BnbRow title={label ? `Trending: ${label.toLowerCase()}` : 'Trending on Enhakkore'}>
              {trendingItems.slice(0, 10).map((p) => <li key={p.id} className={ROW_ITEM}><BnbCard place={p} heart={<WishHeart itemId={p.id} image={p.coverImage} />} /></li>)}
            </BnbRow>
          )}
          {rows.map((row) => (
            <BnbRow key={row.key} title={row.title} href={row.href}>
              {row.items.map((p) => <li key={p.id} className={ROW_ITEM}><BnbCard place={p} heart={<WishHeart itemId={p.id} image={p.coverImage} />} /></li>)}
            </BnbRow>
          ))}

          <section className={rows.length ? 'mt-12' : 'mt-4'}>
            <h2 className="mb-4 text-[1.25rem] font-semibold tracking-tight md:text-[1.4rem]">
              {params.q ? `Results for “${params.q}”` : chosenSub ? chosenSub.name : active ? `All ${SHORT[active.key]!.toLowerCase()}` : 'Explore everything'}
              <span className="ml-2 text-[0.9375rem] font-normal text-ds-ink-muted">{feed.total > 1000 ? 'Over 1,000 places' : `${feed.total} place${feed.total === 1 ? '' : 's'}`}</span>
            </h2>
            {feed.items.length ? (
              <InfiniteFeed key={JSON.stringify(query)} initial={feed.items} total={feed.total} query={{ ...query, sort: 'recent' }} big={!!(chosenSub || params.q)} />
            ) : (
              <div className="rounded-2xl border border-ds-line p-8 text-center">
                <p className="font-semibold">No places with photos here yet</p>
                <p className="mt-1 text-sm text-ds-ink-muted">Places appear in Explore as soon as they have pictures. Try another category or town.</p>
                <Link href="/explore" className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-ds-ink px-5 text-sm font-semibold">Clear search</Link>
              </div>
            )}
          </section>
        </div>
        <WishlistHost />
      </div>
    </PublicShell>
  );
}
