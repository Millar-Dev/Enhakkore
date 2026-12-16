import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { LocationSelector } from '@/components/public/LocationSelector';
import { type TripListing } from '@/components/public/listings';
import { SocialIcon } from '@/components/site/SocialIcon';
import { EmptyState } from '@/components/ds/Feedback';
import { buttonClass } from '@/components/ds/Button';
import { Chip } from '@/components/ds/Chip';
import { DsIcon } from '@/components/ds/icons';
import { SmartImage } from '@/components/ds/SmartImage';
import { TripFeatureCard, TripTile, tripTypeLabel, type TripCardData } from '@/components/travel/TripCards';
import { PAGE, WHATSAPP_BUTTON } from '@/components/travel/style';
import { cx } from '@/components/ui';
import { apiGet } from '@/lib/api';
import { getSite, waHref } from '@/lib/site';

export const metadata: Metadata = { title: 'Enhakkore Travel', description: 'Group trips, private journeys, safaris and holidays run by Enhakkore.' };
export const revalidate = 60;

const TABS = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed' },
  { key: 'private', label: 'Private trip' },
];

export default async function TravelPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const tab = String(sp.tab ?? 'upcoming');
  const loc = { country: typeof sp.country === 'string' ? sp.country : undefined, city: typeof sp.city === 'string' ? sp.city : undefined };
  const typeFilter = typeof sp.type === 'string' ? sp.type : undefined;
  const locQuery = new URLSearchParams(Object.entries(loc).filter(([, value]) => value) as [string, string][]).toString();
  const [{ settings }, upcoming, past] = await Promise.all([
    getSite(),
    apiGet<{ items: TripListing[] }>(`/public/trips${locQuery ? `?${locQuery}` : ''}`, 60),
    apiGet<{ items: TripListing[] }>(`/public/trips?when=past${locQuery ? `&${locQuery}` : ''}`, 60),
  ]);
  const upcomingList = (upcoming?.items ?? []) as TripCardData[];
  const pastList = (past?.items ?? []) as TripCardData[];
  const tabList = tab === 'completed' ? pastList : upcomingList;
  // Type chips only when the trips on this tab really differ in type (never a filter that does nothing).
  const types = [...new Set(tabList.map((trip) => trip.type).filter((type): type is string => !!type && !!tripTypeLabel(type)))];
  const list = typeFilter ? tabList.filter((trip) => trip.type === typeFilter) : tabList;
  const [lead, ...rest] = list;

  const href = (next: { tab?: string; type?: string }) => {
    const params = new URLSearchParams();
    const nextTab = next.tab ?? tab;
    if (nextTab !== 'upcoming') params.set('tab', nextTab);
    if (next.type) params.set('type', next.type);
    if (loc.country) params.set('country', loc.country);
    if (loc.city) params.set('city', loc.city);
    const qs = params.toString();
    return `/travel${qs ? `?${qs}` : ''}`;
  };

  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      {/* Compact contextual header: the navigation already says "Travel". */}
      <header className="border-b border-ds-line bg-ds-surface">
        <div className={`${PAGE} pb-4 pt-4 md:pb-5 md:pt-7`}>
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between md:gap-6">
            <div className="min-w-0">
              <p className="text-[0.75rem] font-semibold text-ds-ink-muted">Enhakkore Travel</p>
              <h1 className="font-display text-[1.75rem] leading-tight text-ds-ink md:text-[2.25rem]">Group trips, safaris &amp; custom journeys</h1>
            </div>
            <form action="/search" role="search" className="flex h-12 w-full items-center gap-2 rounded-full border border-ds-line bg-ds-surface-raised pl-4 pr-1.5 shadow-ds-1 focus-within:border-ds-primary md:max-w-md">
              <DsIcon.search size={18} className="text-ds-ink-muted" />
              <input type="hidden" name="type" value="trip" />
              <input name="q" placeholder="Search trips or destinations…" aria-label="Search trips or destinations" className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] text-ds-ink outline-none placeholder:text-ds-ink-faint" />
              <button className={buttonClass({ size: 'sm' })}>Search</button>
            </form>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <nav aria-label="Trips" className="no-scrollbar flex max-w-full gap-1 overflow-x-auto rounded-full bg-ds-surface-sunken p-1">
              {TABS.map((item) => {
                const active = tab === item.key;
                return (
                  <Link
                    key={item.key}
                    href={item.key === 'private' ? '/private-trips' : href({ tab: item.key })}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'inline-flex h-9 shrink-0 items-center rounded-full px-4 text-[0.8125rem] font-semibold transition-colors duration-[var(--ds-dur-base)]',
                      active ? 'bg-ds-surface-raised text-ds-ink shadow-ds-1' : 'text-ds-ink-muted hover:text-ds-ink',
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
            <LocationSelector country={loc.country} city={loc.city} compact tone="light" className="h-10! border-ds-line-strong! bg-ds-surface-raised! text-ds-ink! hover:border-ds-primary!" />
          </div>
          {types.length > 1 && (
            <div className="no-scrollbar -mx-[var(--ds-gutter)] mt-3 flex gap-2 overflow-x-auto px-[var(--ds-gutter)]" role="group" aria-label="Trip type">
              <Chip href={href({})} active={!typeFilter}>All</Chip>
              {types.map((type) => <Chip key={type} href={href({ type })} active={typeFilter === type}>{tripTypeLabel(type)}</Chip>)}
            </div>
          )}
        </div>
      </header>

      <div className={`${PAGE} py-6 md:py-10`}>
        {lead ? (
          <>
            <section aria-labelledby="lead-h">
              <h2 id="lead-h" className="sr-only">{tab === 'completed' ? 'Completed journeys' : 'Featured journey'}</h2>
              <TripFeatureCard trip={lead} priority />
            </section>
            {rest.length > 0 && (
              <section aria-labelledby="more-h" className="mt-10">
                <h2 id="more-h" className="text-[1.1875rem] font-bold text-ds-ink">{tab === 'completed' ? 'More completed journeys' : 'More departures'}</h2>
                <ul className="mt-4 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
                  {rest.map((trip) => <li key={trip.slug}><TripTile trip={trip} /></li>)}
                </ul>
              </section>
            )}
          </>
        ) : (
          <EmptyState
            className="rounded-ds-lg bg-ds-surface-raised shadow-ds-1"
            icon={<DsIcon.travel size={22} />}
            title={tab === 'completed' ? 'No completed trips yet' : 'No upcoming trips right now'}
            body="The next one is being planned. Follow us, or tell us where you would like to go."
            action={<a href={waHref(settings, 'general')} target="_blank" rel="noreferrer noopener" className={buttonClass({ className: WHATSAPP_BUTTON })}><SocialIcon platform="whatsapp" size={18} /> Message us</a>}
          />
        )}

        {/* Storytelling from real journeys: completed trips, shown on the Upcoming tab. */}
        {tab !== 'completed' && pastList.length > 0 && (
          <section aria-labelledby="done-h" className="mt-12">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 id="done-h" className="text-[1.1875rem] font-bold text-ds-ink">Journeys we have made</h2>
                <p className="mt-0.5 text-[0.8125rem] text-ds-ink-muted">Trips that have already taken place.</p>
              </div>
              <Link href={href({ tab: 'completed' })} aria-label="View all: completed journeys" className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-full px-2 text-[0.8125rem] font-semibold text-ds-primary-strong hover:bg-ds-primary-soft">
                View all <DsIcon.chevronRight size={16} strokeWidth={2.2} />
              </Link>
            </div>
            <ul className="no-scrollbar -mx-[var(--ds-gutter)] mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-[var(--ds-gutter)] pb-1 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0">
              {pastList.slice(0, 6).map((trip) => <li key={trip.slug} className="w-[78%] shrink-0 snap-start sm:w-[45%] lg:w-auto"><TripTile trip={trip} /></li>)}
            </ul>
          </section>
        )}

        {/* Private & custom journeys. */}
        <section aria-labelledby="private-h" className="mt-12 overflow-hidden rounded-ds-lg bg-ds-ground text-white md:mt-16">
          <div className="grid md:grid-cols-[1.1fr_1fr]">
            <div className="relative min-h-[11rem] md:order-2 md:min-h-full">
              <SmartImage src="/packages/arusha/napuru-waterfalls.webp" alt="" category="travel" sizes="(max-width: 768px) 100vw, 50vw" />
              <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[#15171f] to-transparent md:bg-gradient-to-r md:from-[#15171f] md:via-[#15171f]/30" />
            </div>
            <div className="relative p-6 md:p-10">
              <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-[#f4d35e]">Private &amp; custom</p>
              <h2 id="private-h" className="mt-2 font-display text-[1.75rem] leading-tight md:text-[2.25rem]">Your dates, your people, your pace</h2>
              <p className="mt-3 text-[0.9375rem] leading-relaxed text-white/80">Safaris, holidays, family trips, team retreats and international journeys — tell us what you have in mind and we will plan it with you.</p>
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                <a href={waHref(settings, 'privateTrip')} target="_blank" rel="noreferrer noopener" className={buttonClass({ size: 'lg', className: WHATSAPP_BUTTON })}><SocialIcon platform="whatsapp" size={18} /> Plan on WhatsApp</a>
                <Link href="/private-trips" className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ds-surface-raised px-6 text-[0.9375rem] font-semibold text-ds-ink hover:bg-ds-surface-raised/90">Send a trip request</Link>
                <Link href="/catering" className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/35 px-6 text-[0.9375rem] font-semibold text-white hover:bg-white/10 sm:col-span-2">Catering &amp; lunchboxes</Link>
              </div>
            </div>
          </div>
        </section>
      </div>
      </div>
    </PublicShell>
  );
}
