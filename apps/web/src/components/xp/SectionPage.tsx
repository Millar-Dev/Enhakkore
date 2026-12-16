import Link from 'next/link';
import { notFound } from 'next/navigation';
import { NIGHTLIFE_MAIN } from '@enhakkore/shared';
import { AppBar } from '@/components/layout/AppBar';
import { PublicShell } from '@/components/layout/PublicShell';
import { apiGet } from '@/lib/api';
import { RecommendedRow } from './XpClient';
import { CATEGORY, CommunityTile, DiscoverMore, PRIMARY, ROW_ITEM, SECONDARY, SECTION_PATH, SubTiles, XpCard, XpEmpty, XpIntro, XpRow, XpSearch, type CommunityTileData, type XpRows } from './XpUI';
import { Select } from '@/components/ui/Select';

interface SectionData extends XpRows { section: string; subcategories: { id: string; name: string; slug: string }[] }
interface CommunityList { items: CommunityTileData[]; featured: CommunityTileData[]; recommended: CommunityTileData[]; popular: CommunityTileData[] }

const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => !!v) as [string, string][]).toString();

const TITLES: Record<string, { title: string; blurb: string; search: string }> = {
  SPORTS: { title: 'Sports & Fitness', blurb: 'Stay active, compete and connect with a strong sports community.', search: 'Search sports, activities, communities…' },
  ENTERTAINMENT: { title: 'Entertainment', blurb: 'Movies, anime, music, comedy and live shows — find your people.', search: 'Search movies, music, anime, shows…' },
  ARTS: { title: 'Arts & Creativity', blurb: 'Paint, shoot, dance, write and make things together.', search: 'Search art, photography, dance…' },
  LEARNING: { title: 'Learning & Skills', blurb: 'Study groups, languages, tech, careers and workshops.', search: 'Search study groups, languages, tech…' },
  EVENTS: { title: 'Events', blurb: 'Exclusive events, major occasions, festivals, conferences and more across Tanzania and beyond.', search: 'Search events (concert, award, AICC, tourism…)' },
  NIGHTLIFE: { title: 'Social & Nightlife', blurb: 'Make plans. Meet people. Experience the vibe.', search: 'Search parties, clubs, lounges…' },
};

/**
 * One category of Experiences. Every category uses the same discovery
 * engine (Featured, Recommended, Upcoming, Popular over the same records),
 * shaped for what the category is: Sports has Activities, Communities and
 * Teams & Clubs; Events has its event categories and Host an Event; Social &
 * Nightlife has its party types and Create Experience.
 */
export async function SectionPage({ section, params, categoryPage = false }: { section: string; params: Record<string, string | undefined>; categoryPage?: boolean }) {
  const meta = TITLES[section]!;
  const c = CATEGORY[section]!;
  const path = `/experiences/${SECTION_PATH[section]}`;
  const query = qs({ category: params.category, country: params.country, q: params.q });
  const [data, communities] = await Promise.all([
    apiGet<SectionData>(`/public/xp/sections/${section}?${query}`, 10),
    section === 'EVENTS' || section === 'NIGHTLIFE' ? null : apiGet<CommunityList>(`/public/xp/communities?${qs({ section, category: params.category, country: params.country })}`, 60),
  ]);
  const rows: SectionData = data ?? { section, subcategories: [], featured: [], recommended: [], upcoming: [], popular: [], total: 0 };
  const subs = rows.subcategories;
  const shownSubs = section === 'NIGHTLIFE' ? subs.filter((s) => (NIGHTLIFE_MAIN as readonly string[]).includes(s.name)) : subs;
  const chosen = subs.find((s) => s.slug === params.category);
  // Each category has its own page (Anime & Manga → /experiences/entertainment/anime-manga). Social & Nightlife filters in place: its page addresses are invitations.
  const ownPages = section !== 'NIGHTLIFE';
  const hrefFor = (slug: string) => (ownPages ? `${path}/${slug}${params.country ? `?${qs({ country: params.country })}` : ''}` : `${path}?${qs({ category: params.category === slug ? undefined : slug, country: params.country })}`);
  if (categoryPage && !chosen && data) notFound();
  const featuredTitle = section === 'NIGHTLIFE' ? 'Featured Tonight' : section === 'SPORTS' ? 'Featured Activities' : section === 'EVENTS' ? 'Featured Events' : 'Featured';
  const createHref = section === 'NIGHTLIFE' ? '/experiences/nightlife/new' : section === 'EVENTS' ? '/account/host/new/activity?kind=event' : '/experiences/create';
  const createLabel = section === 'NIGHTLIFE' ? 'Create Experience' : section === 'EVENTS' ? 'Host an Event' : section === 'SPORTS' ? 'Create Activity' : 'Create Experience';

  return (
    <PublicShell app footer={false}>
      <AppBar back={categoryPage ? path : '/experiences'} />
      <div className="min-h-[70svh] bg-ds-surface-raised text-ds-ink">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <XpIntro section={section} kicker={categoryPage ? meta.title : 'Experiences'} title={categoryPage && chosen ? chosen.name : meta.title} blurb={categoryPage && chosen ? `Communities, groups, activities and meetups for ${chosen.name.toLowerCase()} fans — join in or start your own.` : meta.blurb}>
            <XpSearch
              action={categoryPage && chosen ? `${path}/${chosen.slug}` : path}
              placeholder={categoryPage && chosen ? `Search ${chosen.name}…` : meta.search}
              q={params.q}
              country={params.country}
              hidden={categoryPage ? {} : { category: params.category }}
              filters={
                <label className="grid gap-1 text-sm font-semibold">{section === 'EVENTS' ? 'Event category' : 'Category'}
                  <Select name="category" defaultValue={params.category ?? ''} className="h-11 rounded-xl border border-ds-line px-3">
                    <option value="">All</option>
                    {subs.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
                  </Select>
                </label>
              }
            />
            {section === 'EVENTS' && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={createHref} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">📅 Host an Event</Link>
                <a href="#upcoming" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/70 px-5 text-sm font-bold text-white">🧭 Explore Events</a>
              </div>
            )}
          </XpIntro>

          {section === 'SPORTS' && (
            <ul className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
              {[
                { href: '/experiences/sports/activities', title: 'Activities', body: 'Find & join sports activities', icon: '🏃' },
                { href: '/experiences/sports/communities', title: 'Communities', body: 'Join official sports communities', icon: '👥' },
                { href: '/experiences/sports/clubs', title: 'Teams & Clubs', body: 'Verified clubs and supporters', icon: '🛡️' },
              ].map((e) => (
                <li key={e.href}>
                  <Link href={e.href} className="flex h-full min-h-[7.5rem] flex-col justify-between rounded-2xl bg-gradient-to-br from-[#1a6340] to-[#1a6340] p-2.5 text-white shadow-[0_10px_24px_-14px_rgba(0,0,0,0.6)] min-[380px]:p-3 sm:p-4">
                    <span aria-hidden className="text-2xl">{e.icon}</span>
                    <span><span className="block text-[0.875rem] font-extrabold leading-tight min-[380px]:text-[0.98rem]">{e.title}</span><span className="mt-0.5 block text-[0.72rem] leading-snug text-white/80">{e.body}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {section === 'ENTERTAINMENT' && (
            <Link href="/experiences/gaming" className="mt-5 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#07090f] via-[#6b4f24] to-[#b38a52] p-4 text-white shadow-[0_12px_28px_-16px_rgba(60,10,90,0.9)]">
              <span aria-hidden className="text-3xl">🎮</span>
              <span className="min-w-0 flex-1"><span className="block font-extrabold">Gaming Hub</span><span className="block text-sm text-white/85">Esports tournaments, guilds, match finder and leaderboards</span></span>
              <span aria-hidden className="text-xl">›</span>
            </Link>
          )}

          {section === 'LEARNING' && (
            <Link href="/experiences/study-groups" className="mt-5 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#111521] via-[#d4b07a] to-[#b38a52] p-4 text-white shadow-[0_12px_28px_-16px_rgba(10,40,90,0.9)]">
              <span aria-hidden className="text-3xl">🎓</span>
              <span className="min-w-0 flex-1"><span className="block font-extrabold">Study Groups & Course Communities</span><span className="block text-sm text-white/85">A community for every college course in Tanzania, with a group for your college</span></span>
              <span aria-hidden className="text-xl">›</span>
            </Link>
          )}

          {section === 'ENTERTAINMENT' && communities && communities.items.length > 0 && !params.q && (
            <section className="mt-7">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="flex min-w-0 items-center gap-2 text-[1.15rem] font-extrabold leading-tight tracking-tight sm:text-[1.4rem]"><span aria-hidden>👥</span>{chosen ? `${chosen.name} communities` : 'Popular communities'}</h2>
                <a href="#communities" className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-sm font-bold text-ds-primary-strong">See all</a>
              </div>
              <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">{communities.items.slice(0, 6).map((x) => <li key={x.id} className="w-[78vw] max-w-[20rem] shrink-0 snap-start sm:w-auto sm:max-w-none"><CommunityTile c={x} /></li>)}</ul>
            </section>
          )}

          <section className="mt-7">
            <div className="mb-3 flex items-end justify-between gap-2">
              <h2 className="text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]">{categoryPage ? 'More categories' : section === 'SPORTS' ? 'Browse Sports' : section === 'EVENTS' ? 'Event Categories' : section === 'NIGHTLIFE' ? 'Explore Categories' : 'Browse Categories'}</h2>
              {chosen && <Link href={`${path}${params.country ? `?${qs({ country: params.country })}` : ''}`} className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-sm font-bold text-ds-primary-strong">Show all</Link>}
            </div>
            {subs.length ? <SubTiles items={shownSubs} hrefFor={hrefFor} active={params.category} more={section === 'NIGHTLIFE' && subs.length > shownSubs.length ? { href: `${path}/more`, label: 'More' } : undefined} /> : <p className="text-sm text-ds-ink-muted">Categories are loading. Pull to refresh.</p>}
          </section>

          {params.q && (
            <section className="mt-8">
              <h2 className="mb-3 text-[1.25rem] font-extrabold">Results for “{params.q}”</h2>
              {rows.upcoming.length ? <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{rows.upcoming.map((x) => <li key={`${x.type}-${x.id}`}><XpCard card={x} /></li>)}</ul> : <XpEmpty title="Nothing matches yet" body="Try another word or another country." />}
            </section>
          )}

          {!params.q && (
            <>
              {rows.featured.length > 0 && (
                <XpRow title={featuredTitle} icon="⭐">
                  {rows.featured.map((x) => <li key={`${x.type}-${x.id}`} className={ROW_ITEM}><XpCard card={x} dark /></li>)}
                </XpRow>
              )}
              <RecommendedRow path={`/public/xp/sections/${section}?${query}`} />
              <div id="upcoming" />
              <XpRow title={section === 'EVENTS' ? 'Upcoming Events' : section === 'SPORTS' ? 'Upcoming Activities' : 'Upcoming'} icon="📅">
                {rows.upcoming.length ? rows.upcoming.map((x) => <li key={`${x.type}-${x.id}`} className={ROW_ITEM}><XpCard card={x} /></li>) : (
                  <li className="w-full">
                    <XpEmpty
                      title={section === 'SPORTS' ? 'No activities yet' : section === 'NIGHTLIFE' ? 'Nothing planned yet' : section === 'EVENTS' ? 'No upcoming events yet' : `Nothing in ${chosen?.name ?? meta.title} yet`}
                      body={section === 'SPORTS' ? 'No activities yet. Join a sports group and organise the first one!' : section === 'NIGHTLIFE' ? 'Host the first house party, rooftop night or brunch — it goes live straight away.' : section === 'EVENTS' ? 'Events appear here as soon as organisers publish them.' : 'Join a community and its groups, and organise the first one.'}
                    >
                      {section === 'SPORTS' || communities ? <Link href={section === 'SPORTS' ? '/experiences/sports/communities' : `${path}#communities`} className={SECONDARY}>Browse Communities</Link> : null}
                      <Link href={createHref} className={PRIMARY}>{createLabel}</Link>
                    </XpEmpty>
                  </li>
                )}
              </XpRow>
              {rows.popular.length > 0 && (
                <XpRow title={section === 'SPORTS' ? 'Popular Activities' : 'Popular'} icon="🔥">
                  {rows.popular.map((x) => <li key={`${x.type}-${x.id}`} className={ROW_ITEM}><XpCard card={x} /></li>)}
                </XpRow>
              )}
            </>
          )}

          {communities && (
            <section id="communities" className="mt-8">
              <div className="mb-3 flex items-end justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>👥</span>{chosen ? `${chosen.name} communities` : 'Communities'}</h2>
                <Link href={`/experiences/communities?${qs({ section, country: params.country })}`} className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-sm font-bold text-ds-primary-strong">View all →</Link>
              </div>
              {communities.items.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{communities.items.slice(0, 9).map((x) => <li key={x.id}><CommunityTile c={x} /></li>)}</ul>
              ) : (
                <XpEmpty title="No community here yet" body="Can’t find the community you’re looking for? Suggest one — the Enhakkore team reviews every suggestion.">
                  <Link href={`/experiences/suggest?section=${section}`} className={PRIMARY}>Request a Community</Link>
                </XpEmpty>
              )}
            </section>
          )}

          <DiscoverMore
            items={[
              { href: '/experiences/discover?near=1', title: 'Nearby', body: `Find ${c.short.toLowerCase()} near you`, icon: '📍', tone: 'bg-ds-primary-soft' },
              section === 'EVENTS' || section === 'NIGHTLIFE'
                ? { href: '/experiences/communities', title: 'Communities', body: 'Join interest-based communities', icon: '👥', tone: 'bg-ds-primary-soft' }
                : { href: `/experiences/suggest?section=${section}`, title: 'Request a Community', body: 'Can’t find yours? Tell us.', icon: '💡', tone: 'bg-ds-primary-soft' },
              { href: createHref, title: createLabel, body: section === 'SPORTS' ? 'Organise one from your group' : section === 'NIGHTLIFE' ? 'Publish instantly — no approval wait' : section === 'EVENTS' ? 'Publish your event' : 'Host something with your group', icon: '➕', tone: 'bg-ds-success-soft' },
            ]}
          />
        </div>
      </div>
    </PublicShell>
  );
}
