'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { SmartImage } from '@/components/public/SmartImage';
import { Select } from '@/components/ui/Select';
import { COUNTRIES } from '@enhakkore/shared';

export const WELCOME_BG = 'bg-[radial-gradient(90%_60%_at_80%_0%,rgba(255,43,214,.22),transparent_60%),radial-gradient(80%_60%_at_0%_100%,rgba(47,123,255,.25),transparent_60%),linear-gradient(180deg,#0b1026,#170b33)]';
interface Tile { label: string; note: string; emoji: string; tone: string; cover?: string | null; tall?: boolean }
interface NextEvent { title: string; image: string | null; startsAt: string | null; count: number; countLabel: string; href: string }

/**
 * Get Started, first screen after sign-up: a collage of what happens on
 * Enhakkore, then Next (choose interests) or Skip. The centre card is a real
 * upcoming event when one is published — never an invented one.
 */
export function GetStarted() {
  const router = useRouter();
  const params = useSearchParams();
  const { status, user, refresh } = useSession();
  // Where the member is: chosen here (or found from the phone's location), used for "Around you".
  const [place, setPlace] = useState({ country: '', city: '' });
  const [locating, setLocating] = useState<'idle' | 'busy' | 'denied' | 'failed' | 'found'>('idle');
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (user && (user.country || user.city)) setPlace((p) => (p.country ? p : { country: user.country ?? '', city: user.city ?? '' })); }, [user]);
  const useCurrentLocation = () => {
    if (!('geolocation' in navigator)) return setLocating('failed');
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          // Only the nearest town is kept, never the exact position.
          const found = await api.get<{ country: string; city: { name: string } }>(`/public/geo/nearest?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}`);
          setPlace({ country: COUNTRIES.find((c) => c.code === found.country)?.name ?? found.country, city: found.city.name });
          setLocating('found');
        } catch { setLocating('failed'); }
      },
      (err) => setLocating(err.code === err.PERMISSION_DENIED ? 'denied' : 'failed'),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 600000 },
    );
  };
  const getStarted = async () => {
    setSaving(true);
    try {
      if (place.country && (place.country !== user?.country || place.city !== user?.city)) {
        await api.patch('/me', { country: place.country, city: place.city });
        await refresh().catch(() => undefined);
      }
    } catch { /* the location can be set later in the profile */ }
    router.push(`/welcome/interests${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  };
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [event, setEvent] = useState<NextEvent | null>(null);
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome');
  }, [status, router]);
  useEffect(() => {
    api.get<{ covers: Record<string, string> }>('/public/xp/interest-covers').then((r) => setCovers(r.covers)).catch(() => undefined);
    api.get<{ upcoming: NextEvent[] }>('/public/xp/sections/EVENTS').then((r) => setEvent(r.upcoming.find((e) => e.image) ?? r.upcoming[0] ?? null)).catch(() => undefined);
  }, []);

  const left: Tile[] = [
    { label: 'Birthdays & parties', note: 'Plan it, invite friends', emoji: '🎂', tone: '#b45309', cover: covers.Parties, tall: true },
    { label: 'Communities', note: 'Find your people', emoji: '👥', tone: '#1d4ed8', cover: covers.Football },
  ];
  const right: Tile[] = [
    { label: 'Gaming', note: 'One community per game', emoji: '🎮', tone: '#312e81', cover: '/media/gaming/gaming-hero.jpg' },
    { label: 'Watch together', note: 'Movies, series, anime', emoji: '🍿', tone: '#7c2d12', cover: covers.Movies ?? covers.Anime, tall: true },
  ];
  const bottom: Tile[] = [
    { label: 'Study groups', note: 'Your course, your college', emoji: '📚', tone: '#1e40af', cover: covers['Study groups'] },
    { label: 'Travel', note: 'Trips & weekends away', emoji: '✈️', tone: '#0e7490', cover: '/packages/arusha/napuru-waterfalls.webp' },
  ];
  const card = (t: Tile, i: number) => (
    <div key={t.label} className={`welcome-float relative overflow-hidden rounded-[1.4rem] ring-1 ring-white/10 ${t.tall ? 'h-[calc(32svh-6rem)]' : 'h-[calc(20svh-4rem)]'}`} style={{ background: `linear-gradient(160deg, ${t.tone}, #0b1026)`, animationDelay: `${i * 0.4}s` }}>
      {t.cover && <SmartImage src={t.cover} alt="" fill sizes="(max-width:640px) 33vw, 200px" className="object-cover opacity-80" />}
      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
      <span aria-hidden className="absolute left-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-base backdrop-blur">{t.emoji}</span>
      <span className="absolute inset-x-2.5 bottom-2.5 text-white"><span className="block text-[0.8rem] font-extrabold leading-tight">{t.label}</span><span className="block text-[0.65rem] text-white/75">{t.note}</span></span>
    </div>
  );

  return (
    <div className={`${WELCOME_BG} flex h-[100svh] flex-col overflow-hidden text-white`}>
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-[0.22em] text-white/60">Enhakkore</span>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(safeNext); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/75 hover:text-white">Skip</button>
        </div>

        {/* The collage: what happens here. */}
        <div className="flex min-h-0 flex-1 flex-col justify-center">
        <div className="mt-2 grid grid-cols-3 items-center gap-2">
          <div className="grid gap-2">{left.map(card)}</div>
          <div className="welcome-float relative overflow-hidden rounded-[1.6rem] bg-white text-[#14142b] shadow-[0_24px_60px_-20px_rgba(255,43,214,.55)] ring-2 ring-white/70" style={{ animationDelay: '.2s' }}>
            {event ? (
              <Link href={event.href} className="block">
                <div className="relative flex h-[calc(30svh-6rem)] items-center justify-center bg-gradient-to-br from-[#ff2d7a] to-[#6d28d9]">{event.image ? <SmartImage src={event.image} alt="" fill sizes="(max-width:640px) 33vw, 220px" className="object-cover" /> : <span aria-hidden className="text-5xl">🎉</span>}</div>
                <div className="p-2.5">
                  <p className="text-[0.6rem] font-bold uppercase tracking-wider text-[#e11d74]">Coming up</p>
                  <p className="line-clamp-2 text-[0.82rem] font-extrabold leading-tight">{event.title}</p>
                  {event.startsAt && <p className="mt-0.5 text-[0.65rem] text-[#55556d]">{new Date(event.startsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>}
                  {event.count > 0 && <p className="mt-1 text-[0.65rem] font-bold text-[#0b6b3a]">{event.count.toLocaleString()} {event.countLabel}</p>}
                </div>
              </Link>
            ) : (
              <div>
                <div className="flex h-[calc(30svh-6rem)] items-center justify-center bg-gradient-to-br from-[#ff2d7a] to-[#6d28d9] text-5xl" aria-hidden>🎉</div>
                <div className="p-2.5">
                  <p className="text-[0.6rem] font-bold uppercase tracking-wider text-[#e11d74]">Your plans</p>
                  <p className="text-[0.82rem] font-extrabold leading-tight">Events, games and meetups — in one place</p>
                </div>
              </div>
            )}
          </div>
          <div className="grid gap-2">{right.map(card)}</div>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 [@media(max-height:640px)]:hidden">{bottom.map(card)}</div>
        </div>

        <div className="pt-3">
          <h1 className="text-[clamp(1.5rem,min(7vw,4svh),2.1rem)] font-extrabold leading-[1.05] tracking-tight">Connect. Play.<br /><span className="bg-gradient-to-r from-[#5ee7ff] to-[#ff5ccf] bg-clip-text text-transparent">Explore. Create impact.</span></h1>
          <p className="mt-1 line-clamp-2 text-[0.8125rem] leading-snug text-white/75 [@media(max-height:700px)]:hidden">{user?.name ? `Welcome, ${user.name.split(' ')[0]}. ` : ''}Join communities, play with gamers, watch together and plan things with friends.</p>
          <section aria-labelledby="where-title" className="mt-3 rounded-[1.25rem] bg-white/[0.07] p-3 ring-1 ring-white/10 backdrop-blur">
            <h2 id="where-title" className="text-[0.95rem] font-extrabold">Where are you? <span className="font-medium text-white/60">We show what’s around you first.</span></h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={useCurrentLocation} disabled={locating === 'busy'} className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#2f7bff] to-[#ff2bd6] px-3 text-[0.8125rem] font-bold text-white disabled:opacity-70">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="8" /></svg>
                <span className="truncate">{locating === 'busy' ? 'Finding you…' : 'Use my location'}</span>
              </button>
              <Select aria-label="Country" value={place.country} onChange={(e) => { setPlace({ country: e.target.value, city: '' }); setLocating('idle'); }} className="h-11 w-full rounded-full bg-white/10 px-4 text-[0.8125rem] font-semibold text-white ring-1 ring-white/20">
                <option value="">Choose country</option>
                {COUNTRIES.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
              </Select>
            </div>
            <p role="status" className="mt-1.5 min-h-[1rem] text-center text-[0.72rem] leading-tight text-white/75">
              {locating === 'found' && `📍 Found you: ${[place.city, place.country].filter(Boolean).join(', ')}`}
              {locating === 'denied' && 'Location is off. Turn it on in your settings, or choose your country.'}
              {locating === 'failed' && 'Your location could not be found. Choose your country.'}
            </p>
          </section>
          <div className="mt-3 flex items-center gap-1.5" aria-label="Step 1 of 2"><span className="h-1.5 w-6 rounded-full bg-white" /><span className="h-1.5 w-1.5 rounded-full bg-white/35" /></div>
          <div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
            <button type="button" onClick={() => { markWelcomeSkipped(); router.push(safeNext); }} className="min-h-12 rounded-full border border-white/25 px-6 text-sm font-semibold text-white/90">Skip</button>
            <button type="button" onClick={getStarted} disabled={saving} className="inline-flex min-h-12 items-center justify-center rounded-full bg-white text-sm font-extrabold text-[#14142b] disabled:opacity-70">{saving ? 'Saving…' : 'Get started →'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
