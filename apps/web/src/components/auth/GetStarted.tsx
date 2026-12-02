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
import { EnhakkoreMark } from '@/components/brand/Logo';

/** Calm dark ground with faint warm and cool light, shared by both Get Started steps. */
export const WELCOME_BG = 'bg-[radial-gradient(70%_45%_at_0%_60%,rgba(150,52,52,.16),transparent_70%),radial-gradient(70%_45%_at_100%_35%,rgba(70,104,128,.18),transparent_70%),linear-gradient(180deg,#121317,#0c0d10)]';
/** A soft glass surface: grey with a slight light-to-dark fade. */
/** The wide Continue button: muted slate glass, label centred, arrow at the end. */
export const CONTINUE = 'relative mt-3 inline-flex min-h-[3.25rem] w-full items-center justify-center rounded-full bg-gradient-to-r from-[#4d5872] via-[#3d4459] to-[#3a3448] text-[1.02rem] font-bold text-white ring-1 ring-white/15 shadow-[0_10px_30px_-12px_rgba(0,0,0,.7)] disabled:opacity-60';
export const GLASS = 'bg-gradient-to-b from-white/[0.11] to-white/[0.04] ring-1 ring-white/[0.08] backdrop-blur';
interface Tile { label: string; icon: keyof typeof ICONS; cover?: string | null; tall?: boolean }
interface NextEvent { title: string; image: string | null; startsAt: string | null; count: number; countLabel: string; href: string; where?: string | null }

const ICONS = {
  cake: 'M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M4 16c2 1.3 4 1.3 6 0s4-1.3 6 0 3 1 4 .5M12 12V8M12 5.5c.9-.9.9-2 0-3-.9 1-.9 2.1 0 3Z',
  people: 'M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 19v-1a3.5 3.5 0 0 0-2.5-3.3M15.5 4.2a3 3 0 0 1 0 5.6',
  game: 'M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 0 1 2 14v-1a4 4 0 0 1 4-4ZM7 11v4M5 13h4M16 12h.01M18 14h.01',
  ticket: 'M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6ZM14 5v14',
} as const;
const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICONS[name]} /></svg>
);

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
    { label: 'Birthdays', icon: 'cake', tall: true },
    { label: 'Community', icon: 'people' },
  ];
  const right: Tile[] = [
    { label: 'Gaming', icon: 'game' },
    { label: 'Watch together', icon: 'ticket', cover: covers.Movies ?? covers.Anime ?? covers.Football, tall: true },
  ];
  const tile = (t: Tile, i: number) => (
    <div key={t.label} className={`welcome-float relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-[1.25rem] text-white/90 ${GLASS} ${t.tall ? 'h-[calc(24svh-3.5rem)]' : 'h-[calc(19svh-3rem)]'}`} style={{ animationDelay: `${i * 0.5}s` }}>
      {t.cover ? (
        <>
          <SmartImage src={t.cover} alt="" fill sizes="(max-width:640px) 33vw, 200px" className="object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-black/10" />
          <span className="relative mt-auto mb-3 flex items-center gap-1.5 text-[0.9rem] font-extrabold drop-shadow"><span aria-hidden>✦</span>{t.label}</span>
        </>
      ) : (
        <>
          <Icon name={t.icon} />
          <span className="text-[0.88rem] font-semibold">{t.label}</span>
        </>
      )}
    </div>
  );
  const when = event?.startsAt ? new Date(event.startsAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <div className={`${WELCOME_BG} flex h-[100svh] flex-col overflow-hidden text-white`}>
      <div className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2"><EnhakkoreMark size={30} light /><span className="text-[1.05rem] font-bold tracking-tight">Enhakkore</span></span>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(safeNext); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/65 hover:text-white">Skip</button>
        </div>

        {/* What happens here: quiet glass tiles around one real upcoming event. */}
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          <div className="grid grid-cols-[1fr_1.12fr_1fr] items-center gap-2">
            <div className="grid gap-2">{left.map(tile)}</div>
            <div className="welcome-float relative h-[calc(43svh-6.5rem)] overflow-hidden rounded-[1.4rem] bg-[#2a2c33] shadow-[0_24px_50px_-24px_rgba(0,0,0,.8)] ring-1 ring-white/10" style={{ animationDelay: '.25s' }}>
              {event?.image && <SmartImage src={event.image} alt="" fill sizes="(max-width:640px) 40vw, 240px" className="object-cover" />}
              <div className="absolute inset-0 bg-gradient-to-t from-[#1b1c21] via-[#1b1c21]/45 to-transparent" />
              <span aria-hidden className={`absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/25 backdrop-blur ${GLASS}`}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.5-9.2C1.2 8.6 3.3 5 6.8 5c2 0 3.4 1.1 4.2 2.4C11.8 6.1 13.2 5 15.2 5c3.5 0 5.6 3.6 4.3 6.8C19.5 16.4 12 21 12 21Z" /></svg>
              </span>
              {event ? (
                <Link href={event.href} className="absolute inset-x-0 bottom-0 block p-2.5 text-center">
                  {event.count > 0 && <p className="text-[0.62rem] font-semibold text-white/75">{event.count.toLocaleString()} {event.countLabel}</p>}
                  <p className="mt-0.5 line-clamp-3 text-[0.95rem] font-extrabold leading-tight">{event.title}</p>
                  {when && <p className="mt-1 text-[0.6rem] text-white/70">{when}</p>}
                  {event.where && <p className="line-clamp-1 text-[0.6rem] text-white/70">{event.where}</p>}
                </Link>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center">
                  <span className="text-white/80"><Icon name="ticket" /></span>
                  <p className="text-[0.9rem] font-extrabold leading-tight">Events, games and meetups</p>
                  <p className="text-[0.65rem] text-white/60">All in one place</p>
                </div>
              )}
            </div>
            <div className="grid gap-2">{right.map(tile)}</div>
          </div>
        </div>

        <div className="pt-3 text-center">
          <h1 className="text-[clamp(1.7rem,min(8vw,4.6svh),2.3rem)] font-extrabold leading-tight tracking-tight">Get Started</h1>
          <p className="mx-auto mt-1 max-w-xs text-[0.85rem] leading-snug text-white/65 [@media(max-height:680px)]:hidden">{user?.name ? `Welcome, ${user.name.split(' ')[0]}. ` : ''}Connect with communities and find what’s happening around you.</p>
          <section aria-labelledby="where-title" className={`mt-3 rounded-[1.25rem] p-3 text-left ${GLASS}`}>
            <h2 id="where-title" className="text-[0.9rem] font-bold">Where are you? <span className="font-normal text-white/55">We show what’s around you first.</span></h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={useCurrentLocation} disabled={locating === 'busy'} className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-full bg-white/[0.12] px-3 text-[0.8125rem] font-semibold text-white ring-1 ring-white/15 hover:bg-white/[0.18] disabled:opacity-70">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="shrink-0"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="8" /></svg>
                <span className="truncate">{locating === 'busy' ? 'Finding you…' : 'Use my location'}</span>
              </button>
              <Select aria-label="Country" value={place.country} onChange={(e) => { setPlace({ country: e.target.value, city: '' }); setLocating('idle'); }} className="h-11 w-full rounded-full bg-white/[0.06] px-4 text-[0.8125rem] font-semibold text-white ring-1 ring-white/15">
                <option value="">Choose country</option>
                {COUNTRIES.map((c) => <option key={c.code} value={c.name}>{c.name}</option>)}
              </Select>
            </div>
            <p role="status" className="mt-1.5 min-h-[1rem] text-center text-[0.72rem] leading-tight text-white/70">
              {locating === 'found' && `📍 Found you: ${[place.city, place.country].filter(Boolean).join(', ')}`}
              {locating === 'denied' && 'Location is off. Turn it on in your settings, or choose your country.'}
              {locating === 'failed' && 'Your location could not be found. Choose your country.'}
            </p>
          </section>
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
