'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Crest, Loading, NotConnected, StandingsTab, type Fixture, type League } from './LiveSports';

/**
 * Leagues & Competitions (Teams & Clubs): a hub, All Leagues, Competitions and
 * Fixtures & Results. Professional competitions come from the live data
 * provider; local competitions (club cups, school and college tournaments,
 * community cups, challenges) are run by their organisers on Enhakkore.
 */

const GREEN = '#16a34a';
export const BASE = '/experiences/sports/clubs';
const LEVEL_LABEL: Record<string, string> = { INTERNATIONAL: 'International', CONTINENTAL: 'Continental', DOMESTIC: 'National', CUP: 'Cup' };

/** Flag for a country code; England for GB (the leagues here are English). */
export function flag(code: string | null | undefined) {
  if (!code) return '🌍';
  if (code === 'GB') return '🏴󠁧󠁢󠁥󠁮󠁧󠁿';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
export function countryLabel(l: { country: string | null; level?: string; slug?: string }) {
  if (l.country === 'GB') return 'England';
  if (l.country) return COUNTRIES.find((c) => c.code === l.country)?.name ?? l.country;
  if (l.slug?.startsWith('caf') || l.slug?.includes('africa')) return 'Africa';
  if (l.slug?.startsWith('uefa')) return 'Europe';
  return 'World';
}

/** Dark stadium hero with the back and bell buttons, like a sports app. */
export function Hero({ title, blurb, art = false, children }: { title: string; blurb?: string; art?: boolean; children?: ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-b-[1.75rem] bg-[#06210f] px-4 pb-5 pt-[calc(4.25rem+env(safe-area-inset-top))] text-white">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_0%,rgba(255,255,255,0.35),transparent_25%),radial-gradient(circle_at_85%_5%,rgba(255,255,255,0.3),transparent_22%),radial-gradient(ellipse_at_50%_115%,#1f8f3a_0%,transparent_60%),linear-gradient(180deg,#0b1d12_0%,#0c3a1b_100%)]" />
      {art && <div aria-hidden className="pointer-events-none absolute -right-2 top-14 select-none text-[6.5rem] leading-none drop-shadow-[0_8px_24px_rgba(255,200,60,0.45)] sm:right-10 sm:text-[8rem]">🏆<span className="absolute -bottom-2 -right-1 text-[3.2rem] sm:text-[4rem]">⚽</span></div>}
      <div className="relative mx-auto max-w-3xl">
        <h1 className={`font-extrabold leading-[1.05] tracking-tight ${art ? 'max-w-[15rem] text-[2rem] sm:max-w-none sm:text-[2.4rem]' : 'text-[2rem]'}`}>{title}</h1>
        {blurb && <p className="mt-2 max-w-[17rem] text-[0.9rem] text-white/85 sm:max-w-md">{blurb}</p>}
        {children && <div className="mt-4">{children}</div>}
      </div>
    </section>
  );
}

export function SearchPill({ value, onChange, placeholder, onFilter }: { value: string; onChange: (v: string) => void; placeholder: string; onFilter?: () => void }) {
  return (
    <div className="flex gap-2">
      <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full bg-white px-4 text-[#222] shadow-lg">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#222" strokeWidth="2.2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-[#717171]" />
      </label>
      {onFilter && (
        <button type="button" onClick={onFilter} aria-label="Sort" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white text-[#222] shadow-lg">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="#fff" /><circle cx="15" cy="12" r="2" fill="#fff" /><circle cx="8" cy="18" r="2" fill="#fff" /></svg>
        </button>
      )}
    </div>
  );
}

export function Chips<T extends string>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1">
      {options.map(([k, label]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className={`inline-flex h-10 shrink-0 items-center rounded-full px-4 text-sm font-semibold shadow-sm ${value === k ? 'text-white' : 'bg-white text-[#222] ring-1 ring-black/5'}`} style={value === k ? { background: GREEN } : undefined}>{label}</button>
      ))}
    </div>
  );
}

function SectionHead({ icon, title, href }: { icon: string; title: string; href?: string }) {
  return (
    <div className="mb-2.5 mt-6 flex items-center justify-between">
      <h2 className="flex items-center gap-2 text-[1.15rem] font-extrabold tracking-tight text-[#111]"><span aria-hidden style={{ color: GREEN }}>{icon}</span>{title}</h2>
      {href && <Link href={href} className="inline-flex min-h-10 items-center gap-1 text-sm font-bold" style={{ color: GREEN }}>See all →</Link>}
    </div>
  );
}

/** "Remind me" state for the signed-in member. */
export function useReminders() {
  const { status } = useSession();
  const router = useRouter();
  const [on, setOn] = useState<Set<string>>(new Set());
  useEffect(() => { if (status === 'authenticated') void api.get<{ items: string[] }>('/community/sports/reminders').then((r) => setOn(new Set(r.items))).catch(() => undefined); }, [status]);
  const toggle = useCallback(async (f: Fixture) => {
    if (status !== 'authenticated') return router.push(`/signin?next=${encodeURIComponent(window.location.pathname)}`);
    const source = f.source === 'LOCAL' ? 'LOCAL' : 'PROVIDER';
    const id = String(f.matchId ?? f.id);
    const key = `${source}:${id}`;
    try {
      if (on.has(key)) { await api.delete(`/community/sports/reminders/${source}/${id}`); setOn((s) => { const n = new Set(s); n.delete(key); return n; }); }
      else { await api.post('/community/sports/reminders', { source, matchId: id, title: `${f.home.name} vs ${f.away.name}`, kickoffAt: f.date, link: f.localSlug ? `${BASE}/c/${f.localSlug}` : `${BASE}/fixtures` }); setOn((s) => new Set(s).add(key)); }
    } catch (e) { window.alert(e instanceof ApiError ? e.message : 'Could not set the reminder.'); }
  }, [on, status, router]);
  return { isOn: (f: Fixture) => on.has(`${f.source === 'LOCAL' ? 'LOCAL' : 'PROVIDER'}:${String(f.matchId ?? f.id)}`), toggle };
}

const LIVE_SPORTS: [string, string][] = [['football', 'Live scores'], ['basketball', '🏀 Basketball'], ['volleyball', '🏐 Volleyball'], ['rugby', '🏉 Rugby'], ['hockey', '🏒 Ice Hockey'], ['handball', '🤾 Handball'], ['baseball', '⚾ Baseball'], ['american-football', '🏈 American Football'], ['local', '🏆 Local live']];

const dayTime = (iso: string) => {
  const d = new Date(iso);
  return { day: d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' }), time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) };
};

function Pill({ children, local }: { children: ReactNode; local?: boolean }) {
  return <span className={`inline-flex max-w-full items-center truncate rounded-full px-2.5 py-0.5 text-[0.7rem] font-bold text-white ${local ? 'bg-[#0f766e]' : 'bg-[#3b1d8f]'}`}>{children}</span>;
}

/** One upcoming fixture card with its Remind bell. */
export function FixtureCard({ f, reminders, big = false }: { f: Fixture; reminders: ReturnType<typeof useReminders>; big?: boolean }) {
  const t = dayTime(f.date);
  const on = reminders.isOn(f);
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-[0_2px_12px_rgba(0,0,0,0.06)] ring-1 ring-black/5" suppressHydrationWarning>
      <Link href={f.localSlug ? `${BASE}/c/${f.localSlug}` : `${BASE}/match/${f.id}`} className="min-w-0 flex-1">
        <Pill local={f.source === 'LOCAL'}>{f.league.name}</Pill>
        <span className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
          <TeamCol name={f.home.name} logo={f.home.logo} />
          <span className="text-xs font-semibold text-[#717171]">vs</span>
          <TeamCol name={f.away.name} logo={f.away.logo} />
        </span>
      </Link>
      <span className="shrink-0 text-right text-[0.8rem] text-[#484848]" suppressHydrationWarning>{f.live ? <span className="font-bold text-[#E31C5F]"><span className="flex items-center justify-end gap-1"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#E31C5F]" />LIVE {f.minute ? `${f.minute}′` : ''}</span><span className="block text-[1.1rem] tabular-nums text-[#111]">{f.score.home ?? 0} - {f.score.away ?? 0}</span></span> : <>{t.day}<span className="block text-[0.95rem] font-bold text-[#111]">{t.time}</span></>}</span>
      {!f.live && !f.finished && (
        <button type="button" onClick={() => void reminders.toggle(f)} aria-pressed={on} aria-label={on ? 'Reminder on — tap to cancel' : 'Remind me'} className={`flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl text-[0.62rem] font-bold ${on ? 'text-white' : 'bg-[#ecfbf1]'}`} style={on ? { background: GREEN } : { color: GREEN }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></svg>
          {big ? (on ? 'Set' : 'Remind') : ''}
        </button>
      )}
    </li>
  );
}

/** Badge above the name; initials when a team has no badge. */
function TeamCol({ name, logo }: { name: string; logo: string | null | undefined }) {
  return (
    <span className="flex min-w-0 flex-col items-center gap-1 text-center">
      {logo ? <Crest src={logo} size={30} /> : <Initials name={name} />}
      <span className="line-clamp-2 text-[0.8rem] font-bold leading-tight">{name}</span>
    </span>
  );
}
export function Initials({ name, size = 30 }: { name: string; size?: number }) {
  const text = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full bg-[#e9f9ee] text-[0.7rem] font-extrabold text-[#15803d] ring-1 ring-[#15803d]/20" style={{ width: size, height: size }}>{text}</span>;
}

export function ResultCard({ f }: { f: Fixture }) {
  return (
    <li className="relative rounded-2xl bg-white p-3 shadow-[0_2px_12px_rgba(0,0,0,0.06)] ring-1 ring-black/5">
      <Link href={f.localSlug ? `${BASE}/c/${f.localSlug}` : `${BASE}/match/${f.id}`} aria-label={`${f.home.name} vs ${f.away.name}: match details`} className="absolute inset-0 rounded-2xl" />
      <Pill local={f.source === 'LOCAL'}>{f.league.name}</Pill>
      <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[0.9rem] font-bold">
        <span className="flex min-w-0 items-center gap-2">{f.home.logo ? <Crest src={f.home.logo} size={28} /> : <Initials name={f.home.name} size={28} />}<span className="line-clamp-2 leading-tight">{f.home.name}</span></span>
        <span className="text-[1.05rem] tabular-nums">{f.score.home ?? '-'} - {f.score.away ?? '-'}</span>
        <span className="flex min-w-0 items-center justify-end gap-2"><span className="line-clamp-2 text-right leading-tight">{f.away.name}</span>{f.away.logo ? <Crest src={f.away.logo} size={28} /> : <Initials name={f.away.name} size={28} />}</span>
      </div>
      <p className="mt-1 text-center text-[0.7rem] text-[#717171]" suppressHydrationWarning>{dayTime(f.date).day}{f.source === 'LOCAL' ? ' · result entered by the organiser' : ''}</p>
    </li>
  );
}

function LeagueTile({ l }: { l: League }) {
  return (
    <Link href={`${BASE}/${l.slug}`} className="relative flex h-28 w-[8.75rem] shrink-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl bg-gradient-to-br from-[#2b0f45] to-[#0c0516] p-3 text-center text-white sm:w-auto">
      {l.logo ? <span className="rounded-xl bg-white p-1.5"><Crest src={l.logo} size={40} /></span> : <span aria-hidden className="text-3xl">🏆</span>}
      <span className="line-clamp-2 text-[0.85rem] font-extrabold leading-tight">{l.name}</span>
    </Link>
  );
}

interface Comp { source: 'PROVIDER' | 'LOCAL'; slug: string; name: string; kindLabel: string; country?: string | null; countryCode?: string | null; region?: string | null; logo: string | null; href: string; teams?: number | null }

function CompCard({ c }: { c: Comp }) {
  return (
    <Link href={c.href} className="flex w-[8.5rem] shrink-0 flex-col overflow-hidden rounded-2xl bg-white shadow-[0_2px_12px_rgba(0,0,0,0.08)] ring-1 ring-black/5 sm:w-auto">
      <span className="flex h-20 items-center justify-center bg-gradient-to-br from-[#5b0d0d] to-[#1c0505]">{c.logo ? <span className="rounded-xl bg-white p-1.5"><Crest src={c.logo} size={40} /></span> : <span aria-hidden className="text-4xl drop-shadow">🏆</span>}</span>
      <span className="truncate px-2 py-2 text-center text-[0.85rem] font-bold">{c.name}</span>
    </Link>
  );
}

/* ---------------------------------- Hub ---------------------------------- */

export function LeaguesHome({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  const [q, setQ] = useState('');
  const reminders = useReminders();
  const [upcoming, setUpcoming] = useState<{ items: Fixture[]; unavailable: string | null } | null>(null);
  const [live, setLive] = useState<Fixture[]>([]);
  const [comps, setComps] = useState<Comp[] | null>(null);
  const [teams, setTeams] = useState<{ id: number; name: string; logo: string; country: string }[]>([]);
  useEffect(() => {
    void api.get<{ items: Fixture[]; unavailable: string | null }>('/public/sports/schedule?mode=fixtures&range=week').then(setUpcoming).catch(() => setUpcoming({ items: [], unavailable: 'The fixtures service did not answer.' }));
    void api.get<{ provider: Comp[]; local: Comp[] }>('/public/sports/competitions?type=all').then((r) => setComps([...r.local.filter((c) => (c as unknown as { featured?: boolean }).featured), ...r.provider, ...r.local.filter((c) => !(c as unknown as { featured?: boolean }).featured)])).catch(() => setComps([]));
    if (connected) void api.get<{ available: boolean; items?: Fixture[] }>('/public/sports/live').then((r) => setLive(r.items ?? [])).catch(() => undefined);
  }, [connected]);
  useEffect(() => {
    const term = q.trim();
    if (!connected || term.length < 3) return setTeams([]);
    const t = setTimeout(() => void api.get<{ teams?: typeof teams }>(`/public/sports/search?q=${encodeURIComponent(term)}`).then((r) => setTeams(r.teams ?? [])).catch(() => setTeams([])), 300);
    return () => clearTimeout(t);
  }, [q, connected]);
  const featured = leagues.filter((l) => ['premier-league', 'la-liga', 'caf-champions-league', 'tanzania-premier-league', 'uefa-champions-league'].includes(l.slug));
  const term = q.trim().toLowerCase();
  const foundLeagues = term ? leagues.filter((l) => `${l.name} ${l.shortName ?? ''}`.toLowerCase().includes(term)) : [];
  const foundComps = term && comps ? comps.filter((c) => c.name.toLowerCase().includes(term)) : [];
  const tiles = [
    { href: `${BASE}/leagues`, label: 'All Leagues', icon: '🏆', bg: 'bg-[#e9f9ee]', fg: 'text-[#15803d]' },
    { href: `${BASE}/competitions`, label: 'Competitions', icon: '👥', bg: 'bg-[#f1ecfd]', fg: 'text-[#5b21b6]' },
    { href: `${BASE}/fixtures`, label: 'Fixtures & Results', icon: '📅', bg: 'bg-[#fdecef]', fg: 'text-[#be123c]' },
    { href: `${BASE}/standings`, label: 'Standings', icon: '📊', bg: 'bg-[#e8f1fe]', fg: 'text-[#1d4ed8]' },
  ];
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Leagues & Competitions" blurb="Discover leagues, tournaments and competitions to follow, watch or take part in." art>
        <SearchPill value={q} onChange={setQ} placeholder="Search leagues, competitions…" />
      </Hero>
      <div className="mx-auto max-w-3xl px-4">
        {term ? (
          <div className="mt-5 space-y-2">
            {[...foundLeagues.map((l) => ({ key: l.slug, href: `${BASE}/${l.slug}`, name: l.name, sub: `${flag(l.country)} ${countryLabel(l)} · ${LEVEL_LABEL[l.level] ?? ''}`, logo: l.logo })), ...foundComps.map((c) => ({ key: `c-${c.slug}`, href: c.href, name: c.name, sub: c.kindLabel, logo: c.logo })), ...teams.map((t) => ({ key: `t-${t.id}`, href: `${BASE}/team/${t.id}`, name: t.name, sub: t.country, logo: t.logo }))].map((x) => (
              <Link key={x.key} href={x.href} className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-3 shadow-sm ring-1 ring-black/5">{x.logo ? <Crest src={x.logo} size={28} /> : <span aria-hidden>🏆</span>}<span className="min-w-0 flex-1"><span className="block truncate font-bold">{x.name}</span><span className="block text-xs text-[#717171]">{x.sub}</span></span><span aria-hidden>›</span></Link>
            ))}
            {!foundLeagues.length && !foundComps.length && !teams.length && <p className="rounded-2xl bg-white p-5 text-center text-sm text-[#717171]">Nothing found{connected ? '' : ' (team search needs the live data service)'}.</p>}
          </div>
        ) : (
          <>
            <ul className="-mt-3 grid grid-cols-4 gap-2">
              {tiles.map((t) => <li key={t.href}><Link href={t.href} className={`flex h-[5.5rem] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-center text-[0.75rem] font-bold leading-tight shadow-sm ring-1 ring-black/5 ${t.bg} ${t.fg}`}><span aria-hidden className="text-[1.6rem] leading-none">{t.icon}</span>{t.label}</Link></li>)}
            </ul>

            <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4">{LIVE_SPORTS.map(([k, label]) => <Link key={k} href={k === 'football' || k === 'local' ? `${BASE}/live?sport=${k}` : `${BASE}/sport/${k}`} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-[0.82rem] font-semibold shadow-sm ring-1 ring-black/5">{k === 'football' && <span className="h-2 w-2 animate-pulse rounded-full bg-[#E31C5F]" />}{label}</Link>)}</div>
            {live.length > 0 && (<><SectionHead icon="🔴" title="Live now" href={`${BASE}/live`} /><ul className="grid gap-2.5">{live.slice(0, 3).map((f) => <FixtureCard key={String(f.id)} f={f} reminders={reminders} />)}</ul></>)}

            <SectionHead icon="☆" title="Featured Leagues" href={`${BASE}/leagues`} />
            <div className="no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0">{featured.map((l) => <LeagueTile key={l.slug} l={l} />)}</div>

            <SectionHead icon="📅" title="Upcoming Matches" href={`${BASE}/fixtures`} />
            {!upcoming ? <Loading /> : upcoming.items.length ? (
              <ul className="grid gap-2.5">{upcoming.items.slice(0, 3).map((f) => <FixtureCard key={`${f.source}-${f.id}`} f={f} reminders={reminders} big />)}</ul>
            ) : <p className="rounded-2xl bg-white p-5 text-center text-sm text-[#717171]">{upcoming.unavailable ? `No local matches this week. ${upcoming.unavailable}` : 'No matches scheduled this week.'}</p>}

            <SectionHead icon="🔥" title="Popular Competitions" href={`${BASE}/competitions`} />
            {comps === null ? <Loading /> : comps.length ? <div className="no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-4 sm:px-0">{comps.slice(0, 8).map((c) => <CompCard key={`${c.source}-${c.slug}`} c={c} />)}</div> : <p className="text-sm text-[#717171]">No competitions yet.</p>}

            <SectionHead icon="🧭" title="Discover More" />
            <div className="grid grid-cols-2 gap-2.5">
              <Link href={`${BASE}/leagues`} className="flex min-h-16 items-center gap-3 rounded-2xl bg-[#e9f9ee] px-3 font-bold text-[#14532d]"><span aria-hidden className="text-2xl">🏆</span>Browse All Leagues</Link>
              <Link href={`${BASE}/competitions/new`} className="flex min-h-16 items-center gap-3 rounded-2xl bg-[#fdecef] px-3 font-bold text-[#9f1239]"><span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E31C5F] text-xl text-white">+</span>Create Competition</Link>
            </div>
            {!connected && <div className="mt-5"><NotConnected reason="Live scores, fixtures and tables for professional leagues are not connected yet." /></div>}
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------- All Leagues ------------------------------- */

export function AllLeagues({ leagues }: { leagues: League[]; connected?: boolean }) {
  const [q, setQ] = useState('');
  const [level, setLevel] = useState<'ALL' | 'INTERNATIONAL' | 'CONTINENTAL' | 'DOMESTIC'>('ALL');
  const [byCountry, setByCountry] = useState(false);
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const l = leagues.filter((x) => x.level !== 'CUP' && (level === 'ALL' || x.level === level) && (!term || `${x.name} ${x.shortName ?? ''} ${countryLabel(x)}`.toLowerCase().includes(term)));
    return byCountry ? [...l].sort((a, b) => countryLabel(a).localeCompare(countryLabel(b)) || a.name.localeCompare(b.name)) : l;
  }, [leagues, q, level, byCountry]);
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="All Leagues"><SearchPill value={q} onChange={setQ} placeholder="Search leagues…" onFilter={() => setByCountry((v) => !v)} /></Hero>
      <div className="mx-auto max-w-3xl px-4">
        <div className="-mt-1 pt-3"><Chips options={[['ALL', 'All'], ['INTERNATIONAL', 'International'], ['CONTINENTAL', 'Continental'], ['DOMESTIC', 'National']]} value={level} onChange={setLevel} /></div>
        {byCountry && <p className="mt-1 text-xs text-[#717171]">Sorted by country.</p>}
        <ul className="mt-3 divide-y divide-[#f0f0f0] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
          {list.map((l) => (
            <li key={l.slug}><Link href={`${BASE}/${l.slug}`} className="flex min-h-[4.5rem] items-center gap-3 px-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2b0f45] to-[#0c0516]">{l.logo ? <span className="rounded-lg bg-white p-1"><Crest src={l.logo} size={34} /></span> : <span aria-hidden className="text-2xl">🏆</span>}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-[1.02rem] font-extrabold">{l.name}</span><span className="block text-[0.85rem] text-[#484848]">{flag(l.country)} {countryLabel(l)} <span className="text-[#999]">·</span> {LEVEL_LABEL[l.level] ?? ''}</span></span>
              <span aria-hidden className="text-xl text-[#222]">›</span>
            </Link></li>
          ))}
          {!list.length && <li className="p-6 text-center text-sm text-[#717171]">No league matches.</li>}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------- Competitions ------------------------------ */

export function Competitions() {
  const [q, setQ] = useState('');
  const [type, setType] = useState<'all' | 'cups' | 'tournaments' | 'challenges'>('all');
  const [data, setData] = useState<{ provider: Comp[]; local: Comp[] } | null>(null);
  useEffect(() => {
    setData(null);
    const t = setTimeout(() => void api.get<{ provider: Comp[]; local: Comp[] }>(`/public/sports/competitions?type=${type}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`).then(setData).catch(() => setData({ provider: [], local: [] })), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [type, q]);
  const items = data ? [...data.provider, ...data.local] : null;
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Competitions"><SearchPill value={q} onChange={setQ} placeholder="Search competitions…" /></Hero>
      <div className="mx-auto max-w-3xl px-4">
        <div className="pt-3"><Chips options={[['all', 'All'], ['cups', 'Cups'], ['tournaments', 'Tournaments'], ['challenges', 'Challenges']]} value={type} onChange={setType} /></div>
        <div className="mt-3 flex justify-end"><Link href={`${BASE}/competitions/new`} className="inline-flex h-10 items-center gap-1 rounded-full bg-[#E31C5F] px-4 text-sm font-bold text-white">+ Create Competition</Link></div>
        {!items ? <div className="mt-3"><Loading /></div> : items.length ? (
          <ul className="mt-3 grid gap-2.5">
            {items.map((c) => (
              <li key={`${c.source}-${c.slug}`}><Link href={c.href} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 shadow-sm ring-1 ring-black/5">
                <span className="flex h-[4.5rem] w-24 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#5b0d0d] to-[#1c0505]">{c.logo ? <span className="rounded-lg bg-white p-1"><Crest src={c.logo} size={36} /></span> : <span aria-hidden className="text-4xl">🏆</span>}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[1.02rem] font-extrabold">{c.name}</span><span className="block text-[0.85rem] text-[#484848]">{c.source === 'PROVIDER' ? `${flag(c.country)} ${countryLabel({ country: c.country ?? null, slug: c.slug })}` : c.countryCode ? `${flag(c.countryCode)} ${COUNTRIES.find((x) => x.code === c.countryCode)?.name ?? c.countryCode}${c.region ? ` · ${c.region}` : ''}` : `🌍 ${c.region || 'Regional'}`}</span><span className="mt-1 inline-block rounded-full bg-[#f2f2f2] px-2.5 py-0.5 text-[0.75rem] font-semibold text-[#484848]">{c.kindLabel}</span></span>
                <span aria-hidden className="text-xl">›</span>
              </Link></li>
            ))}
          </ul>
        ) : <p className="mt-4 rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">No competitions here yet. Create one for your club, school or community.</p>}
      </div>
    </div>
  );
}

/* ---------------------------- Fixtures & Results --------------------------- */

export function FixturesResults({ leagues }: { leagues: League[]; connected?: boolean }) {
  const [mode, setMode] = useState<'fixtures' | 'results'>('fixtures');
  const [league, setLeague] = useState('');
  const [range, setRange] = useState<'today' | 'week' | 'next' | 'last'>('week');
  const [locals, setLocals] = useState<Comp[]>([]);
  const [data, setData] = useState<{ items: Fixture[]; unavailable: string | null } | null>(null);
  const reminders = useReminders();
  useEffect(() => { void api.get<{ local: Comp[] }>('/public/sports/competitions?type=all').then((r) => setLocals(r.local)).catch(() => undefined); }, []);
  useEffect(() => {
    setData(null);
    void api.get<{ items: Fixture[]; unavailable: string | null }>(`/public/sports/schedule?mode=${mode}&range=${range}${league ? `&league=${encodeURIComponent(league)}` : ''}`).then(setData).catch(() => setData({ items: [], unavailable: 'The fixtures service did not answer.' }));
  }, [mode, range, league]);
  const select = 'h-12 w-full appearance-none rounded-2xl bg-white px-4 pr-9 text-[0.95rem] font-semibold text-[#222] shadow-lg outline-none';
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Fixtures & Results">
        <div className="grid grid-cols-2 rounded-full bg-white p-1 shadow-lg" role="tablist">
          {(['fixtures', 'results'] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`h-11 rounded-full text-[0.95rem] font-bold ${mode === m ? 'text-white' : 'text-[#222]'}`} style={mode === m ? { background: GREEN } : undefined}>{m === 'fixtures' ? 'Fixtures' : 'Results'}</button>)}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="relative"><span className="sr-only">League</span><select value={league} onChange={(e) => setLeague(e.target.value)} className={select}><option value="">All Leagues</option>{leagues.map((l) => <option key={l.slug} value={l.slug}>{l.name}</option>)}{locals.length > 0 && <optgroup label="Local competitions">{locals.map((c) => <option key={c.slug} value={`local:${c.slug}`}>{c.name}</option>)}</optgroup>}</select><span aria-hidden className="pointer-events-none absolute right-3 top-3.5 text-[#222]">⌄</span></label>
          <label className="relative"><span className="sr-only">When</span><select value={range} onChange={(e) => setRange(e.target.value as typeof range)} className={select}><option value="today">Today</option><option value="week">This Week</option>{mode === 'fixtures' ? <option value="next">Next Week</option> : <option value="last">Last Week</option>}</select><span aria-hidden className="pointer-events-none absolute right-3 top-3.5 text-[#222]">⌄</span></label>
        </div>
      </Hero>
      <div className="mx-auto max-w-3xl px-4">
        <SectionHead icon="📅" title={mode === 'fixtures' ? 'Upcoming Fixtures' : 'Recent Results'} />
        {!data ? <Loading /> : data.items.length ? (
          <ul className="grid gap-2.5">{data.items.map((f) => (mode === 'fixtures' ? <FixtureCard key={`${f.source}-${f.id}`} f={f} reminders={reminders} /> : <ResultCard key={`${f.source}-${f.id}`} f={f} />))}</ul>
        ) : <p className="rounded-2xl bg-white p-6 text-center text-sm text-[#717171]">{mode === 'fixtures' ? 'No fixtures in this period.' : 'No results in this period.'}</p>}
        {data?.unavailable && <div className="mt-4"><NotConnected reason={data.unavailable} /></div>}
      </div>
    </div>
  );
}

/* --------------------------------- Standings -------------------------------- */

export function Standings({ leagues, connected }: { leagues: League[]; connected: boolean }) {
  return (
    <div className="min-h-[100svh] bg-[#f6f7f6] pb-8">
      <Hero title="Standings" />
      <div className="mx-auto max-w-3xl px-4 pt-4">{connected ? <StandingsTab leagues={leagues.filter((l) => l.level !== 'CUP')} /> : <NotConnected reason="League tables come from the live data service, which is not connected yet." />}<p className="mt-4 text-sm text-[#717171]">Tables for local competitions are on each competition’s page.</p></div>
    </div>
  );
}
