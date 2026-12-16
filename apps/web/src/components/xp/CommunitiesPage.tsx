import Link from 'next/link';
import { EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { apiGet } from '@/lib/api';
import { CATEGORY, CommunityTile, DiscoverMore, PRIMARY, ROW_ITEM, SubTiles, XpCard, XpEmpty, XpIntro, XpRow, XpSearch, type CommunityTileData, type XpRows } from './XpUI';
import { Select } from '@/components/ui/Select';

interface CommunityList { items: CommunityTileData[]; featured: CommunityTileData[]; recommended: CommunityTileData[]; popular: CommunityTileData[] }
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => !!v) as [string, string][]).toString();

/**
 * Communities: Sport (or interest) → National Community → Local Groups.
 * The main filter is the COUNTRY; cities live inside a community as groups.
 * Every main community is run by Enhakkore; members create groups inside.
 */
export async function CommunitiesPage({ section, params, base }: { section?: string; params: Record<string, string | undefined>; base: string }) {
  const sectionKey = section ?? params.section;
  const country = params.country ?? 'TZ';
  const [list, subs, activity] = await Promise.all([
    apiGet<CommunityList>(`/public/xp/communities?${qs({ section: sectionKey, category: params.category, country, q: params.q })}`, 60),
    sectionKey ? apiGet<{ subcategories: { id: string; name: string; slug: string }[] } & XpRows>(`/public/xp/sections/${sectionKey}?${qs({ country, category: params.category })}`, 60) : null,
    null,
  ]);
  void activity;
  const data = list ?? { items: [], featured: [], recommended: [], popular: [] };
  const c = sectionKey ? CATEGORY[sectionKey] : null;
  const subcategories = subs?.subcategories ?? [];
  const chosen = subcategories.find((s) => s.slug === params.category);
  const upcomingCommunityActivities = (subs?.upcoming ?? []).filter((x) => x.type === 'ACTIVITY' && x.host);
  const title = c ? (sectionKey === 'SPORTS' ? 'Sports Communities' : `${c.short} Communities`) : 'Communities';

  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="min-h-[70svh] bg-ds-surface-raised text-ds-ink">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="mb-2 text-sm"><Link href={c ? `/experiences/${sectionKey!.toLowerCase()}` : '/experiences'} className="inline-flex min-h-10 items-center font-semibold text-ds-ink-muted">← {c ? c.label : 'Experiences'}</Link></nav>
          <XpIntro section={sectionKey} kicker="Communities" title={title} blurb="Join your country’s community, then the group for your area — or start a new group. Communities are run by Enhakkore.">
            <XpSearch
              action={base}
              placeholder={`Search ${c ? c.short.toLowerCase() + ' ' : ''}communities…`}
              q={params.q}
              country={country}
              hidden={{ category: params.category, section: section ? undefined : params.section }}
              filters={
                <>
                  {!section && (
                    <label className="grid gap-1 text-sm font-semibold">Category
                      <Select name="section" defaultValue={params.section ?? ''} className="h-11 rounded-xl border border-ds-line px-3">
                        <option value="">All</option>
                        {EXPERIENCE_CATEGORIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                      </Select>
                    </label>
                  )}
                  {subcategories.length > 0 && (
                    <label className="grid gap-1 text-sm font-semibold">{sectionKey === 'SPORTS' ? 'Sport' : 'Type'}
                      <Select name="category" defaultValue={params.category ?? ''} className="h-11 rounded-xl border border-ds-line px-3">
                        <option value="">All</option>
                        {subcategories.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
                      </Select>
                    </label>
                  )}
                </>
              }
            />
          </XpIntro>

          {subcategories.length > 0 && (
            <section className="mt-7">
              <h2 className="mb-3 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]">{sectionKey === 'SPORTS' ? 'Browse Sports' : 'Browse'}</h2>
              <SubTiles items={subcategories} hrefFor={(slug) => `${base}?${qs({ category: params.category === slug ? undefined : slug, country: params.country, section: section ? undefined : params.section })}`} active={params.category} />
            </section>
          )}

          {!section && !params.section && (
            <ul className="no-scrollbar -mx-4 mt-6 flex gap-2 overflow-x-auto px-4">
              {EXPERIENCE_CATEGORIES.filter((x) => x.key !== 'EVENTS' && x.key !== 'NIGHTLIFE').map((x) => (
                <li key={x.key}><Link href={`${base}?${qs({ section: x.key, country: params.country })}`} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-ds-line px-4 text-sm font-semibold">{x.label}</Link></li>
              ))}
            </ul>
          )}

          {data.featured.length > 0 && !params.q && (
            <section className="mt-8">
              <h2 className="mb-3 flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>🛡️</span>Featured Communities</h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.featured.map((x) => <li key={x.id}><CommunityTile c={x} /></li>)}</ul>
            </section>
          )}

          <section className="mt-8">
            <h2 className="mb-1 flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>🏅</span>{params.q ? `Results for “${params.q}”` : chosen ? `${chosen.name} communities` : 'Official Communities'}</h2>
            <p className="mb-3 text-sm text-ds-ink-muted">Enhakkore-managed national communities{country ? '' : ''}. Join one, then pick the group for your area.</p>
            {data.items.length ? (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.items.map((x) => <li key={x.id}><CommunityTile c={x} /></li>)}</ul>
            ) : (
              <XpEmpty title="No community here yet" body="Can’t find the community you’re looking for? Request a Community — the Enhakkore team reviews every suggestion.">
                <Link href={`/experiences/suggest?${qs({ section: sectionKey })}`} className={PRIMARY}>Request a Community</Link>
              </XpEmpty>
            )}
          </section>

          {upcomingCommunityActivities.length > 0 && !params.q && (
            <XpRow title="Upcoming Community Activities" icon="📅">
              {upcomingCommunityActivities.map((x) => <li key={x.id} className={ROW_ITEM}><XpCard card={x} /></li>)}
            </XpRow>
          )}

          {data.popular.length > 0 && !params.q && (
            <section className="mt-8">
              <h2 className="mb-3 flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>🔥</span>Popular Communities</h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.popular.slice(0, 6).map((x) => <li key={x.id}><CommunityTile c={x} /></li>)}</ul>
            </section>
          )}

          <DiscoverMore
            items={[
              { href: '/experiences/discover?near=1', title: 'Nearby', body: 'Groups and activities near you', icon: '📍', tone: 'bg-ds-primary-soft' },
              { href: '/chats?tab=groups', title: 'My groups', body: 'Communities you joined are in Chats', icon: '💬', tone: 'bg-ds-primary-soft' },
              { href: `/experiences/suggest?${qs({ section: sectionKey })}`, title: 'Request a Community', body: 'Can’t find the community you’re looking for?', icon: '💡', tone: 'bg-ds-success-soft' },
            ]}
          />
        </div>
      </div>
    </PublicShell>
  );
}
