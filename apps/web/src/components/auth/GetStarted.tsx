'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { SmartImage } from '@/components/public/SmartImage';
import { Select } from '@/components/ui/Select';
import { COUNTRIES } from '@enhakkore/shared';
import { EnhakkoreMark } from '@/components/brand/Logo';
import { Fredoka } from 'next/font/google';

const rounded = Fredoka({ subsets: ['latin'], weight: ['600', '700'], display: 'swap' });

/** Real photos from Enhakkore's own outreach day in Mkuranga: one big picture and a ring of faces. */
const MAIN_PHOTO = '/impact/mkuranga/together.webp';
const FACES = ['/impact/mkuranga/waving.webp', '/impact/mkuranga/welcome.webp', '/impact/mkuranga/group-photo.webp', '/impact/mkuranga/gathering.webp', '/impact/mkuranga/eating.webp', '/impact/mkuranga/afternoon.webp'];

/** Calm dark ground with faint warm and cool light, shared by both Get Started steps. */
export const WELCOME_BG = 'bg-[radial-gradient(80%_50%_at_0%_70%,rgba(176,98,98,.22),transparent_70%),radial-gradient(80%_50%_at_100%_20%,rgba(118,150,178,.28),transparent_70%),linear-gradient(180deg,#4a5063,#33384a)]';
/** A soft glass surface: grey with a slight light-to-dark fade. */
/** The wide Continue button: muted slate glass, label centred, arrow at the end. */
export const CONTINUE = 'relative mt-3 inline-flex min-h-[3.25rem] w-full items-center justify-center rounded-full bg-gradient-to-r from-[#4d5872] via-[#3d4459] to-[#3a3448] text-[1.02rem] font-bold text-white ring-1 ring-white/15 shadow-[0_10px_30px_-12px_rgba(0,0,0,.7)] disabled:opacity-60';
export const GLASS = 'bg-gradient-to-b from-white/[0.11] to-white/[0.04] ring-1 ring-white/[0.08] backdrop-blur';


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
  const next = params.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome');
  }, [status, router]);


  return (
    <div className={`${WELCOME_BG} flex h-[100svh] flex-col overflow-hidden text-white`}>
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2"><EnhakkoreMark size={30} light /><span className="text-[1.05rem] font-bold tracking-tight">Enhakkore</span></span>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(safeNext); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/65 hover:text-white">Skip</button>
        </div>

        {/* One big, bright photo card: real people from an Enhakkore day, a ring of faces and a few welcoming lines. */}
        <div className="flex min-h-0 flex-1 flex-col py-2">
          <div className="welcome-float relative min-h-0 flex-1 overflow-hidden rounded-[2rem] shadow-[0_30px_60px_-30px_rgba(0,0,0,.7)] ring-1 ring-white/15">
            <SmartImage src={MAIN_PHOTO} alt="Friends together at an Enhakkore day out" fill priority sizes="(max-width:640px) 100vw, 448px" className="object-cover object-[50%_35%]" />
            {/* Frosted fade: the lower part of the photo turns into soft grey glass. */}
            <div className="absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-t from-[#6f7180] via-[#6f7180]/80 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-[48%] backdrop-blur-[6px] [mask-image:linear-gradient(to_top,black_55%,transparent)]" />
            <span className="absolute left-4 top-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-white/25 px-4 text-[0.9rem] font-bold text-white ring-1 ring-white/30 backdrop-blur-md">👋 Karibu</span>
            <span aria-hidden className="absolute right-4 top-4 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/25 text-white ring-1 ring-white/30 backdrop-blur-md">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3.3 5 6.8 5c2 0 3.4 1.1 4.2 2.4C11.8 6.1 13.2 5 15.2 5c3.5 0 5.6 3.6 4.3 6.8C19.5 16.4 12 21 12 21Z" /></svg>
            </span>
            <div className="absolute inset-x-0 bottom-0 flex flex-col items-center px-5 pb-5 text-center">
              {/* A ring of faces around one big one. */}
              <div aria-hidden className="relative h-[clamp(5.5rem,14svh,7.5rem)] w-[clamp(9rem,23svh,12rem)]">
                {FACES.slice(1).map((src, i) => {
                  const spots = ['left-[0%] top-[18%]', 'left-[26%] -top-[8%]', 'right-[26%] -top-[8%]', 'right-[0%] top-[18%]', 'left-[6%] bottom-[-4%]'];
                  return <span key={src} className={`absolute h-[34%] w-auto aspect-square overflow-hidden rounded-full ring-2 ring-white/80 shadow ${spots[i]}`}><SmartImage src={src} alt="" fill sizes="48px" className="object-cover" /></span>;
                })}
                <span className="absolute bottom-0 left-1/2 aspect-square h-[62%] -translate-x-1/2 overflow-hidden rounded-full ring-[3px] ring-white shadow-lg"><SmartImage src={FACES[0]!} alt="" fill sizes="80px" className="object-cover" /></span>
              </div>
              <p className="mt-2 text-[0.9rem] font-semibold text-white/90">Your people are here</p>
              <h2 className={`${rounded.className} mt-1 text-[clamp(1.75rem,min(8.5vw,4.6svh),2.4rem)] font-bold leading-[1.05] text-white drop-shadow-sm`}>Come meet,<br />play &amp; belong</h2>
              <ul className="mt-2.5 space-y-1 text-[0.92rem] text-white/90">
                <li className="flex items-center justify-center gap-2"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 19v-1a3.5 3.5 0 0 0-2.5-3.3M15.5 4.2a3 3 0 0 1 0 5.6" /></svg>Make friends who love what you love</li>
                <li className="flex items-center justify-center gap-2"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 21s-7-6.2-7-11a7 7 0 1 1 14 0c0 4.8-7 11-7 11Z" /><circle cx="12" cy="10" r="2.5" /></svg>Games, meetups and days out near you</li>
              </ul>
            </div>
          </div>
        </div>

        <div className="pt-1 text-center">
          <h1 className="sr-only">Get Started</h1>
          <section aria-labelledby="where-title" className={`mt-3 rounded-[1.25rem] p-3 text-left ${GLASS}`}>
            <h2 id="where-title" className="text-[0.9rem] font-bold">Where are you? <span className="font-normal text-white/55">Optional. If you choose, we show what’s around you first.</span></h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={useCurrentLocation} disabled={locating === 'busy'} className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full bg-white/[0.12] px-3 text-[0.8125rem] font-semibold text-white ring-1 ring-white/15 hover:bg-white/[0.18] disabled:opacity-70">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="8" /></svg>
                <span className="truncate">{locating === 'busy' ? 'Finding you…' : 'Use my location'}</span>
              </button>
              <Select aria-label="Country" value={place.country} onChange={(e) => { setPlace({ country: e.target.value, city: '' }); setLocating('idle'); }} className="h-11 w-full rounded-full bg-white/[0.06] px-4 text-[0.8125rem] font-semibold text-white ring-1 ring-white/15">
                <option value="">Choose country (optional)</option>
                {COUNTRIES.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
              </Select>
            </div>
            <p role="status" className="mt-1.5 min-h-[1rem] text-center text-[0.72rem] leading-tight text-white/70">
              {locating === 'found' && `📍 Found you: ${[place.city, place.country].filter(Boolean).join(', ')}`}
              {locating === 'denied' && 'Location is off. Choose your country, or skip this.'}
              {locating === 'failed' && 'Your location could not be found. Choose your country, or skip this.'}
              {locating === 'idle' && !place.country && 'You can skip this and choose later in your profile.'}
            </p>
          </section>
          <div className="mt-3 flex items-center justify-center gap-1.5" aria-label="Step 1 of 2"><span className="h-1.5 w-1.5 rounded-full bg-white" /><span className="h-1.5 w-1.5 rounded-full bg-white/30" /></div>
          <button type="button" onClick={getStarted} disabled={saving} className={CONTINUE}>
            <span>{saving ? 'Saving…' : place.country ? 'Continue' : 'Skip and continue'}</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="absolute right-5"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
