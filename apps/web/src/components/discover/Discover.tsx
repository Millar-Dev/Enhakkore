'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_TIMEZONE, formatMoney, formatWhen } from '@enhakkore/shared';
import { useViewerTimeZone } from '@/components/ui/When';
import { LocationSelector } from '@/components/public/LocationSelector';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';

export interface Card {
  type: 'activity' | 'event' | 'trip' | 'community' | 'group' | 'study' | 'tournament' | 'gaming_session' | 'place';
  typeLabel: string;
  id: string;
  title: string;
  href: string;
  image: string | null;
  summary: string | null;
  startsAt: string | null;
  /** Venue zone; null for online things (shown in the member's zone). */
  timeZone?: string | null;
  /** startsAt/endsAt are calendar dates (trip departures). */
  dateOnly?: boolean;
  endsAt: string | null;
  where: string | null;
  organiser: string | null;
  members: number | null;
  spotsLeft: number | null;
  capacity: number | null;
  price: { amount: number; currency: string } | null;
  free: boolean | null;
  online: boolean;
  scope: string | null;
  isPrivate: boolean;
  rating: { average: number; count: number } | null;
  category: string | null;
  action: 'Join' | 'Register' | 'View' | 'Book';
  open: boolean;
  isDemo: boolean;
}
interface Location { cityId: string | null; city: string | null; countryId: string | null; country: string | null; image: string | null }
interface Sections { happeningNear: Card[]; recommended: Card[]; trips: Card[]; popular: Card[]; exploreMore: { id: string; name: string; slug: string; count: number }[]; beyond: Card[] }
type Response = { mode: 'sections'; location: Location | null; sections: Sections; personalised: boolean } | { mode: 'search'; location: Location | null; q: string; related: string[]; counts: Record<string, number>; results: Card[] };

const CATEGORIES: { key: string; label: string; icon: string; href?: string }[] = [
  { key: 'activities', label: 'Activities', icon: 'M13 4.5a1.5 1.5 0 1 0 0-.01 M9 20l3-6-3-3 4-4 3 3h3 M6 12l3-3 M12 14l3 6' },
  { key: 'events', label: 'Events', icon: 'M3 6h18v15H3z M3 10h18 M8 3v4 M16 3v4 M10 15l2-1.5 2 1.5-.8-2.3L15 11h-2.2L12 9l-.8 2H9l1.8 1.7z' },
  { key: 'trips', label: 'Trips & Tours', icon: 'm3 20 6.5-11 4 6 2.5-3.5L21 20Z' },
  { key: 'communities', label: 'Communities', icon: 'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19 M10 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M20 19v-1.5a3.5 3.5 0 0 0-2.6-3.4 M15.5 3.6a3.5 3.5 0 0 1 0 6.8' },
  { key: 'groups', label: 'Groups', icon: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M2 20c0-3 2.7-5 6-5s6 2 6 5 M12 20c0-3 1.8-5 4-5s6 2 6 5' },
  { key: 'study', label: 'Study Groups', icon: 'M2 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H2z M22 5h-7a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h8z' },
  { key: 'gaming', label: 'Gaming', icon: 'M6 12h4 M8 10v4 M15 13h.01 M18 11h.01 M17.3 5H6.7a4 4 0 0 0-4 3.6C2.6 9.4 2 14.5 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.4-1.4A2 2 0 0 1 9.8 16h4.4a2 2 0 0 1 1.4.6L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.5-.6-6.6-.7-7.3a4 4 0 0 0-4-3.7Z' },
  { key: 'places', label: 'Places & Reviews', icon: 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z' },
];
const TYPE_TO_TAB: Record<string, string> = { activity: 'activities', event: 'events', trip: 'trips', community: 'communities', group: 'groups', study: 'study', tournament: 'gaming', gaming_session: 'gaming', place: 'places' };
const SAVE_TYPE: Partial<Record<Card['type'], string>> = { activity: 'ACTIVITY', event: 'EVENT', trip: 'TRIP', place: 'PLACE' };
const BADGE: Record<Card['type'], string> = { activity: 'bg-[#217a4d]', event: 'bg-[#b42318]', trip: 'bg-[#d4b07a]', community: 'bg-[#d4b07a]', group: 'bg-[#d4b07a]', study: 'bg-[#6b4f24]', tournament: 'bg-[#d4b07a]', gaming_session: 'bg-[#d4b07a]', place: 'bg-[#6b4f24]' };

function Icon({ d, size = 24 }: { d: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}

/**
 * A card's time: the venue's clock with its zone label, plus the member's own time once known;
 * online things in the member's zone. Before mount (no zone yet) it is the venue/default text,
 * the same on server and browser.
 */
const when = (value: string, venue: string | null | undefined, viewer: string | null) =>
  formatWhen(value, { venueTz: venue ?? (viewer ? null : DEFAULT_TIMEZONE), viewerTz: viewer });
const tripDates = (start: string | null, end: string | null) => {
  if (!start) return null;
  // Departure dates are calendar dates: read in UTC, never shifted through the reader's zone.
  const a = new Date(start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return end ? `${a} – ${new Date(end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}` : a;
};
const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n));

/** One opportunity card. Every figure on it comes from the record; nothing is filled in when unknown. */
export function OpportunityCard({ card, saved, onSave, onJoin, wide = false }: { card: Card; saved: boolean; onSave?: (card: Card) => void; onJoin?: (card: Card) => void; wide?: boolean }) {
  const viewer = useViewerTimeZone();
  const facts: string[] = [];
  if (card.type === 'trip' || card.dateOnly) {
    if (card.startsAt) facts.push(`📅 ${tripDates(card.startsAt, card.endsAt)}`);
  } else if (card.startsAt) facts.push(`📅 ${when(card.startsAt, card.timeZone, viewer)}`);
  if (card.where) facts.push(`📍 ${card.where}`);
  if (card.members !== null && ['community', 'group', 'study'].includes(card.type)) facts.push(`👥 ${compact(card.members)} ${card.members === 1 ? 'member' : 'members'}${card.scope ? ` · ${card.scope}` : ''}`);
  if (card.capacity && card.spotsLeft !== null) facts.push(`👥 ${card.spotsLeft} of ${card.capacity} spots left`);
  if (card.rating) facts.push(`★ ${card.rating.average.toFixed(1)} (${card.rating.count} ${card.rating.count === 1 ? 'review' : 'reviews'})`);
  const price = card.price ? `${formatMoney({ amount: card.price.amount, currency: card.price.currency })}${card.type === 'trip' ? ' per person' : ''}` : card.free ? 'Free' : null;
  const label = card.action === 'Join' ? 'Join' : card.action === 'Register' ? 'Register' : card.action === 'Book' ? 'View details' : 'View';
  return (
    <article className={`group relative flex h-full flex-col overflow-hidden rounded-2xl bg-[#111521] text-white shadow-[0_10px_28px_rgba(7,9,15,0.35)] ring-1 ring-white/10 ${wide ? '' : ''}`}>
      <Link href={card.href} className={`relative block ${wide ? 'aspect-[16/8]' : 'aspect-[4/3]'} bg-[radial-gradient(circle_at_30%_20%,#b38a52,#07090f)]`} aria-label={`${card.title} (${card.typeLabel})`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {card.image && <img src={card.image} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />}
        <span className="absolute inset-0 bg-gradient-to-t from-[#07090f] via-[#07090f]/35 to-transparent" aria-hidden />
        <span className={`absolute left-3 top-3 rounded-md px-2 py-0.5 text-[0.6875rem] font-bold ${BADGE[card.type]}`}>{card.typeLabel}{card.isPrivate ? ' · Private' : ''}</span>
        {card.isDemo && <span className="absolute left-3 top-9 rounded bg-white/90 px-1.5 text-[0.625rem] font-bold text-[#07090f]">DEMO</span>}
      </Link>
      {onSave && SAVE_TYPE[card.type] && (
        <button type="button" onClick={() => onSave(card)} aria-pressed={saved} aria-label={saved ? `Remove ${card.title} from your wishlist` : `Save ${card.title} to your wishlist`} className="absolute right-2.5 top-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#07090f]/60 text-lg backdrop-blur hover:bg-[#07090f]/80">
          <span className={saved ? 'text-[#b42318]' : 'text-white'}>{saved ? '♥' : '♡'}</span>
        </button>
      )}
      <div className="-mt-12 relative flex flex-1 flex-col gap-1 p-3.5 pt-0">
        <h3 className="line-clamp-2 text-lg font-bold leading-tight drop-shadow">{card.title}</h3>
        {card.organiser && card.type !== 'trip' && <p className="truncate text-xs text-white/70">by {card.organiser}</p>}
        <ul className="mt-1 grid gap-0.5 text-[0.8125rem] text-white/85">
          {facts.slice(0, 3).map((fact) => <li key={fact} className="truncate">{fact}</li>)}
        </ul>
        <div className="mt-auto flex items-center justify-between gap-2 pt-2.5">
          <span className="min-w-0 truncate text-sm font-bold text-[#ecd9ae]">{price}</span>
          {card.action === 'Join' && onJoin && !card.isPrivate ? (
            <button type="button" onClick={() => onJoin(card)} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-clay-400 px-4 text-sm font-bold text-acacia-700 hover:bg-[#ecd9ae]">Join</button>
          ) : (
            <Link href={card.href} className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-clay-400 px-4 text-sm font-bold text-acacia-700 hover:bg-[#ecd9ae]">{card.open || card.action === 'View' ? label : 'View'}</Link>
          )}
        </div>
      </div>
    </article>
  );
}

function Row({ title, sub, cards, seeAll, render }: { title: string; sub?: string; cards: Card[]; seeAll?: string; render: (card: Card) => React.ReactNode }) {
  if (!cards.length) return null;
  return (
    <section className="mt-10">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-white md:text-2xl">{title}</h2>
          {sub && <p className="text-sm text-white/65">{sub}</p>}
        </div>
        {seeAll && <Link href={seeAll} className="inline-flex min-h-11 shrink-0 items-center px-1 text-sm font-bold text-[#ecd9ae]">See all →</Link>}
      </div>
      <ul className="no-scrollbar -mx-4 mt-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 xl:grid-cols-4">
        {cards.map((card) => <li key={`${card.type}-${card.id}`} className="w-[78%] max-w-[20rem] shrink-0 snap-start sm:w-[45%] md:w-auto md:max-w-none">{render(card)}</li>)}
      </ul>
    </section>
  );
}

/**
 * Discover: local-first and photo-led. Browsing needs no account; joining,
 * registering, booking or saving sends a visitor to sign in and straight back
 * to the same place.
 */
export function Discover() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { status, user } = useSession();
  const [anywhere, setAnywhere] = useState(false);
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [text, setText] = useState(params.get('q') ?? '');
  const latest = useRef(0);
  const query = params.toString();

  // Starting place: the location chosen before, else the member's city, else Dar es Salaam (launch focus).
  // GPS is never asked for here; the picker offers it only if the visitor wants it.
  useEffect(() => {
    if (status === 'loading' || params.get('country')) return;
    let saved: { country?: string } | null = null;
    try {
      saved = JSON.parse(window.localStorage.getItem('enh.location') ?? 'null');
    } catch {
      saved = null;
    }
    if (saved && saved.country === '') return setAnywhere(true);
    if (!saved && !user?.country) {
      const next = new URLSearchParams(params.toString());
      next.set('country', 'TZ');
      next.set('city', 'dar-es-salaam');
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    const ticket = ++latest.current;
    setError(null);
    api
      .get<Response>(`/public/discover?${query}${anywhere && !params.get('country') ? '&anywhere=1' : ''}`)
      .then((response) => ticket === latest.current && setData(response))
      .catch((caught) => ticket === latest.current && setError(caught instanceof ApiError ? caught.message : 'Discover could not load. Check your connection and try again.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, status, anywhere]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    api.get<string[]>('/community/saved/ids').then((ids) => setSaved(new Set(ids))).catch(() => undefined);
  }, [status]);
  useEffect(() => setText(params.get('q') ?? ''), [params]);

  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.push(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const here = () => `${pathname}${query ? `?${query}` : ''}`;
  const needSignIn = () => router.push(`/signin?next=${encodeURIComponent(here())}`);

  const save = async (card: Card) => {
    if (status !== 'authenticated') return needSignIn();
    const key = `${SAVE_TYPE[card.type]}:${card.id}`;
    try {
      const result = await api.post<{ saved: boolean }>('/community/saved', { itemType: SAVE_TYPE[card.type], itemId: card.id });
      setSaved((current) => {
        const next = new Set(current);
        if (result.saved) next.add(key);
        else next.delete(key);
        return next;
      });
      setNotice(result.saved ? `Saved “${card.title}” to your wishlist.` : `Removed “${card.title}” from your wishlist.`);
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : 'Could not save.');
    }
  };
  const join = async (card: Card) => {
    if (status !== 'authenticated') return needSignIn();
    const slug = card.href.split('/').pop();
    try {
      const result = await api.post<{ joined?: boolean; chatId?: string | null; message?: string }>(`/community/groups/${slug}/join`, {});
      // In at once: straight to the group's chat. Groups that approve members first get a request.
      if (result.joined && result.chatId) return router.push(`/account/chats/${result.chatId}`);
      if (result.joined) return router.push(card.href);
      setNotice(result.message ?? `Request sent to “${card.title}”.`);
    } catch (caught) {
      // Paid or invitation-only groups are joined from their own page.
      if (caught instanceof ApiError && (caught.status === 403 || caught.status === 400)) router.push(card.href);
      else setNotice(caught instanceof ApiError ? caught.message : 'Could not join.');
    }
  };
  const render = (card: Card) => <OpportunityCard card={card} saved={saved.has(`${SAVE_TYPE[card.type]}:${card.id}`)} onSave={save} onJoin={join} />;

  const type = params.get('type') ?? '';
  const location = data?.location ?? null;
  const placeLabel = location?.city ?? location?.country ?? 'Anywhere';
  const filtersOn = ['when', 'price', 'mode', 'open'].filter((key) => params.get(key)).length;

  return (
    <div className="bg-[#07090f] pb-16 text-white">
      {/* Hero: location, heading, search, categories */}
      <div className="relative overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={location?.image ?? '/media/hero/safari-tourist-poster-v1.jpg'} alt="" className="absolute inset-0 h-full w-full object-cover opacity-55" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#07090f]/40 via-[#07090f]/60 to-[#07090f]" aria-hidden />
        <div className="shell relative pb-6 pt-6 md:pb-10 md:pt-12">
          <LocationSelector country={params.get('country') ?? undefined} city={params.get('city') ?? undefined} tone="dark" />
          <h1 className="mt-4 font-display text-5xl font-bold leading-none md:text-7xl">Discover</h1>
          <p className="mt-2 max-w-xl text-base text-white/85 md:text-lg">Activities, events, trips, communities and more {location?.city ? `around ${location.city}` : location?.country ? `in ${location.country}` : 'around you'}.</p>
          <form
            role="search"
            className="mt-5 flex max-w-2xl items-center gap-2 rounded-full bg-white/95 p-1.5 pl-4 text-ink shadow-xl"
            onSubmit={(event) => {
              event.preventDefault();
              set({ q: text.trim() || null });
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="shrink-0 text-ink-muted"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={text} onChange={(event) => setText(event.target.value)} placeholder="Search activities, trips, groups, places…" aria-label="Search Discover" className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none" maxLength={120} />
            <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-label={`Filters${filtersOn ? ` (${filtersOn} on)` : ''}`} className={`relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${showFilters || filtersOn ? 'bg-[#07090f] text-[#ecd9ae]' : 'text-ink-soft hover:bg-sand'}`}>
              <Icon d="M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M14 4v4 M8 10v4 M16 16v4" size={20} />
              {filtersOn > 0 && <span className="absolute -right-0.5 -top-0.5 h-4 min-w-4 rounded-full bg-clay-400 px-1 text-[0.625rem] font-bold leading-4 text-acacia-700">{filtersOn}</span>}
            </button>
            <button className="hidden h-11 shrink-0 rounded-full bg-clay-400 px-5 text-sm font-bold text-acacia-700 sm:block">Search</button>
          </form>
          {showFilters && (
            <div className="mt-3 grid max-w-2xl gap-3 rounded-2xl bg-[#111521]/95 p-4 ring-1 ring-white/10 sm:grid-cols-2">
              {([
                ['when', 'When', [['', 'Any time'], ['today', 'Today'], ['week', 'Next 7 days'], ['month', 'Next 30 days']]],
                ['price', 'Price', [['', 'Free or paid'], ['free', 'Free'], ['paid', 'Paid']]],
                ['mode', 'Where', [['', 'Online or in person'], ['in_person', 'In person'], ['online', 'Online']]],
                ['open', 'Availability', [['', 'Show everything'], ['1', 'Open for registration / spaces left']]],
              ] as [string, string, [string, string][]][]).map(([key, label, options]) => (
                <label key={key} className="grid gap-1 text-xs font-semibold text-white/70">
                  {label}
                  <Select value={params.get(key) ?? ''} onChange={(event) => set({ [key]: event.target.value || null })} className="h-11 rounded-xl border border-white/15 bg-[#07090f] px-3 text-sm text-white">
                    {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </Select>
                </label>
              ))}
              {filtersOn > 0 && <button type="button" onClick={() => set({ when: null, price: null, mode: null, open: null })} className="min-h-10 text-left text-sm font-semibold text-[#ecd9ae] underline sm:col-span-2">Clear filters</button>}
            </div>
          )}
          <nav aria-label="Discover categories" className="no-scrollbar -mx-4 mt-5 flex gap-2.5 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-8 md:px-0">
            {CATEGORIES.map((category) => {
              const active = type === category.key;
              return (
                <button
                  key={category.key}
                  type="button"
                  onClick={() => set({ type: active ? null : category.key })}
                  aria-pressed={active}
                  className={`flex h-[5.25rem] w-[5.75rem] shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-1 text-center text-[0.75rem] font-semibold leading-tight ring-1 transition md:w-auto ${active ? 'bg-[#111521] text-white ring-2 ring-clay-400' : 'bg-white/[0.07] text-white/90 ring-white/15 hover:ring-clay-400/60'}`}
                >
                  <span className="text-clay-400"><Icon d={category.icon} size={26} /></span>
                  {category.label}
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="shell">
        {notice && <p role="status" className="mt-4 rounded-xl bg-white/10 p-3 text-sm">{notice} <button type="button" onClick={() => setNotice(null)} className="ml-2 underline">Dismiss</button></p>}
        {error && <p role="alert" className="mt-6 rounded-xl bg-[#b42318]/20 p-4 text-sm">{error}</p>}
        {!data && !error && <p className="mt-8 text-white/70">Loading what’s on {placeLabel === 'Anywhere' ? '' : `in ${placeLabel}`}…</p>}

        {data?.mode === 'search' && (
          <section className="mt-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-bold md:text-2xl">{data.q ? `Results for “${data.q}”` : CATEGORIES.find((c) => c.key === type)?.label ?? 'Results'}<span className="ml-2 text-base font-normal text-white/60">{data.results.length}{data.results.length === 60 ? '+' : ''}</span></h2>
              {(data.q || type) && <button type="button" onClick={() => { setText(''); set({ q: null, type: null }); }} className="min-h-10 text-sm font-semibold text-[#ecd9ae] underline">Back to Discover</button>}
            </div>
            {data.related.length > 0 && <p className="mt-1 text-xs text-white/55">Also matching: {data.related.join(', ')}</p>}
            {!type && Object.keys(data.counts).length > 1 && (
              <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4">
                {Object.entries(data.counts).map(([key, count]) => (
                  <button key={key} type="button" onClick={() => set({ type: TYPE_TO_TAB[key] ?? null })} className="min-h-10 shrink-0 rounded-full border border-white/20 px-3.5 text-sm font-semibold hover:border-clay-400">
                    {data.results.find((card) => card.type === key)?.typeLabel ?? key} ({count})
                  </button>
                ))}
              </div>
            )}
            {data.results.length === 0 ? (
              <div className="mt-6 rounded-2xl bg-white/[0.06] p-6 text-center ring-1 ring-white/10">
                <p className="font-semibold">Nothing matches yet{placeLabel !== 'Anywhere' ? ` in ${placeLabel}` : ''}.</p>
                <p className="mt-1 text-sm text-white/70">Try other words, fewer filters, or another city.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {filtersOn > 0 && <button type="button" onClick={() => set({ when: null, price: null, mode: null, open: null })} className="min-h-10 rounded-full bg-clay-400 px-4 text-sm font-bold text-acacia-700">Clear filters</button>}
                  {(params.get('country') || params.get('city')) && <button type="button" onClick={() => set({ country: null, city: null, anywhere: '1' })} className="min-h-10 rounded-full border border-white/30 px-4 text-sm font-semibold">Search everywhere</button>}
                  <Link href="/account/host" className="min-h-10 rounded-full border border-white/30 px-4 py-2.5 text-sm font-semibold">Host something yourself</Link>
                </div>
              </div>
            ) : (
              <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {data.results.map((card) => <li key={`${card.type}-${card.id}`}>{render(card)}</li>)}
              </ul>
            )}
          </section>
        )}

        {data?.mode === 'sections' && (
          <>
            <Row title={`Happening near you`} sub={`Opportunities in ${placeLabel === 'Anywhere' ? 'every city' : `${placeLabel} and nearby`}.`} cards={data.sections.happeningNear} render={render} seeAll={`${pathname}?${new URLSearchParams({ ...Object.fromEntries(params), type: 'activities' }).toString()}`} />
            <Row title="Recommended for you" sub={data.personalised ? 'Based on the interests on your profile.' : status === 'authenticated' ? 'Add interests to your profile to personalise this.' : 'Sign in and add your interests to personalise this.'} cards={data.sections.recommended} render={render} />
            <Row title="Upcoming trips & tours" sub="Travel and experience Tanzania and beyond." cards={data.sections.trips} render={(card) => <OpportunityCard card={card} saved={saved.has(`TRIP:${card.id}`)} onSave={save} wide />} seeAll="/travel" />
            <Row title="Popular communities & groups" sub="Ranked by real membership. Join discussions and meet people." cards={data.sections.popular} render={render} seeAll={`${pathname}?${new URLSearchParams({ ...Object.fromEntries(params), type: 'communities' }).toString()}`} />
            {data.sections.exploreMore.length > 0 && (
              <section className="mt-10">
                <h2 className="text-xl font-bold md:text-2xl">Explore more {location?.city ? `near ${location.city}` : ''}</h2>
                <p className="text-sm text-white/65">Places listed on Enhakkore Explore.</p>
                <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {data.sections.exploreMore.map((category) => (
                    <li key={category.id}>
                      <Link href={`/explore?q=${encodeURIComponent(category.name)}${params.get('country') ? `&country=${params.get('country')}` : ''}${params.get('city') ? `&city=${params.get('city')}` : ''}`} className="flex min-h-16 items-center justify-between gap-2 rounded-2xl bg-white/[0.07] px-4 py-3 ring-1 ring-white/10 hover:ring-clay-400/60">
                        <span className="font-semibold">{category.name}</span>
                        <span className="text-xs text-white/60">{category.count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <Row title="Discover beyond your location" sub="Elsewhere on Enhakkore — online, other cities and international." cards={data.sections.beyond} render={render} />
            {Object.values(data.sections).every((list) => Array.isArray(list) && list.length === 0) && (
              <div className="mt-10 rounded-2xl bg-white/[0.06] p-6 text-center ring-1 ring-white/10">
                <p className="font-semibold">Nothing is listed {placeLabel !== 'Anywhere' ? `in ${placeLabel}` : ''} yet.</p>
                <p className="mt-1 text-sm text-white/70">Be the first: host an activity, start a group, or look further afield.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Link href="/account/host" className="min-h-10 rounded-full bg-clay-400 px-4 py-2.5 text-sm font-bold text-acacia-700">Host & organise</Link>
                  <button type="button" onClick={() => set({ country: null, city: null, anywhere: '1' })} className="min-h-10 rounded-full border border-white/30 px-4 text-sm font-semibold">Show everywhere</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
