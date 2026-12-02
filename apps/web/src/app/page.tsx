import Link from 'next/link';
import { GlobeHero } from '@/components/home/GlobeHero';
import { PublicShell } from '@/components/layout/PublicShell';
import { SmartImage } from '@/components/public/SmartImage';
import { WscLogo } from '@/components/site/BrandLogo';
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
 * to explore, then Travel and Impact. No footer and no big buttons.
 * Everything shown is real, published content; empty rows are left out.
 */

const SHORTCUTS = [
  { href: '/experiences/sports/activities', label: 'Activities', icon: '🏃', tone: 'from-[#e8fff1] to-[#c9f5dc]' },
  { href: '/experiences/communities', label: 'Communities', icon: '👥', tone: 'from-[#eef5ff] to-[#d6e6ff]' },
  { href: '/experiences/gaming', label: 'Gaming', icon: '🎮', tone: 'from-[#f3edff] to-[#e0d2ff]' },
  { href: '/experiences/sports/clubs', label: 'Teams & Clubs', icon: '🛡️', tone: 'from-[#fff4e6] to-[#ffe1bd]' },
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
  const [catalogue, rows, communities] = await Promise.all([
    getCatalogue(),
    apiGet<XpRows>('/public/xp/home', 60),
    apiGet<{ items: CommunityTileData[]; popular: CommunityTileData[] }>(`/public/xp/communities?country=${settings.launch.countryCode}`, 120),
  ]);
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
          <nav aria-label="Shortcuts" className="mt-4 grid grid-cols-4 gap-2 sm:gap-3">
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

          {/* Travel and Impact: two compact picture cards. */}
          <section className="mt-8 grid gap-3 sm:grid-cols-2">
            <Link href="/travel" className="group relative block min-h-[10.5rem] overflow-hidden rounded-[1.5rem] bg-[#0b2a4a]">
              <SmartImage src={pages.travelHeroImage} alt="" fill sizes="(max-width:640px) 100vw, 50vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute inset-x-4 bottom-3 text-white">
                <p className="text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-white/80">Travel</p>
                <p className="text-lg font-extrabold leading-tight">Group trips & weekends away</p>
                <p className="text-xs text-white/80">Safaris, mountains and beaches — travel with people you meet here →</p>
              </div>
            </Link>
            <Link href="/impact" className="group relative block min-h-[10.5rem] overflow-hidden rounded-[1.5rem] bg-[#06172b]">
              <SmartImage src={pages.impactHeroImage} alt="" fill sizes="(max-width:640px) 100vw, 50vw" className="object-cover transition-transform duration-700 group-hover:scale-[1.04]" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <span className="absolute left-3 top-3 rounded-xl bg-white p-1"><WscLogo src="/brand/refined/wsc-logo.png" height={26} /></span>
              <div className="absolute inset-x-4 bottom-3 text-white">
                <p className="text-[0.6875rem] font-bold uppercase tracking-[0.2em] text-white/80">Enhakkore Impact</p>
                <p className="text-lg font-extrabold leading-tight">Create impact with WSC</p>
                <p className="text-xs text-white/80">Community projects you can join or support →</p>
              </div>
            </Link>
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
