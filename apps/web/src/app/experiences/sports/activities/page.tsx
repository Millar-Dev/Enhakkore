import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { RecommendedRow } from '@/components/xp/XpClient';
import { DiscoverMore, PRIMARY, ROW_ITEM, SECONDARY, XpCard, XpEmpty, XpIntro, XpRow, XpSearch, type XpRows } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Sports Activities' };
export const revalidate = 30;
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => !!v) as [string, string][]).toString();

/**
 * Sports activities. Every one is organised by a member inside a group of a
 * national community — never standalone. Empty until members create them.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['q', 'country', 'category']);
  const query = qs(params);
  const data = (await apiGet<XpRows & { subcategories: { name: string; slug: string }[] }>(`/public/xp/sections/SPORTS?${query}`, 30)) ?? { featured: [], recommended: [], upcoming: [], popular: [], total: 0, subcategories: [] };
  const activities = (list: XpRows['upcoming']) => list.filter((x) => x.type === 'ACTIVITY');
  const upcoming = activities(data.upcoming);
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="min-h-[70svh] bg-white text-[#222]">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="mb-2 text-sm"><Link href="/experiences/sports" className="inline-flex min-h-10 items-center font-semibold text-[#717171]">← Sports & Fitness</Link></nav>
          <XpIntro section="SPORTS" kicker="Sports & Fitness" title="Activities Center" blurb="Runs, games and training sessions organised by members in their community groups.">
            <XpSearch action="/experiences/sports/activities" placeholder="Search activities (e.g., jogging, football)" q={params.q} country={params.country} hidden={{ category: params.category }}
              filters={<label className="grid gap-1 text-sm font-semibold">Sport<select name="category" defaultValue={params.category ?? ''} className="h-11 rounded-xl border border-[#ddd] px-3"><option value="">All sports</option>{data.subcategories.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}</select></label>} />
          </XpIntro>

          {activities(data.featured).length > 0 && <XpRow title="Featured Activities" icon="⭐">{activities(data.featured).map((x) => <li key={x.id} className={ROW_ITEM}><XpCard card={x} dark /></li>)}</XpRow>}
          <RecommendedRow path={`/public/xp/sections/SPORTS?${query}`} title="Recommended Activities" />
          <XpRow title="Upcoming Activities" icon="📅">
            {upcoming.length ? upcoming.map((x) => <li key={x.id} className={ROW_ITEM}><XpCard card={x} /></li>) : (
              <li className="w-full">
                <XpEmpty title="No activities yet" body="No activities yet. Join a sports group and organise the first one!">
                  <Link href="/experiences/sports/communities" className={SECONDARY}>Browse Communities</Link>
                  <Link href="/experiences/create?type=activity" className={PRIMARY}>Create Activity</Link>
                </XpEmpty>
              </li>
            )}
          </XpRow>
          {activities(data.popular).length > 0 && <XpRow title="Popular Activities" icon="🔥">{activities(data.popular).map((x) => <li key={x.id} className={ROW_ITEM}><XpCard card={x} /></li>)}</XpRow>}
          <DiscoverMore items={[
            { href: '/experiences/discover?near=1', title: 'Nearby', body: 'Activities near you', icon: '📍', tone: 'bg-[#fff0f4]' },
            { href: '/experiences/sports/communities', title: 'Communities', body: 'Join a group to take part', icon: '👥', tone: 'bg-[#eef5ff]' },
            { href: '/experiences/create?type=activity', title: 'Create Activity', body: 'From inside your group', icon: '➕', tone: 'bg-[#ecfbf1]' },
          ]} />
        </div>
      </div>
    </PublicShell>
  );
}
