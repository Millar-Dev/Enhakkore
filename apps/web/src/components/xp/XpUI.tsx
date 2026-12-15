import Link from 'next/link';
import type { ReactNode } from 'react';
import { COUNTRIES, EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { AutoSubmit } from './AutoSubmit';
import { When } from '@/components/ui/When';
import { venueText } from '@/lib/venueTime';

/**
 * The Experiences look: white, app-like, photo-first, with one accent
 * colour per category. Server-safe pieces shared by every Experiences page.
 */

export interface XpCardData {
  type: 'ACTIVITY' | 'EVENT' | 'GATHERING' | 'COMMUNITY';
  id: string;
  slug: string;
  title: string;
  href: string;
  image: string | null;
  startsAt: string | null;
  /** Venue zone, when the API sends one. */
  timeZone?: string | null;
  where: string | null;
  category: string | null;
  section: string | null;
  count: number;
  countLabel: string;
  capacity: number | null;
  featured: boolean;
  host?: string | null;
}
export interface XpRows { featured: XpCardData[]; recommended: XpCardData[]; upcoming: XpCardData[]; popular: XpCardData[]; total: number }
export interface CommunityTileData { id: string; slug: string; name: string; summary: string | null; image: string | null; logo?: string | null; official: boolean; accessType?: string; chatEnabled?: boolean; featured: boolean; category: string | null; section: string | null; country: string | null; countryCode?: string | null; region?: string | null; members: number; groups: number; href: string; mine?: boolean; kind?: string; institution?: string | null; course?: string | null }

export const CATEGORY = Object.fromEntries(EXPERIENCE_CATEGORIES.map((c) => [c.key, c])) as Record<string, (typeof EXPERIENCE_CATEGORIES)[number]>;
export const SECTION_PATH: Record<string, string> = { SPORTS: 'sports', ENTERTAINMENT: 'entertainment', ARTS: 'arts', LEARNING: 'learning', EVENTS: 'events', NIGHTLIFE: 'nightlife' };

/** A small picture for every subcategory, so tiles read at a glance. */
export const SUB_ICON: Record<string, string> = {
  Football: '⚽', 'Running & Jogging': '🏃', 'Jogging and Running': '🏃', Basketball: '🏀', Tennis: '🎾', Volleyball: '🏐', Cycling: '🚴', Swimming: '🏊', 'Gym & Fitness': '🏋️', 'Gym and Fitness': '🏋️', 'Hiking & Outdoors': '🥾', 'Other Sports': '🏅', 'Roller Skating': '🛼',
  'Health Courses': '🩺', 'Business Courses': '📊', 'Movies & Cinema': '🎬', 'Anime & Manga': '🍥', 'Animation & Cartoons': '🧸', 'Music & Live Shows': '🎤', 'Comedy & Theatre': '🎭', 'Esports & Spectator Entertainment': '🎮', 'Live Performance & Shows': '🎪', 'TV & Digital Entertainment': '📺',
  'Painting & Drawing': '🎨', Photography: '📷', 'Music Making': '🎸', Dance: '💃', 'Crafts & Design': '🧵', 'Writing & Poetry': '✍️', 'Theatre & Acting': '🎭', Exhibitions: '🖼️',
  'Study Groups': '📚', Languages: '🗣️', 'Tech & Coding': '💻', 'Business & Careers': '💼', Workshops: '🛠️', 'Book Clubs': '📖', 'Talks & Seminars': '🎙️',
  'Awards & Recognition': '🏆', 'Government & Official': '🏛️', 'Tourism & Travel Events': '🌴', 'Private & Social Events': '🎉', 'Corporate & Business': '💼', 'Sports Events': '🏟️', 'Motorsport & Rallies': '🏁', 'Culture & Lifestyle': '🎎',
  'House Parties': '🏠', 'Club Nights': '🎧', 'Rooftop Parties': '🌆', Lounges: '🍸', Brunches: '🥂', 'Social Meetups': '👥', 'Pool Parties': '🏊', 'Beach Parties': '🏖️', 'Birthday Parties': '🎂', 'Game Nights': '🎲', 'Karaoke Nights': '🎤', 'Boat Parties': '🛥️',
};

/** A venue time as text, with its zone label ("Sat 19 Dec, 19:00 GMT+3"); "Ongoing" without a date. Prefer <When> in JSX (adds the member's time). */
export function when(iso: string | null, zone?: string | null) {
  return iso ? venueText(iso, zone) : 'Ongoing';
}

/** Colourful banner across the full width of the screen (no box), with the search and filters inside. */
export function XpIntro({ section, title, blurb, kicker, children }: { section?: string; title: string; blurb: string; kicker?: string; children?: ReactNode }) {
  const c = section ? CATEGORY[section] : null;
  return (
    <section className={`bleed relative overflow-hidden bg-gradient-to-br ${c?.gradient ?? 'from-[#111521] via-[#6b4f24] to-[#b38a52]'} pb-6 pt-6 text-white sm:pb-8 sm:pt-8`}>
      <span aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-white/10 blur-2xl" />
      <span aria-hidden className="pointer-events-none absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-[#d4b07a]/30 blur-3xl" />
      {kicker && <p className="relative text-[0.6875rem] font-bold uppercase tracking-[0.25em] text-white/80">{kicker}</p>}
      <h1 className="relative mt-1 text-[1.9rem] font-extrabold leading-[1.05] tracking-tight sm:text-[2.4rem]">{title}</h1>
      <p className="relative mt-1.5 max-w-xl text-[0.9375rem] leading-snug text-white/90">{blurb}</p>
      {children && <div className="relative mt-4">{children}</div>}
    </section>
  );
}

/** Search with a country selector and a filter drawer; a plain GET form, so it works everywhere. */
export function XpSearch({ action, placeholder, q, country, hidden = {}, filters }: { action: string; placeholder: string; q?: string; country?: string; hidden?: Record<string, string | undefined>; filters?: ReactNode }) {
  return (
    <form action={action} className="space-y-2">
      {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <div className="flex gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-4 text-[#0b0e16] shadow-sm">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input name="q" defaultValue={q ?? ''} placeholder={placeholder} aria-label={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-[#5d6474]" />
        </label>
        <details className="relative">
          <summary aria-label="Filters" className="flex h-12 w-12 cursor-pointer list-none items-center justify-center rounded-full border border-white/50 bg-white/10 text-white backdrop-blur [&::-webkit-details-marker]:hidden">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>
          </summary>
          <div className="absolute right-0 z-30 mt-2 w-[min(20rem,calc(100vw-2rem))] space-y-3 rounded-2xl bg-white p-4 text-[#0b0e16] shadow-2xl">
            {filters}
            <button className="min-h-11 w-full rounded-full bg-[#0b0e16] text-sm font-semibold text-white">Apply</button>
          </div>
        </details>
      </div>
      <CountryPicker country={country} />
    </form>
  );
}

/** Country first (never the city): communities and listings are national. */
export function CountryPicker({ country, name = 'country', tone = 'dark' }: { country?: string; name?: string; tone?: 'dark' | 'light' }) {
  return (
    <label className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold ${tone === 'dark' ? 'bg-white/15 text-white' : 'bg-[#f7f4ee] text-[#0b0e16]'}`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></svg>
      <span className="sr-only">Country</span>
      <AutoSubmit name={name} defaultValue={country ?? ''} className={`max-w-[11rem] bg-transparent outline-none ${tone === 'dark' ? '[&>option]:text-[#0b0e16]' : ''}`}>
        <option value="">All countries</option>
        {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
      </AutoSubmit>
    </label>
  );
}

/** The six Experiences categories as colourful tiles. */
export function CategoryTiles({ active }: { active?: string }) {
  return (
    <ul className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 lg:grid-cols-6">
      {EXPERIENCE_CATEGORIES.map((c) => (
        <li key={c.key} className="w-[7.25rem] shrink-0 sm:w-auto">
          <Link href={`/experiences/${SECTION_PATH[c.key]}`} aria-current={active === c.key ? 'page' : undefined} className={`flex h-[6.5rem] flex-col items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-br ${c.gradient} px-2 text-center text-white shadow-[0_10px_22px_-14px_rgba(0,0,0,0.6)] transition active:scale-95 ${active === c.key ? 'ring-4 ring-offset-2 ring-[#0b0e16]/20' : ''}`}>
            <span aria-hidden className="text-[1.75rem] leading-none">{({ SPORTS: '🏃', ENTERTAINMENT: '🎬', ARTS: '🎨', LEARNING: '🎓', EVENTS: '📅', NIGHTLIFE: '🍸' } as Record<string, string>)[c.key]}</span>
            <span className="text-[0.8125rem] font-bold leading-tight">{c.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A titled row that scrolls sideways on phones and wraps into a grid on wide screens. */
export function XpRow({ title, icon, href, linkLabel = 'View all', children, grid = true }: { title: string; icon?: string; href?: string; linkLabel?: string; children: ReactNode; grid?: boolean }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight text-[#0b0e16] sm:text-[1.4rem]">{icon && <span aria-hidden>{icon}</span>}{title}</h2>
        {href && <Link href={href} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-bold text-[#8a6630]">{linkLabel} <span aria-hidden>→</span></Link>}
      </div>
      <ul className={`no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 ${grid ? 'lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0' : ''}`}>{children}</ul>
    </section>
  );
}
export const ROW_ITEM = 'w-[72vw] max-w-[19rem] shrink-0 snap-start sm:w-[16rem] lg:w-auto lg:max-w-none';

/** One card for an activity, event or Social & Nightlife experience. Counts are real; nothing is invented. */
export function XpCard({ card, dark = false }: { card: XpCardData; dark?: boolean }) {
  const accent = CATEGORY[card.section ?? '']?.accent ?? '#b38a52';
  const label = card.count > 0 ? `${card.count.toLocaleString()} ${card.countLabel}` : null;
  return (
    <Link href={card.href} prefetch={false} className="group block overflow-hidden rounded-2xl bg-white shadow-[0_6px_20px_-12px_rgba(0,0,0,0.35)] ring-1 ring-black/5">
      <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-[#111521] to-[#b38a52]">
        {card.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" />
        ) : (
          <span aria-hidden className="flex h-full items-center justify-center text-5xl">{SUB_ICON[card.category ?? ''] ?? '✨'}</span>
        )}
        {dark && <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" aria-hidden />}
        {card.category && <span className="absolute left-2.5 top-2.5 rounded-full px-2.5 py-1 text-[0.6875rem] font-bold text-white shadow" style={{ backgroundColor: accent }}>{card.category}</span>}
        {card.featured && <span className="absolute right-2.5 top-2.5 rounded-full bg-[#d4b07a] px-2.5 py-1 text-[0.6875rem] font-bold text-[#0b0e16]">Featured</span>}
        {dark && (
          <span className="absolute inset-x-3 bottom-3 text-white">
            <span className="line-clamp-2 text-[1.05rem] font-extrabold leading-tight">{card.title}</span>
            <span className="mt-1 block truncate text-xs text-white/85">{card.startsAt ? <When at={card.startsAt} venueTz={card.timeZone ?? null} /> : 'Ongoing'}{card.where ? ` · ${card.where}` : ''}</span>
          </span>
        )}
      </div>
      {!dark && (
        <div className="space-y-1 p-3">
          <p className="line-clamp-1 text-[0.98rem] font-bold text-[#0b0e16]">{card.title}</p>
          <p className="flex items-center gap-1.5 text-[0.8125rem] text-[#232838]"><span aria-hidden style={{ color: accent }}>📅</span>{card.startsAt ? <When at={card.startsAt} venueTz={card.timeZone ?? null} /> : 'Ongoing'}</p>
          {card.where && <p className="flex items-center gap-1.5 truncate text-[0.8125rem] text-[#232838]"><span aria-hidden style={{ color: accent }}>📍</span><span className="truncate">{card.where}</span></p>}
          {label && <p className="text-[0.75rem] font-semibold text-[#5d6474]">👥 {label}{card.capacity ? ` · ${card.capacity.toLocaleString()} capacity` : ''}</p>}
        </div>
      )}
    </Link>
  );
}

/** A community (or group) tile: photo, name, real member and group counts. */
export function CommunityTile({ c, action }: { c: CommunityTileData; action?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.4)] ring-1 ring-black/5">
      <Link href={c.href} prefetch={false} className="flex min-w-0 flex-1 items-center gap-3">
        <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-gradient-to-br from-[#217a4d] to-[#1a6340]">
          {c.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.logo} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : c.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.image} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <span aria-hidden className="flex h-full items-center justify-center text-2xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>
          )}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1 text-[1rem] font-bold leading-tight text-[#0b0e16]">
            <span className="truncate">{c.name}</span>
            {c.official && <span title="Run by Enhakkore" aria-label="Run by Enhakkore" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#d4b07a] text-[0.6rem] text-[#0b0d14]">✓</span>}
          </span>
          <span className="block truncate text-[0.8125rem] text-[#5d6474]">{[c.category, c.region ?? c.country].filter(Boolean).join(' · ')}</span>
          <span className="block text-[0.8125rem] font-semibold text-[#232838]">👥 {c.members.toLocaleString()} member{c.members === 1 ? '' : 's'}{c.groups ? ` · ${c.groups} groups` : ''}</span>
        </span>
      </Link>
      {action}
    </div>
  );
}

/** Subcategory tiles ("Browse Sports", "Explore Categories"). */
export function SubTiles({ items, hrefFor, active, more }: { items: { name: string; slug: string }[]; hrefFor: (slug: string) => string; active?: string; more?: { href: string; label: string } }) {
  return (
    <ul className="grid grid-cols-3 gap-2 min-[400px]:grid-cols-4 sm:grid-cols-6 lg:grid-cols-8">
      {items.map((s) => (
        <li key={s.slug}>
          <Link href={hrefFor(s.slug)} aria-current={active === s.slug ? 'page' : undefined} className={`flex h-full min-h-[5.5rem] flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-2 text-center text-[0.75rem] font-semibold leading-tight ${active === s.slug ? 'bg-[#0b0e16] text-white' : 'bg-[#f7f4ee] text-[#0b0e16] hover:bg-[#f4efe6]'}`}>
            <span aria-hidden className="text-[1.6rem] leading-none">{SUB_ICON[s.name] ?? '✨'}</span>
            <span className="[overflow-wrap:break-word]">{s.name}</span>
          </Link>
        </li>
      ))}
      {more && (
        <li>
          <Link href={more.href} className="flex h-[5.5rem] flex-col items-center justify-center gap-1 rounded-2xl bg-[#f7f4ee] text-[0.72rem] font-semibold text-[#0b0e16]"><span aria-hidden className="text-[1.6rem] leading-none">•••</span>{more.label}</Link>
        </li>
      )}
    </ul>
  );
}

/** "Discover More": ordinary page shortcuts, not fixed buttons. */
export function DiscoverMore({ items }: { items: { href: string; title: string; body: string; icon: string; tone: string }[] }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-2 text-[1.25rem] font-extrabold tracking-tight text-[#0b0e16] sm:text-[1.4rem]"><span aria-hidden>🧭</span>Discover More</h2>
      <ul className="grid gap-3 sm:grid-cols-3">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className={`flex min-h-[4.5rem] items-center gap-3 rounded-2xl p-4 ${i.tone}`}>
              <span aria-hidden className="text-2xl">{i.icon}</span>
              <span className="min-w-0 flex-1"><span className="block font-bold text-[#0b0e16]">{i.title}</span><span className="block text-[0.8125rem] text-[#232838]">{i.body}</span></span>
              <span aria-hidden className="text-lg text-[#232838]">›</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function XpEmpty({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-[#d8d0c2] bg-[#fbf9f5] p-6 text-center">
      <p className="text-[1.05rem] font-bold text-[#0b0e16]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-[#5d6474]">{body}</p>
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export const PRIMARY = 'inline-flex min-h-11 items-center justify-center rounded-full bg-[#d4b07a] px-5 text-sm font-bold text-[#0b0d14] shadow-[0_8px_18px_-10px_rgba(212,176,122,0.9)]';
export const SECONDARY = 'inline-flex min-h-11 items-center justify-center rounded-full border border-[#0b0e16] px-5 text-sm font-bold text-[#0b0e16]';
