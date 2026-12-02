'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ONBOARDING_INTERESTS } from '@enhakkore/shared';
import { SmartImage } from '@/components/public/SmartImage';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { WELCOME_BG } from './GetStarted';

/** Pictures we have ourselves, for tiles no community photo covers yet. */
const OWN: Record<string, string> = {
  Gaming: '/media/gaming/gaming-hero.jpg',
  eFootball: '/media/gaming/cover-efootball.jpg',
  'Free Fire': '/media/gaming/cover-free-fire.jpg',
  'PUBG Mobile': '/media/gaming/cover-pubg-mobile.jpg',
  'Call of Duty': '/media/gaming/cover-call-of-duty-mobile.jpg',
  'EA SPORTS FC': '/media/gaming/cover-ea-sports-fc.jpg',
  Travel: '/packages/arusha/napuru-waterfalls.webp',
  Safari: '/media/hero/safari-tourist-poster-v1.jpg',
  Volunteering: '/impact/mkuranga/cover.webp',
};

/**
 * Step 2 of Get Started: tap the pictures you like (Pinterest style). They
 * are saved as the member's interests and drive Recommended and Upcoming.
 * Skip and Done both lead home; the choice can be changed in the profile.
 */
export function InterestsPicker() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, status, updateUser } = useSession();
  const [chosen, setChosen] = useState<string[]>([]);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = params.get('next');
  const goTo = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome/interests');
    if (user?.interests?.length) setChosen((c) => (c.length ? c : user.interests ?? []));
  }, [status, user, router]);
  useEffect(() => { api.get<{ covers: Record<string, string> }>('/public/xp/interest-covers').then((r) => setCovers(r.covers)).catch(() => undefined); }, []);

  const toggle = (name: string) => setChosen((list) => (list.includes(name) ? list.filter((x) => x !== name) : list.length >= 30 ? list : [...list, name]));

  async function done() {
    setBusy(true);
    setError(null);
    try {
      await api.patch('/me', { interests: chosen });
      if (user) updateUser({ ...user, interests: chosen });
      router.push(goTo);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save. Check your connection and try again.');
      setBusy(false);
    }
  }

  return (
    <div className={`${WELCOME_BG} min-h-[100svh] text-white`}>
      <div className="mx-auto w-full max-w-2xl px-4 pb-32 pt-[calc(1rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5" aria-label="Step 2 of 2"><span className="h-1.5 w-1.5 rounded-full bg-white/35" /><span className="h-1.5 w-6 rounded-full bg-white" /></div>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(goTo); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/75 hover:text-white">Skip</button>
        </div>
        <h1 className="mt-3 text-[clamp(1.6rem,6.5vw,2.1rem)] font-extrabold leading-tight tracking-tight">What do you love{user?.name ? `, ${user.name.split(' ')[0]}` : ''}?</h1>
        <p className="mt-1 text-sm text-white/70">Tap everything you like. We use it for your Recommended and Upcoming — change it any time in your profile.</p>

        {ONBOARDING_INTERESTS.map((g) => (
          <section key={g.title} className="mt-6">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-[0.16em] text-white/60">{g.title}</h2>
            <div className="columns-3 gap-2.5 sm:columns-4">
              {g.items.map((item, i) => {
                const on = chosen.includes(item.name);
                const photo = covers[item.name] ?? OWN[item.name];
                return (
                  <button
                    key={item.name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(item.name)}
                    className={`relative mb-2.5 block w-full break-inside-avoid overflow-hidden rounded-2xl text-left transition active:scale-[0.97] ${i % 3 === 1 ? 'aspect-[3/4]' : 'aspect-square'} ${on ? 'ring-[3px] ring-[#ff5ccf]' : 'ring-1 ring-white/10'}`}
                    style={{ background: `linear-gradient(160deg, ${item.tone}, #0b1026)` }}
                  >
                    {photo && <SmartImage src={photo} alt="" fill sizes="(max-width:640px) 33vw, 160px" className={`object-cover transition ${on ? 'opacity-60' : 'opacity-85'}`} />}
                    <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/10 to-transparent" />
                    {!photo && <span aria-hidden className="absolute inset-0 flex items-center justify-center pb-5 text-4xl">{item.emoji}</span>}
                    <span className="absolute inset-x-2 bottom-2 text-[0.82rem] font-extrabold leading-tight text-white">{photo && <span aria-hidden className="mr-1">{item.emoji}</span>}{item.name}</span>
                    <span aria-hidden className={`absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${on ? 'bg-[#ff5ccf] text-white' : 'bg-black/35 text-transparent ring-1 ring-white/60'}`}>✓</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {error && <p role="alert" className="mt-4 rounded-xl bg-[#3b0d1e] px-4 py-3 text-sm text-[#ffb4c8]">{error}</p>}
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-[#0b1026]/90 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <div className="mx-auto grid max-w-2xl grid-cols-[auto_1fr] gap-2">
          <button type="button" onClick={() => router.push(`/welcome${next ? `?next=${encodeURIComponent(next)}` : ''}`)} className="min-h-12 rounded-full border border-white/25 px-5 text-sm font-semibold">Back</button>
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => void done()} className="min-h-12 rounded-full bg-white text-sm font-extrabold text-[#14142b] disabled:opacity-50">
            {busy ? 'Saving…' : chosen.length ? `Done · ${chosen.length} chosen` : 'Choose at least one'}
          </button>
        </div>
      </div>
    </div>
  );
}
