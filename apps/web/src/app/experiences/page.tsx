import type { Metadata } from 'next';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { RecommendedRow } from '@/components/xp/XpClient';
import { CategoryTiles, DiscoverMore, ROW_ITEM, XpCard, XpEmpty, XpIntro, XpRow, XpSearch, PRIMARY, type XpRows } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';
import { EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import Link from 'next/link';
import { Select } from '@/components/ui/Select';

export const metadata: Metadata = {
  title: 'Experiences',
  description: 'Sports, entertainment, arts, learning, events and nightlife — discover, join and create experiences.',
};
export const revalidate = 30;

/**
 * Experiences home, in order: introduction with search, the six categories,
 * Recommended for You, Upcoming, Discover More, then Popular. Every row reads
 * the same records; nothing is padded with invented content.
 */
export default async function ExperiencesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['q', 'country', 'section']);
  const query = new URLSearchParams(Object.entries({ q: params.q, country: params.country }).filter(([, v]) => !!v) as [string, string][]);
  const rows = (await apiGet<XpRows>(`/public/xp/home?${query}`, 30)) ?? { featured: [], recommended: [], upcoming: [], popular: [], total: 0 };
  const searching = !!params.q;

  return (
    <PublicShell app footer={false}>
      <AppBar title="Experiences" />
      <div className="min-h-[70svh] bg-white text-[#222]">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <XpIntro kicker="Experiences" title="Discover Experiences" blurb="Sports, entertainment, arts, learning, events and nightlife — discover, join and create, all in one place.">
            <XpSearch
              action="/experiences"
              placeholder="Search experiences, events, activities or categories…"
              q={params.q}
              country={params.country}
              filters={
                <label className="grid gap-1 text-sm font-semibold">Category
                  <Select name="section" defaultValue={params.section ?? ''} className="h-11 rounded-xl border border-[#ddd] px-3">
                    <option value="">All categories</option>
                    {EXPERIENCE_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </Select>
                </label>
              }
            />
          </XpIntro>

          {params.section && !searching && (
            <p className="mt-4 text-sm"><Link className="font-bold text-[#E31C5F] underline" href={`/experiences/${params.section.toLowerCase()}`}>Open {EXPERIENCE_CATEGORIES.find((c) => c.key === params.section)?.label} →</Link></p>
          )}

          {searching ? (
            <section className="mt-8">
              <h2 className="mb-4 text-[1.25rem] font-extrabold">Results for “{params.q}”</h2>
              {rows.upcoming.length ? (
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{rows.upcoming.map((c) => <li key={`${c.type}-${c.id}`}><XpCard card={c} /></li>)}</ul>
              ) : (
                <XpEmpty title="Nothing matches yet" body="Try another word, another country, or browse the categories." />
              )}
            </section>
          ) : (
            <>
              <section className="mt-7">
                <div className="mb-3 flex items-end justify-between">
                  <h2 className="text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]">Explore by Category</h2>
                </div>
                <CategoryTiles />
              </section>

              <RecommendedRow path={`/public/xp/home?${query}`} />

              <XpRow title="Upcoming Experiences" icon="📅" href="/experiences/discover">
                {rows.upcoming.length ? rows.upcoming.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} /></li>) : (
                  <li className="w-full"><XpEmpty title="Nothing scheduled yet" body="Be the first: host a Social & Nightlife experience, or join a community group and organise an activity.">
                    <Link href="/experiences/create" className={PRIMARY}>Create an experience</Link>
                  </XpEmpty></li>
                )}
              </XpRow>

              <DiscoverMore
                items={[
                  { href: '/experiences/discover?near=1', title: 'Nearby Experiences', body: 'Find what’s happening around you', icon: '📍', tone: 'bg-[#fff0f4]' },
                  { href: '/experiences/communities', title: 'Communities', body: 'Join interest-based communities', icon: '👥', tone: 'bg-[#eef5ff]' },
                  { href: '/experiences/create', title: 'Create Experience', body: 'Host an event, activity or party', icon: '➕', tone: 'bg-[#ecfbf1]' },
                ]}
              />

              {rows.popular.length > 0 && (
                <XpRow title="Trending Now" icon="🔥">
                  {rows.popular.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} dark /></li>)}
                </XpRow>
              )}
            </>
          )}
        </div>
      </div>
    </PublicShell>
  );
}
