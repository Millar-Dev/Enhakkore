import type { Metadata } from 'next';
import Link from 'next/link';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { MiniCard, MiniRow, RecommendedMini, SportsRow } from '@/components/xp/SportsUI';
import { SUB_ICON, type CommunityTileData, type XpRows } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Sports & Fitness', description: 'Stay active, join communities, find teams and take part in exciting activities.' };
export const revalidate = 10;
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => !!v) as [string, string][]).toString();

/**
 * Sports & Fitness — browse straight away: search, the three shortcuts,
 * Browse Sports, then compact rows (Featured, Recommended, Upcoming,
 * Popular) and Discover More. Choosing a sport shows its communities and
 * activities here.
 */
export default async function SportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['sport', 'q']);
  const [data, communities] = await Promise.all([
    apiGet<XpRows & { subcategories: { slug: string; name: string }[] }>(`/public/xp/sections/SPORTS?${qs({ category: params.sport, q: params.q })}`, 10),
    params.sport || params.q ? apiGet<{ items: CommunityTileData[] }>(`/public/xp/communities?${qs({ section: 'SPORTS', category: params.sport, q: params.q })}`, 30) : null,
  ]);
  const rows = data ?? { featured: [], recommended: [], upcoming: [], popular: [], total: 0, subcategories: [] };
  const sport = rows.subcategories.find((s) => s.slug === params.sport);
  const seeAll = (filter?: string) => `/experiences/sports/activities?${qs({ filter, sport: params.sport })}`;
  return (
    <PublicShell app footer={false}>
      <AppBar title="Sports & Fitness" back="/experiences" />
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-2 text-ds-ink sm:px-6">
        <p className="text-[0.95rem] text-ds-ink">Stay active, join communities, find teams and take part in exciting activities.</p>
        <form action="/experiences/sports" role="search" className="mt-3 flex h-12 items-center gap-2 rounded-full border border-ds-line bg-ds-surface-raised px-4 shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
          {params.sport && <input type="hidden" name="sport" value={params.sport} />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0b0e16" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input name="q" type="search" defaultValue={params.q ?? ''} placeholder="Search sports, activities and communities" aria-label="Search sports, activities and communities" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-ds-ink-muted" />
        </form>

        <ul className="mt-4 grid grid-cols-3 gap-2">
          {[
            { href: '/experiences/sports/activities', label: 'Activities', icon: '🏃', tone: 'bg-ds-success-soft text-ds-success' },
            { href: '/experiences/sports/communities', label: 'Communities', icon: '👥', tone: 'bg-ds-primary-soft text-ds-primary-strong' },
            { href: '/experiences/sports/clubs', label: 'Teams & Clubs', icon: '🏆', tone: 'bg-ds-primary-soft text-ds-primary-strong' },
          ].map((s) => (
            <li key={s.href}><Link href={s.href} className={`flex h-[4.25rem] flex-col items-center justify-center gap-0.5 rounded-2xl text-[0.8rem] font-bold ${s.tone}`}><span aria-hidden className="text-xl">{s.icon}</span>{s.label}</Link></li>
          ))}
        </ul>

        <section className="mt-6">
          <h2 className="mb-2.5 text-[1.15rem] font-extrabold tracking-tight">Browse Sports</h2>
          <SportsRow sports={rows.subcategories} active={params.sport} />
        </section>

        {(sport || params.q) && (
          <section className="mt-7">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="text-[1.15rem] font-extrabold tracking-tight">{params.q ? `Communities for “${params.q}”` : `${sport!.name} communities`}</h2>
              <Link href={`/experiences/sports/communities?${qs({ sport: params.sport, q: params.q })}`} className="inline-flex min-h-10 items-center text-sm font-bold text-ds-primary-strong">See all</Link>
            </div>
            {communities?.items.length ? (
              <div className="no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
                {communities.items.slice(0, 12).map((c) => (
                  <Link key={c.id} href={c.href} prefetch={false} className="block w-[42vw] max-w-[11.5rem] shrink-0 snap-start sm:w-[11.5rem]">
                    <div className="relative aspect-square overflow-hidden rounded-2xl bg-gradient-to-br from-[#217a4d] to-[#1a6340]">
                      {c.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.image} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : <span aria-hidden className="flex h-full items-center justify-center text-5xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>}
                      <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[0.68rem] font-bold text-white">👥 {c.members}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[0.88rem] font-bold leading-tight">{c.name}</p>
                  </Link>
                ))}
              </div>
            ) : <p className="text-sm text-ds-ink-muted">No communities for this yet. <Link href="/experiences/suggest?section=SPORTS" className="font-semibold underline">Request one</Link>.</p>}
          </section>
        )}

        {rows.featured.length > 0 && <MiniRow title="Featured Activities" href={seeAll()}>{rows.featured.map((c) => <MiniCard key={c.id} card={c} />)}</MiniRow>}
        <RecommendedMini path={`/public/xp/sections/SPORTS?${qs({ category: params.sport })}`} />
        <MiniRow title="Upcoming Activities" href={seeAll('upcoming')}>
          {rows.upcoming.length ? rows.upcoming.map((c) => <MiniCard key={c.id} card={c} />) : (
            <div className="w-full rounded-2xl border border-dashed border-ds-line p-6 text-center">
              <p className="font-bold">No activities yet</p>
              <p className="mt-1 text-sm text-ds-ink-muted">No activities yet. Join a sports group and organise the first one!</p>
              <Link href="/experiences/sports/communities" className="mt-3 inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Browse Communities</Link>
            </div>
          )}
        </MiniRow>
        {rows.popular.length > 0 && <MiniRow title="Popular Activities" href={seeAll()}>{rows.popular.map((c) => <MiniCard key={c.id} card={c} />)}</MiniRow>}

        <section className="mt-7">
          <h2 className="mb-2.5 text-[1.15rem] font-extrabold tracking-tight">Discover More</h2>
          <ul className="grid gap-2 sm:grid-cols-3">
            {[
              { href: '/experiences/sports/activities?filter=following', icon: '⭐', t: 'Following', b: 'Activities from people and groups you follow' },
              { href: '/experiences/create?type=activity', icon: '➕', t: 'Create Activity', b: 'Organise one from your group' },
              { href: '/experiences/suggest?section=SPORTS', icon: '💡', t: 'Request a Community', b: 'Can’t find your sport? Tell us' },
            ].map((x) => (
              <li key={x.href}><Link href={x.href} className="flex min-h-[3.75rem] items-center gap-3 rounded-2xl border border-ds-line px-4 py-2"><span aria-hidden className="text-xl">{x.icon}</span><span className="min-w-0 flex-1"><span className="block text-sm font-bold">{x.t}</span><span className="block truncate text-xs text-ds-ink-muted">{x.b}</span></span><span aria-hidden>›</span></Link></li>
            ))}
          </ul>
        </section>
      </div>
    </PublicShell>
  );
}
