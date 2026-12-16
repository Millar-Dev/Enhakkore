'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { SmartImage } from '@/components/public/SmartImage';
import { Select } from '@/components/ui/Select';
import { COUNTRIES } from '@enhakkore/shared';
import { preload } from 'react-dom';
import fredoka from './fredoka.module.css';

/** Fredoka for the heading, served from this site (see fredoka.module.css). */
const FREDOKA_LATIN = '/fonts/fredoka/fredoka-v17-latin.woff2';

/** Real photos from Enhakkore's own outreach day in Mkuranga: one big picture and a ring of faces. */
const MAIN_PHOTO = '/impact/mkuranga/together.webp';
const FACES = ['/impact/mkuranga/waving.webp', '/impact/mkuranga/welcome.webp', '/impact/mkuranga/group-photo.webp', '/impact/mkuranga/gathering.webp', '/impact/mkuranga/eating.webp', '/impact/mkuranga/afternoon.webp'];

/** Calm dark ground with faint warm and cool light, shared by both Get Started steps. */
export const WELCOME_BG = 'bg-[radial-gradient(80%_50%_at_0%_70%,rgba(176,98,98,.22),transparent_70%),radial-gradient(80%_50%_at_100%_20%,rgba(118,150,178,.28),transparent_70%),linear-gradient(180deg,#5d6474,#232838)]';
/** A soft glass surface: grey with a slight light-to-dark fade. */
/** The wide Continue button: muted slate glass, label centred, arrow at the end. */
export const CONTINUE = 'relative mt-3 inline-flex min-h-[3.25rem] w-full items-center justify-center rounded-full bg-gradient-to-r from-[#5d6474] via-[#232838] to-[#6b4f24] text-[1.02rem] font-bold text-white ring-1 ring-white/15 shadow-[0_10px_30px_-12px_rgba(0,0,0,.7)] disabled:opacity-60';
export const GLASS = 'bg-gradient-to-b from-white/[0.11] to-white/[0.04] ring-1 ring-white/[0.08] backdrop-blur';


/**
 * Get Started, first screen after sign-up: a collage of what happens on
 * Enhakkore, then Next (choose interests) or Skip. The centre card is a real
 * upcoming event when one is published — never an invented one.
 */
export function GetStarted() {
  preload(FREDOKA_LATIN, { as: 'font', type: 'font/woff2', crossOrigin: '' });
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


  // Six faces around one: placed on a circle, each a little bigger or smaller.
  const ring = [MAIN_PHOTO, ...FACES.slice(1)].map((src, i, all) => {
    const angle = (i / all.length) * 2 * Math.PI - Math.PI / 2;
    return { src, x: 50 + 41 * Math.cos(angle), y: 50 + 41 * Math.sin(angle), size: i % 2 ? 20 : 25 };
  });

  return (
    <div className="relative flex h-[100svh] flex-col overflow-hidden bg-[#232838] text-white">
      {/* The background: a real photo from an Enhakkore day, softened into the page colours. */}
      <SmartImage src={MAIN_PHOTO} alt="" fill priority sizes="100vw" className="object-cover object-[50%_30%] opacity-60 blur-[2px] scale-105" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-[#232838]/70 via-[#5d6474]/55 to-[#232838]" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(80%_50%_at_0%_70%,rgba(176,98,98,.25),transparent_70%),radial-gradient(80%_50%_at_100%_20%,rgba(118,150,178,.3),transparent_70%)]" />

      <div className="relative mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="flex justify-end">
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(safeNext); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/70 hover:text-white">Skip</button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center justify-center">
          {/* A ring of photo circles around one big one. */}
          <div aria-hidden className="welcome-float relative aspect-square w-[min(78vw,40svh,20rem)]">
            <span className="absolute inset-[9%] rounded-full border border-white/15" />
            <span className="absolute inset-[27%] rounded-full border border-white/10" />
            {ring.map((f) => (
              <span key={f.src} className="absolute overflow-hidden rounded-full ring-2 ring-white/80 shadow-[0_8px_20px_-8px_rgba(0,0,0,.7)]" style={{ width: `${f.size}%`, height: `${f.size}%`, left: `${f.x - f.size / 2}%`, top: `${f.y - f.size / 2}%` }}>
                <SmartImage src={f.src} alt="" fill sizes="80px" className="object-cover" />
              </span>
            ))}
            <span className="absolute left-1/2 top-1/2 aspect-square w-[40%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full ring-[3px] ring-white shadow-[0_14px_34px_-10px_rgba(0,0,0,.8)]">
              <SmartImage src={FACES[0]!} alt="" fill sizes="140px" className="object-cover" />
            </span>
          </div>
          <h1 className={`${fredoka.rounded} mt-7 text-center text-[clamp(2rem,9vw,2.6rem)] font-bold leading-[1.08] drop-shadow-sm`}>Come meet,<br />play &amp; belong</h1>
        </div>

        <div className="text-center">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={useCurrentLocation} disabled={locating === 'busy'} className={`inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold text-white disabled:opacity-70 ${GLASS}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="8" /></svg>
              <span className="truncate">{locating === 'busy' ? 'Finding you…' : locating === 'found' ? [place.city, place.country].filter(Boolean).join(', ') : 'My location'}</span>
            </button>
            <Select aria-label="Country (optional)" value={place.country} onChange={(e) => { setPlace({ country: e.target.value, city: '' }); setLocating('idle'); }} className={`h-11 w-full rounded-full px-4 text-[0.8125rem] font-semibold text-white ${GLASS}`}>
              <option value="">Country</option>
              {COUNTRIES.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
            </Select>
          </div>
          {(locating === 'denied' || locating === 'failed') && <p role="status" className="mt-1.5 text-[0.72rem] text-white/70">{locating === 'denied' ? 'Location is off. Choose a country, or skip.' : 'Could not find you. Choose a country, or skip.'}</p>}
          <div className="mt-3 flex items-center justify-center gap-1.5" aria-label="Step 1 of 2"><span className="h-1.5 w-1.5 rounded-full bg-white" /><span className="h-1.5 w-1.5 rounded-full bg-white/30" /></div>
          <button type="button" onClick={getStarted} disabled={saving} className={CONTINUE}>
            <span>{saving ? 'Saving…' : 'Continue'}</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="absolute right-5"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
