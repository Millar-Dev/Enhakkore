'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { COUNTRIES, EXPERIENCE_CATEGORIES, slugify } from '@enhakkore/shared';
import { WishHeart, WishlistHost } from '@/components/explore/BnbClient';
import { API_URL, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { touchScreen, usePinnedWhileTyping } from '@/lib/keyboard';
import { SUB_ICON, when } from './XpUI';

/* ------------------------------------------------------------------ */
/* Compact floating dropdown with its own search                       */
/* ------------------------------------------------------------------ */

export interface Option { value: string; label: string; icon?: ReactNode; hint?: string }

/**
 * A filter chip that opens a small floating panel under it: a search box
 * and a scrollable list. One choice; choosing closes the panel.
 */
export function FilterDropdown({ label, value, options, onChange, placeholder, wide = false, empty = 'Nothing found', onQuery, chosenLabel }: { label: string; value: string; options: Option[]; onChange: (v: string) => void; placeholder: string; wide?: boolean; empty?: string; onQuery?: (q: string) => void; chosenLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  // Long lists (thousands of clubs) are searched on the server as you type.
  useEffect(() => { if (!onQuery) return; const t = setTimeout(() => onQuery(q.trim()), 250); return () => clearTimeout(t); }, [q, onQuery]);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pinned = usePinnedWhileTyping(panel, open);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const chosen = options.find((o) => o.value === value) ?? (value && chosenLabel ? { value, label: chosenLabel } : undefined);
  const list = useMemo(() => { const n = q.trim().toLowerCase(); return n && !onQuery ? options.filter((o) => o.label.toLowerCase().includes(n)) : options; }, [q, options, onQuery]);
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen((v) => !v); setQ(''); }} className={`inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition ${chosen ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-ds-line bg-ds-surface-raised text-ds-ink'}`}>
        {chosen ? <>{chosen.icon}{chosen.label}</> : label}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden className={open ? 'rotate-180' : ''}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div ref={panel} data-keyboard-managed style={pinned ?? undefined} role="dialog" aria-label={label} className={`fixed left-3 right-3 z-50 mt-2 flex max-h-[min(26rem,70vh)] flex-col rounded-2xl bg-ds-surface-raised p-2 text-ds-ink shadow-[0_12px_36px_rgba(0,0,0,0.22)] ring-1 ring-black/5 sm:absolute sm:left-0 sm:right-auto ${wide ? 'sm:w-80' : 'sm:w-72'}`}>
          <label className="flex h-10 shrink-0 items-center gap-2 rounded-xl bg-ds-surface-sunken px-3">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5d6474" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input autoFocus={!touchScreen()} type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
          <ul role="listbox" className="mt-1 min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
            {value && (
              <li><button type="button" onClick={() => { onChange(''); setOpen(false); }} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-ds-primary-strong hover:bg-ds-primary-soft">✕ Clear</button></li>
            )}
            {list.map((o) => (
              <li key={o.value}>
                <button type="button" role="option" aria-selected={o.value === value} onClick={() => { onChange(o.value); setOpen(false); }} className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-ds-line ${o.value === value ? 'font-bold' : ''}`}>
                  {o.icon && <span className="flex h-7 w-7 shrink-0 items-center justify-center text-lg" aria-hidden>{o.icon}</span>}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="shrink-0 text-xs text-ds-ink-muted">{o.hint}</span>}
                  {o.value === value && <span aria-hidden>✓</span>}
                </button>
              </li>
            ))}
            {!list.length && <li className="px-3 py-4 text-center text-sm text-ds-ink-muted">{empty}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

export const COUNTRY_OPTIONS: Option[] = COUNTRIES.map((c) => ({ value: c.code, label: c.name, icon: <span>{flag(c.code)}</span> }));
function flag(code: string) {
  return code.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}

/** Search params as state: changing a filter updates the address (shareable, back works). */
function useParamState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const set = useCallback((patch: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) next.set(k, v); else next.delete(k); }
    router.replace(`${pathname}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  }, [params, pathname, router]);
  return { get, set, key: params.toString() };
}

/** Loads page after page as the visitor scrolls. */
function useInfinite<T>(build: (page: number) => string, deps: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [extra, setExtra] = useState<Record<string, unknown>>({});
  const sentinel = useRef<HTMLDivElement>(null);
  const load = useCallback(async (p: number) => {
    setBusy(true);
    try {
      const r = await api.get<{ items: T[]; hasMore: boolean } & Record<string, unknown>>(build(p));
      setItems((cur) => (p === 1 ? r.items : [...(cur ?? []), ...r.items]));
      setMore(!!r.hasMore);
      setExtra(r);
      setPage(p);
    } catch {
      if (p === 1) setItems([]);
      setMore(false);
    } finally {
      setBusy(false);
    }
  }, [build]);
  useEffect(() => { setItems(null); void load(1); }, [deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && !busy && void load(page + 1), { rootMargin: '500px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, busy, page, load]);
  return { items, busy, more, sentinel, extra };
}

function SearchBox({ value, onSubmit, placeholder }: { value: string; onSubmit: (v: string) => void; placeholder: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); onSubmit(text.trim()); }} className="flex h-12 items-center gap-2 rounded-full border border-ds-line bg-ds-surface-raised px-4 shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0b0e16" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-ds-ink-muted" />
      {text && <button type="button" aria-label="Clear search" onClick={() => { setText(''); onSubmit(''); }} className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ds-ink-muted hover:bg-ds-line">✕</button>}
    </form>
  );
}

const chip = (on: boolean) => `inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition ${on ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-ds-line bg-ds-surface-raised text-ds-ink'}`;

/* ------------------------------------------------------------------ */
/* Communities directory                                               */
/* ------------------------------------------------------------------ */

interface CommunityItem { id: string; slug: string; name: string; summary: string | null; image: string | null; official: boolean; members: number; groups: number; category: string | null; country: string | null; href: string; region?: string | null; parent?: string | null }
/** One community or group in a two-column grid: square photo, members, name, line of text. */
function CommunityGridItem({ c }: { c: CommunityItem }) {
  return (
    <li>
      <Link href={c.href} className="group block" prefetch={false}>
        <div className="relative aspect-square overflow-hidden rounded-2xl bg-gradient-to-br from-[#e3c891] to-[#b38a52]">
          {c.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" />
          ) : <span aria-hidden className="flex h-full items-center justify-center text-5xl">{SUB_ICON[c.category ?? ''] ?? '👥'}</span>}
          <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-[0.72rem] font-bold text-white backdrop-blur">👥 {c.members.toLocaleString()}</span>
          <span className="absolute right-1 top-1"><WishHeart itemType="COMMUNITY" itemId={c.id} image={c.image} size={24} /></span>
        </div>
        <p className="mt-2 flex items-center gap-1 text-[0.95rem] font-bold leading-tight text-ds-ink"><span className="truncate">{c.name}</span>{c.official && <span aria-label="Verified by Enhakkore" title="Run by Enhakkore" className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ds-primary text-[0.6rem] text-ds-primary-ink">✓</span>}</p>
        {(c.parent || c.region || c.country) && <p className="mt-0.5 truncate text-[0.75rem] font-semibold text-ds-primary-strong">{[c.parent, c.region ?? c.country].filter(Boolean).join(' · ')}</p>}
        {c.summary && <p className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-snug text-ds-ink-muted">{c.summary}</p>}
      </Link>
    </li>
  );
}


/** All communities in one continuous two-column grid, with compact dropdown filters. */
export function CommunitiesDirectory({ sports, clubs }: { sports: { slug: string; name: string }[]; clubs: { slug: string; name: string; logoUrl: string | null }[] }) {
  const p = useParamState();
  const sport = p.get('sport');
  const club = p.get('club');
  const country = p.get('country');
  const q = p.get('q');
  const section = p.get('section') || (sport || !club ? 'SPORTS' : '');
  const build = useCallback((page: number) => `/public/xp/communities?${new URLSearchParams(Object.entries({ page: String(page), pageSize: '24', section: club ? '' : section, category: sport, club, country, q }).filter(([, v]) => !!v) as [string, string][])}`, [section, sport, club, country, q]);
  const { items, busy, more, sentinel } = useInfinite<CommunityItem>(build, p.key);
  // Sports (the default) filters by sport and club; Entertainment, Arts and Learning by their own categories.
  const own = section && section !== 'SPORTS' ? EXPERIENCE_CATEGORIES.find((c) => c.key === section) : undefined;
  const sportOptions: Option[] = own
    ? own.subcategories.map((name) => ({ value: slugify(name), label: name, icon: <span>{SUB_ICON[name] ?? '✨'}</span> }))
    : sports.map((s) => ({ value: s.slug, label: s.name, icon: <span>{SUB_ICON[s.name] ?? '🏅'}</span> }));
  const [clubList, setClubList] = useState(clubs);
  const searchClubs = useCallback((term: string) => {
    void api.get<{ items: typeof clubs }>(`/public/xp/clubs${term ? `?q=${encodeURIComponent(term)}` : ''}`).then((r) => setClubList(r.items)).catch(() => undefined);
  }, []);
  const clubOptions: Option[] = [{ value: 'all', label: 'Big clubs worldwide', icon: <span>🌍</span> }, ...clubList.map((c) => ({ value: c.slug, label: c.name, icon: c.logoUrl ? <img src={c.logoUrl} alt="" className="h-6 w-6 object-contain" /> : <span>🛡️</span> }))]; // eslint-disable-line @next/next/no-img-element
  const anyFilter = !!(sport || club || country || q);
  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-3 sm:px-6">
      <SearchBox value={q} onSubmit={(v) => p.set({ q: v })} placeholder="Search communities..." />
      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        <button type="button" onClick={() => p.set({ sport: '', club: '', country: '', q: '' })} aria-pressed={!anyFilter} className={chip(!anyFilter)}>All</button>
        <FilterDropdown label={own ? own.label : 'Sports & Fitness'} value={sport} options={sportOptions} onChange={(v) => p.set({ sport: v, club: '' })} placeholder={own ? `Search ${own.short.toLowerCase()}` : 'Search sports'} />
        {!own && <FilterDropdown label="Teams & Clubs" value={club} options={clubOptions} onChange={(v) => p.set({ club: v, sport: '' })} placeholder="Search teams or clubs" empty="No club found" onQuery={searchClubs} chosenLabel={club === 'all' ? 'Big clubs worldwide' : club ? clubs.find((c) => c.slug === club)?.name ?? club.replace(/-/g, ' ') : undefined} />}
        <FilterDropdown label="Country" value={country} options={COUNTRY_OPTIONS} onChange={(v) => p.set({ country: v })} placeholder="Search countries" />
      </div>
      {items === null ? <SkeletonGrid /> : items.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-ds-line p-8 text-center">
          <p className="font-bold">No communities match</p>
          <p className="mt-1 text-sm text-ds-ink-muted">{club ? 'No community is linked to this club yet.' : 'Try another sport or country, or clear the filters.'}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {anyFilter && <button type="button" onClick={() => p.set({ sport: '', club: '', country: '', q: '' })} className="inline-flex min-h-11 items-center rounded-full border border-ds-ink px-5 text-sm font-bold">Clear filters</button>}
            <Link href={`/experiences/suggest?section=${section || 'SPORTS'}`} className="inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Request a Community</Link>
          </div>
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((c) => <CommunityGridItem key={c.id} c={c} />)}
        </ul>
      )}
      <div ref={sentinel} aria-hidden className="h-4" />
      {busy && items !== null && <p className="py-4 text-center text-sm text-ds-ink-muted">Loading more…</p>}
      {!more && items && items.length > 8 && <p className="py-6 text-center text-sm text-ds-ink-muted">That’s every community here.</p>}
      <WishlistHost />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Activities directory                                                 */
/* ------------------------------------------------------------------ */

interface ActivityItem { id: string; slug: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null; category: string | null; summary: string; joined: number; capacity: number | null; host: string | null; status: string }

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function quickDates() {
  const now = new Date();
  const today = iso(now);
  const tomorrow = iso(new Date(now.getTime() + 86_400_000));
  const sat = new Date(now); sat.setDate(now.getDate() + ((6 - now.getDay() + 7) % 7));
  const sun = new Date(sat.getTime() + 86_400_000);
  const week = iso(new Date(now.getTime() + 6 * 86_400_000));
  return [
    { value: `${today}..${today}`, label: 'Today' },
    { value: `${tomorrow}..${tomorrow}`, label: 'Tomorrow' },
    { value: `${iso(sat)}..${iso(sun)}`, label: 'This weekend' },
    { value: `${today}..${week}`, label: 'Next 7 days' },
  ];
}

/** Activities in one continuous two-column grid: All, Upcoming, Following, Country, Date. */
export function ActivitiesDirectory({ sports }: { sports: { slug: string; name: string }[] }) {
  const p = useParamState();
  const { status } = useSession();
  const filter = p.get('filter') || 'all';
  const country = p.get('country');
  const q = p.get('q');
  const sport = p.get('sport');
  const dates = p.get('dates');
  const [from, to] = dates ? dates.split('..') : ['', ''];
  const build = useCallback((page: number) => `/public/xp/activities?${new URLSearchParams(Object.entries({ page: String(page), pageSize: '24', filter, country, q, category: sport, from, to }).filter(([, v]) => !!v) as [string, string][])}`, [filter, country, q, sport, from, to]);
  const { items, busy, more, sentinel, extra } = useInfinite<ActivityItem>(build, `${p.key}|${status}`);
  const [custom, setCustom] = useState({ from: from ?? '', to: to ?? '' });
  const [dateOpen, setDateOpen] = useState(false);
  const quick = quickDates();
  const dateLabel = dates ? (quick.find((x) => x.value === dates)?.label ?? `${from}${to && to !== from ? ` – ${to}` : ''}`) : '';
  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-3 sm:px-6">
      <SearchBox value={q} onSubmit={(v) => p.set({ q: v })} placeholder="Search activities..." />
      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        {(['all', 'upcoming', 'following'] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => p.set({ filter: f === 'all' ? '' : f })} className={chip(filter === f)}>{{ all: 'All', upcoming: 'Upcoming', following: 'Following' }[f]}</button>
        ))}
        <FilterDropdown label="Country" value={country} options={COUNTRY_OPTIONS} onChange={(v) => p.set({ country: v })} placeholder="Search countries" />
        <div className="relative shrink-0">
          <button type="button" aria-expanded={dateOpen} onClick={() => setDateOpen((v) => !v)} className={chip(!!dates)}>{dateLabel || 'Date'} <span aria-hidden className="ml-1 text-xs">▾</span></button>
          {dateOpen && (
            <div role="dialog" aria-label="Date" className="fixed left-3 right-3 z-50 mt-2 rounded-2xl bg-ds-surface-raised p-3 text-ds-ink shadow-[0_12px_36px_rgba(0,0,0,0.22)] ring-1 ring-black/5 sm:absolute sm:left-0 sm:right-auto sm:w-80">
              <div className="grid grid-cols-2 gap-2">
                {quick.map((d) => <button key={d.label} type="button" onClick={() => { p.set({ dates: d.value }); setDateOpen(false); }} className={`min-h-11 rounded-xl border text-sm font-semibold ${dates === d.value ? 'border-ds-primary bg-ds-primary text-ds-primary-ink' : 'border-ds-line'}`}>{d.label}</button>)}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-semibold">
                <label className="grid gap-1">From<input type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="h-11 rounded-xl border border-ds-line px-2 text-sm" /></label>
                <label className="grid gap-1">To<input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="h-11 rounded-xl border border-ds-line px-2 text-sm" /></label>
              </div>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={!custom.from} onClick={() => { p.set({ dates: `${custom.from}..${custom.to || custom.from}` }); setDateOpen(false); }} className="min-h-11 flex-1 rounded-xl bg-ds-primary text-sm font-bold text-ds-primary-ink disabled:bg-ds-line disabled:text-ds-ink-faint">Apply</button>
                {dates && <button type="button" onClick={() => { p.set({ dates: '' }); setCustom({ from: '', to: '' }); setDateOpen(false); }} className="min-h-11 rounded-xl border border-ds-line px-4 text-sm font-bold">Clear</button>}
              </div>
            </div>
          )}
        </div>
        {sports.length > 0 && <FilterDropdown label="Sport" value={sport} options={sports.map((s) => ({ value: s.slug, label: s.name, icon: <span>{SUB_ICON[s.name] ?? '🏅'}</span> }))} onChange={(v) => p.set({ sport: v })} placeholder="Search sports" />}
      </div>
      {extra.needsSignIn ? (
        <div className="mt-8 rounded-2xl border border-dashed border-ds-line p-8 text-center"><p className="font-bold">Sign in to see activities from people and groups you follow</p><Link href="/signin?next=/experiences/sports/activities?filter=following" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Sign in</Link></div>
      ) : items === null ? <SkeletonGrid /> : items.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-ds-line p-8 text-center">
          <p className="font-bold">No activities yet</p>
          <p className="mt-1 text-sm text-ds-ink-muted">{filter === 'following' ? 'Follow people or join groups to see their activities here.' : 'No activities yet. Join a sports group and organise the first one!'}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href="/experiences/sports/communities" className="inline-flex min-h-11 items-center rounded-full border border-ds-ink px-5 text-sm font-bold">Browse Communities</Link>
            <Link href="/experiences/create?type=activity" className="inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Create Activity</Link>
          </div>
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((a) => (
            <li key={a.id}>
              <Link href={a.href} className="group block" prefetch={false}>
                <div className="relative aspect-square overflow-hidden rounded-2xl bg-gradient-to-br from-[#217a4d] to-[#1a6340]">
                  {a.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.04]" />
                  ) : <span aria-hidden className="flex h-full items-center justify-center text-5xl">{SUB_ICON[a.category ?? ''] ?? '🏃'}</span>}
                  {a.joined > 0 && <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-[0.72rem] font-bold text-white backdrop-blur">👥 {a.joined} joined</span>}
                  {a.status === 'FULL' && <span className="absolute left-2 top-2 rounded-full bg-ds-surface-raised px-2 py-0.5 text-[0.7rem] font-bold">Full</span>}
                  <span className="absolute right-1 top-1"><WishHeart itemType="ACTIVITY" itemId={a.id} image={a.image} size={24} /></span>
                </div>
                <p className="mt-2 line-clamp-1 text-[0.95rem] font-bold text-ds-ink">{a.title}</p>
                <p className="truncate text-[0.8125rem] text-ds-ink">📅 {when(a.startsAt)}</p>
                {a.where && <p className="truncate text-[0.8125rem] text-ds-ink">📍 {a.where}</p>}
                <p className="mt-0.5 line-clamp-2 text-[0.78rem] leading-snug text-ds-ink-muted">{a.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div ref={sentinel} aria-hidden className="h-4" />
      {busy && items !== null && <p className="py-4 text-center text-sm text-ds-ink-muted">Loading more…</p>}
      <WishlistHost />
    </div>
  );
}

function SkeletonGrid() {
  return <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy="true">{Array.from({ length: 6 }, (_, i) => <li key={i}><div className="aspect-square animate-pulse rounded-2xl bg-ds-surface-sunken" /><div className="mt-2 h-4 w-3/4 animate-pulse rounded bg-ds-surface-sunken" /></li>)}</ul>;
}

/* API base for server components that link here. */
export const XP_API = API_URL;

/* ------------------------------------------------------------------ */
/* One category (Movies & Cinema, Anime & Manga…)                       */
/* ------------------------------------------------------------------ */

interface BrowseExtra {
  topics?: { label: string; slug: string; count: number }[];
  near?: { city: string | null; country: string | null } | null;
  total?: number;
  activities?: { id: string; type: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null }[];
  redirect?: string;
}

/**
 * A category's own page: a search bar, its subcategories as chips (nothing
 * else), and only its own communities and groups in a two-column grid — near
 * the member's home (the country and city on their account) first.
 */
export function CategoryBrowse({ slug, name, section }: { slug: string; name: string; section: string }) {
  const p = useParamState();
  const router = useRouter();
  const topic = p.get('topic');
  const q = p.get('q');
  const build = useCallback((page: number) => `/public/xp/categories/${slug}/browse?${new URLSearchParams(Object.entries({ page: String(page), pageSize: '24', topic, q }).filter(([, v]) => !!v) as [string, string][])}`, [slug, topic, q]);
  const { items, busy, more, sentinel, extra } = useInfinite<CommunityItem>(build, `${slug}|${p.key}`);
  const x = extra as BrowseExtra;
  useEffect(() => { if (x.redirect) router.replace(x.redirect); }, [x.redirect, router]);
  const topics = x.topics ?? [];
  const chosen = topics.find((t) => t.slug === topic);
  const nearLabel = x.near ? (x.near.city || x.near.country) : null;
  const title = (s: string | null) => (s ? s.replace(/\b\w/g, (ch) => ch.toUpperCase()) : '');
  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-3 sm:px-6">
      <SearchBox value={q} onSubmit={(v) => p.set({ q: v })} placeholder={`Search ${name}...`} />
      {topics.length > 0 && (
        <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="tablist" aria-label={`${name} subcategories`}>
          <button type="button" role="tab" aria-selected={!topic} onClick={() => p.set({ topic: '' })} className={chip(!topic)}>All</button>
          {topics.map((t) => (
            <button key={t.slug} type="button" role="tab" aria-selected={topic === t.slug} onClick={() => p.set({ topic: topic === t.slug ? '' : t.slug })} className={chip(topic === t.slug)}>
              {t.label}{t.count > 0 && <span className={`ml-1.5 text-xs ${topic === t.slug ? 'text-ds-primary-ink/70' : 'text-ds-ink-muted'}`}>{t.count}</span>}
            </button>
          ))}
        </div>
      )}
      {nearLabel && items && items.length > 0 && <p className="mt-3 text-[0.8125rem] text-ds-ink-muted">📍 Near {title(nearLabel)} first</p>}

      {x.activities && x.activities.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-2 text-[1.05rem] font-extrabold">Upcoming</h2>
          <ul className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
            {x.activities.map((a) => (
              <li key={`${a.type}-${a.id}`} className="w-[62vw] max-w-[15rem] shrink-0 snap-start">
                <Link href={a.href} className="block">
                  <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-gradient-to-br from-[#e3c891] to-[#b38a52]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {a.image ? <img src={a.image} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <span aria-hidden className="flex h-full items-center justify-center text-4xl">{SUB_ICON[name] ?? '📅'}</span>}
                  </div>
                  <p className="mt-1.5 truncate text-[0.9rem] font-bold">{a.title}</p>
                  <p className="truncate text-[0.75rem] text-ds-ink-muted">{[when(a.startsAt), a.where].filter(Boolean).join(' · ')}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {items === null ? <SkeletonGrid /> : items.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-dashed border-ds-line p-8 text-center">
          <p className="font-bold">{q ? `Nothing matches “${q}”` : chosen ? `No ${chosen.label} groups yet` : `No ${name} communities yet`}</p>
          <p className="mt-1 text-sm text-ds-ink-muted">{chosen ? `Start a ${chosen.label} group inside one of the ${name} communities, or ask us for a new community.` : 'Can’t find what you’re looking for? Tell us and the team will look at it.'}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {(q || topic) && <button type="button" onClick={() => p.set({ topic: '', q: '' })} className="inline-flex min-h-11 items-center rounded-full border border-ds-ink px-5 text-sm font-bold">Show all</button>}
            <Link href={`/experiences/suggest?section=${section}`} className="inline-flex min-h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Request a Community</Link>
          </div>
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((c) => <CommunityGridItem key={c.id} c={c} />)}
        </ul>
      )}
      <div ref={sentinel} aria-hidden className="h-4" />
      {busy && items !== null && <p className="py-4 text-center text-sm text-ds-ink-muted">Loading more…</p>}
      <WishlistHost />
    </div>
  );
}
