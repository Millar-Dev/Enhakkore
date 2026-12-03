import Link from 'next/link';
import { GlobeHero } from '@/components/home/GlobeHero';
import { PublicShell } from '@/components/layout/PublicShell';
import { SmartImage } from '@/components/public/SmartImage';
import { WscLogo } from '@/components/site/BrandLogo';
import { GameCommunityCard, type GameCommunityData } from '@/components/gaming/HubUI';
import type { TripListing } from '@/components/public/listings';
import type { Project } from '@/components/public/impact';
import { AroundYouRow, RecommendedRow } from '@/components/xp/XpClient';
import { CommunityTile, ROW_ITEM, XpCard, XpEmpty, XpRow, PRIMARY, type CommunityTileData, type XpRows } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';
import { getCatalogue } from '@/lib/public';
import { getSite } from '@/lib/site';

export const revalidate = 60;

/**
 * The homepage, in the Experiences look (white, Airbnb-like type, pink
 * accent): the globe in a rounded hero card, small shortcut tiles, what is
 * happening today, recommendations from the member's interests, communities
 * to explore, more in Entertainment, the Gaming Hub, group trips, and charity &
 * volunteering. No footer and no big buttons.
 * Everything shown is real, published content; empty rows are left out.
 */

const SHORTCUTS = [
  { href: '/experiences/sports/activities', label: 'Activities', icon: '🏃', tone: 'from-[#e8fff1] to-[#c9f5dc]' },
  { href: '/experiences/communities', label: 'Communities', icon: '👥', tone: 'from-[#eef5ff] to-[#d6e6ff]' },
  { href: '/experiences/gaming', label: 'Gaming', icon: '🎮', tone: 'from-[#f3edff] to-[#e0d2ff]' },
  { href: '/experiences/predictions', label: 'Predictions', icon: '🎯', tone: 'from-[#fff4e6] to-[#ffe1bd]' },
  { href: '/experiences/sports/clubs', label: 'Teams & Clubs', icon: '🛡️', tone: 'from-[#e9f9ee] to-[#cdf0da]' },
];

const EXPLORE_CHIPS = [
  { href: '/experiences/sports/communities', label: '⚽ Sports' },
  { href: '/experiences/entertainment#communities', label: '🎬 Movies & TV' },
  { href: '/experiences/entertainment#communities', label: '🍥 Anime' },
  { href: '/experiences/gaming/communities', label: '🎮 Games' },
  { href: '/experiences/study-groups', label: '📚 Study & courses' },
  { href: '/experiences/entertainment#communities', label: '🎵 Music' },
  { href: '/experiences/arts', label: '🎨 Arts' },
  { href: '/experiences/nightlife', label: '🎉 Going out' },
];

const flag = (code: string) => (/^[A-Z]{2}$/i.test(code) ? String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : '');
const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });

export default async function HomePage() {
  const site = await getSite();
  const { settings } = site;
  const [catalogue, rows, communities, trips, projects, ent, entCommunities, games] = await Promise.all([
    getCatalogue(),
    apiGet<XpRows>('/public/xp/home', 60),
    apiGet<{ items: CommunityTileData[]; popular: CommunityTileData[] }>(`/public/xp/communities?country=${settings.launch.countryCode}`, 120),
    apiGet<{ items: TripListing[] }>('/public/trips', 120),
    apiGet<Project[]>('/public/impact', 120),
    apiGet<XpRows>('/public/xp/sections/ENTERTAINMENT', 120),
    apiGet<{ items: CommunityTileData[]; popular: CommunityTileData[] }>('/public/xp/communities?section=ENTERTAINMENT', 120),
    apiGet<{ items: GameCommunityData[] }>('/public/gaming/communities', 120),
  ]);
  const tripList = (trips?.items ?? []).slice(0, 8);
  const charity = (projects ?? []).filter((p) => p.status !== 'COMPLETED').concat((projects ?? []).filter((p) => p.status === 'COMPLETED')).slice(0, 8);
  const entUpcoming = (ent?.upcoming ?? []).slice(0, 10);
  const entSeen = new Set<string>();
  const entCards = [...(entCommunities?.popular ?? []), ...(entCommunities?.items ?? [])].filter((c) => (entSeen.has(c.id) ? false : (entSeen.add(c.id), true))).slice(0, 10);
  const gameList = (games?.items ?? []).slice().sort((a, b) => b.members - a.members).slice(0, 8);
  const money = (n: number, cur: string) => `${cur} ${Math.round(n).toLocaleString('en-US')}`;
  const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const launch = catalogue.countries.find((country) => country.code === settings.launch.countryCode);
  const homePoint = launch?.latitude != null && launch.longitude != null ? { lat: launch.latitude, lng: launch.longitude } : { lat: -6.8, lng: 39.28 };
  const experiencesHere = launch ? launch.counts.experiences + launch.counts.activities + launch.counts.events : 0;
  const launchFacts = launch ? [experiencesHere > 0 && `${experiencesHere} experiences`, launch.counts.trips > 0 && `${launch.counts.trips} trip${launch.counts.trips === 1 ? '' : 's'}`].filter(Boolean).join(' · ') : '';
  const homeBanners = site.banners.filter((banner) => banner.placement === 'HOME');

  const upcoming = rows?.upcoming ?? [];
  const todayKey = dayKey(new Date().toISOString());
  const today = upcoming.filter((c) => c.startsAt && dayKey(c.startsAt) === todayKey);
  const happening = today.length ? today : upcoming;
  // Communities to explore: the ones people are in first, then Enhakkore's own (a few per kind).
  const pool = communities ? [...(communities.popular ?? []), ...communities.items] : [];
  const seen = new Set<string>();
  const exploreCommunities = pool.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).slice(0, 8);
  const pages = settings.pages;

  return (
    <PublicShell footer={false}>
      <div className="bg-white text-[#222]">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <GlobeHero
            variant="card"
            hero={settings.homepage.hero}
            home={homePoint}
            categories={settings.globe.categories}
            launch={launch ? { name: launch.name, slug: launch.slug, flag: flag(launch.code), facts: launchFacts } : null}
          />

          {homeBanners.map((banner) => (
            <p key={banner.id} className="mt-3 rounded-2xl bg-[#fff0f4] px-4 py-3 text-sm font-semibold text-[#9d174d]">
              {banner.message}{' '}
              {banner.linkUrl && <Link href={banner.linkUrl} className="underline">{banner.linkLabel ?? 'Open'}</Link>}
            </p>
          ))}

          {/* Small shortcuts, not big buttons. */}
          <nav aria-label="Shortcuts" className="mt-4 grid grid-cols-5 gap-1.5 sm:gap-3">
            {SHORTCUTS.map((s) => (
              <Link key={s.href} href={s.href} className={`flex min-h-[4.75rem] flex-col items-center justify-center gap-1 rounded-2xl bg-gradient-to-br ${s.tone} px-1 py-2 text-center transition hover:-translate-y-0.5`}>
                <span aria-hidden className="text-[1.6rem] leading-none">{s.icon}</span>
                <span className="text-[0.66rem] font-bold leading-tight tracking-tight text-[#222] min-[400px]:text-[0.74rem]">{s.label}</span>
              </Link>
            ))}
          </nav>

          <AroundYouRow />

          <XpRow title={today.length ? 'What’s happening today' : 'What’s happening'} icon="✨" href="/experiences/discover">
            {happening.length ? happening.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} /></li>) : (
              <li className="w-full">
                <XpEmpty title="Nothing scheduled yet" body="Join a community and plan the first activity, or host a party or event.">
                  <Link href="/experiences/create" className={PRIMARY}>Create something</Link>
                </XpEmpty>
              </li>
            )}
          </XpRow>

          <RecommendedRow path="/public/xp/home" />

          <section className="mt-8">
            <div className="mb-3 flex items-end justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>👥</span>Explore communities</h2>
              <Link href="/experiences/communities" className="inline-flex min-h-11 items-center text-sm font-bold text-[#E31C5F]">View all</Link>
            </div>
            <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
              {EXPLORE_CHIPS.map((c) => <Link key={c.label} href={c.href} className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-[#ddd] px-3 text-[0.8125rem] font-semibold hover:border-[#222]">{c.label}</Link>)}
            </div>
            {exploreCommunities.length > 0 && (
              <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
                {exploreCommunities.map((c) => <li key={c.id} className="w-[78vw] max-w-[20rem] shrink-0 snap-start sm:w-auto sm:max-w-none"><CommunityTile c={c} /></li>)}
              </ul>
            )}
          </section>

          {(rows?.popular.length ?? 0) > 0 && (
            <XpRow title="Popular right now" icon="🔥">
              {rows!.popular.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} dark /></li>)}
            </XpRow>
          )}

          {/* More in Entertainment: its communities and anything coming up. */}
          {(entCards.length > 0 || entUpcoming.length > 0) && (
            <section className="mt-8">
              <SectionHead icon="🎬" title="More in Entertainment" body="Movies, series, anime, music and watch parties." href="/experiences/entertainment" />
              {entUpcoming.length > 0 && (
                <ul className="no-scrollbar -mx-4 mb-3 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                  {entUpcoming.map((c) => <li key={`${c.type}-${c.id}`} className={ROW_ITEM}><XpCard card={c} /></li>)}
                </ul>
              )}
              {entCards.length > 0 && (
                <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                  {entCards.map((c) => (
                    <li key={c.id} className="w-40 shrink-0 snap-start sm:w-48">
                      <PictureCard href={c.href} image={c.image} fallback="🎬" title={c.name} meta={`👥 ${c.members.toLocaleString()} member${c.members === 1 ? '' : 's'}`} tall />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Gaming Hub: one tap into the gamers' space. */}
          <section className="bleed mt-8 overflow-hidden bg-[radial-gradient(80%_60%_at_100%_0%,rgba(109,40,217,.45),transparent_60%),linear-gradient(160deg,#0b1026,#141a3a)] py-6 text-white">
            <div className="mx-auto max-w-6xl">
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-[#8fb4ff]">Gaming Hub</p>
                  <h2 className="mt-0.5 text-[1.35rem] font-extrabold leading-tight tracking-tight sm:text-[1.6rem]">Find your squad 🎮</h2>
                  <p className="mt-0.5 text-sm text-white/70">One community per game. Join, chat and play together.</p>
                </div>
                <Link href="/experiences/gaming" className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-white px-4 text-sm font-extrabold text-[#141a3a]">Open the Hub →</Link>
              </div>
              {gameList.length > 0 && (
                <ul className="no-scrollbar -mx-4 mt-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
                  {gameList.map((g) => <li key={g.slug} className="w-[78vw] max-w-[20rem] shrink-0 snap-start sm:w-auto sm:max-w-none"><GameCommunityCard c={g} /></li>)}
                </ul>
              )}
            </div>
          </section>

          {/* Group trips & weekends away: the real trips on sale. */}
          <section className="mt-8">
            <SectionHead icon="🧳" title="Group trips & weekends away" body="Safaris, mountains and beaches — travel with people you meet here." href="/travel" />
            {tripList.length > 0 ? (
              <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                {tripList.map((t) => (
                  <li key={t.slug} className="w-64 shrink-0 snap-start sm:w-72">
                    <PictureCard
                      href={`/travel/${t.slug}`}
                      image={t.heroImage}
                      fallback="🏔️"
                      kicker={t.destinationLabel ?? `${t.durationDays} day${t.durationDays === 1 ? '' : 's'}`}
                      title={t.title}
                      meta={[t.nextDeparture ? `📅 ${shortDate(t.nextDeparture.startDate)}` : null, t.basePrice > 0 ? `from ${money(t.nextDeparture?.price ?? t.basePrice, t.currency)}` : null].filter(Boolean).join(' · ')}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <PictureCard href="/travel" image={pages.travelHeroImage} fallback="🏔️" kicker="Travel" title="See upcoming trips" meta="New dates are posted here first →" wide />
            )}
          </section>

          {/* Charity & volunteering: Enhakkore Impact projects, WSC among them. */}
          <section className="mt-8">
            <SectionHead icon="🤝" title="Charity & volunteering" body="Community projects with WSC you can join or support." href="/impact" badge={<span className="rounded-lg bg-white p-0.5 ring-1 ring-black/5"><WscLogo src="/brand/refined/wsc-logo.png" height={22} /></span>} />
            {charity.length > 0 ? (
              <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
                {charity.map((p) => (
                  <li key={p.slug} className="w-64 shrink-0 snap-start sm:w-72">
                    <PictureCard href={`/impact/${p.slug}`} image={p.heroImage} fallback="🌱" kicker={p.status === 'COMPLETED' ? 'Completed' : p.location} title={p.title} meta={p.summary} />
                  </li>
                ))}
                <li className="w-64 shrink-0 snap-start sm:w-72">
                  <Link href="/impact#volunteer" className="flex h-full min-h-[14rem] flex-col justify-end rounded-[1.25rem] bg-gradient-to-br from-[#ecfbf1] to-[#d1f5df] p-4 ring-1 ring-black/5">
                    <span aria-hidden className="text-3xl">🙋</span>
                    <span className="mt-2 text-lg font-extrabold leading-tight">Volunteer with us</span>
                    <span className="text-sm text-[#484848]">Give a day, a skill or a hand →</span>
                  </Link>
                </li>
              </ul>
            ) : (
              <PictureCard href="/impact" image={pages.impactHeroImage} fallback="🌱" kicker="Enhakkore Impact" title="Charity & volunteering" meta="Community projects you can join or support →" wide />
            )}
          </section>
        </div>
      </div>
    </PublicShell>
  );
}

function SectionHead({ icon, title, body, href, badge }: { icon: string; title: string; body?: string; href: string; badge?: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-2">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight sm:text-[1.4rem]"><span aria-hidden>{icon}</span>{title}{badge}</h2>
        {body && <p className="text-sm text-[#717171]">{body}</p>}
      </div>
      <Link href={href} className="inline-flex min-h-11 shrink-0 items-center text-sm font-bold text-[#E31C5F]">See all</Link>
    </div>
  );
}

/** A picture card for a row: photo, a short label, title and one line of detail. */
function PictureCard({ href, image, fallback, kicker, title, meta, tall, wide }: { href: string; image: string | null | undefined; fallback: string; kicker?: string | null; title: string; meta?: string | null; tall?: boolean; wide?: boolean }) {
  return (
    <Link href={href} prefetch={false} className={`group relative block overflow-hidden rounded-[1.25rem] bg-[#1f2937] shadow-[0_10px_24px_-16px_rgba(0,0,0,.6)] ${tall ? 'aspect-[3/4]' : wide ? 'aspect-[16/7] max-h-56 w-full' : 'aspect-[4/3.4]'}`}>
      {image ? <SmartImage src={image} alt="" fill sizes={wide ? '100vw' : '(max-width:640px) 70vw, 300px'} className="object-cover transition-transform duration-700 group-hover:scale-[1.04]" /> : <span aria-hidden className="absolute inset-0 flex items-center justify-center text-5xl">{fallback}</span>}
      <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
      <span className="absolute inset-x-3 bottom-3 text-white">
        {kicker && <span className="block truncate text-[0.66rem] font-bold uppercase tracking-[0.14em] text-white/80">{kicker}</span>}
        <span className="line-clamp-2 block text-[1rem] font-extrabold leading-tight">{title}</span>
        {meta && <span className="mt-0.5 line-clamp-2 block text-[0.75rem] text-white/80">{meta}</span>}
      </span>
    </Link>
  );
}
