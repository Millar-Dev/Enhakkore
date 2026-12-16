'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { SUB_ICON } from '@/components/xp/XpUI';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { EnhakkoreMark } from '@/components/brand/Logo';
import { SmartImage } from '@/components/public/SmartImage';
import { CONTINUE, GLASS, WELCOME_BG } from './GetStarted';

interface Main { key: string; label: string; icon: string; cover?: string | null; items: string[] }

const ICON: Record<string, string> = { SPORTS: '🏃', ENTERTAINMENT: '🎬', ARTS: '🎨', LEARNING: '🎓', EVENTS: '📅', NIGHTLIFE: '🍸' };
const FALLBACK_GAMES = ['eFootball', 'EA SPORTS FC', 'Free Fire', 'PUBG Mobile', 'Call of Duty', 'GTA 6'];
const TRAVEL = ['Safari', 'Beaches', 'Mountain climbing', 'Weekend trips', 'Road trips', 'Volunteering', 'Community projects'];
const EXTRA_ICON: Record<string, string> = { Safari: '🦁', Beaches: '🏖️', 'Mountain climbing': '⛰️', 'Weekend trips': '🧳', 'Road trips': '🚙', Volunteering: '🤝', 'Community projects': '🌱' };
const MAX = 80;
/** The interest whose community photo stands for each main category (from /public/xp/interest-covers). */
const COVER_OF: Record<string, string> = { SPORTS: 'Football', ENTERTAINMENT: 'Movies', ARTS: 'Music', LEARNING: 'Study groups', EVENTS: 'Concerts', NIGHTLIFE: 'Parties' };

/**
 * Step 2 of Get Started: every main category as a small photo tile, three to a
 * row. Tapping one opens its list to tick. The ticked names are saved as the
 * member's interests and drive Recommended and Upcoming.
 */
export function InterestsPicker() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, status, updateUser } = useSession();
  const [chosen, setChosen] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [games, setGames] = useState<string[]>(FALLBACK_GAMES);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = params.get('next');
  const goTo = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome/interests');
    if (user?.interests?.length) setChosen((c) => (c.length ? c : user.interests ?? []));
  }, [status, user, router]);
  useEffect(() => {
    // The games that have a community on the site.
    api.get<{ items: { game: { name: string } | null }[] }>('/public/gaming/communities')
      .then((r) => { const names = Array.from(new Set(r.items.map((c) => c.game?.name).filter((n): n is string => !!n))); if (names.length) setGames(names); })
      .catch(() => undefined);
    api.get<{ covers: Record<string, string> }>('/public/xp/interest-covers').then((r) => setCovers(r.covers)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const mains: Main[] = useMemo(() => [
    ...EXPERIENCE_CATEGORIES.map((c) => ({ key: c.key, label: c.label, icon: ICON[c.key] ?? '✨', cover: covers[COVER_OF[c.key] ?? ''], items: [...c.subcategories] })),
    { key: 'GAMING', label: 'Gaming', icon: '🎮', cover: '/media/gaming/gaming-hero.jpg', items: games },
    { key: 'TRAVEL', label: 'Travel & Impact', icon: '✈️', cover: '/packages/arusha/napuru-waterfalls.webp', items: TRAVEL },
  ], [games, covers]);

  const toggle = (name: string) => setChosen((list) => (list.includes(name) ? list.filter((x) => x !== name) : list.length >= MAX ? list : [...list, name]));
  const toggleAll = (m: Main) => setChosen((list) => {
    const all = m.items.every((i) => list.includes(i));
    if (all) return list.filter((x) => !m.items.includes(x));
    return [...list, ...m.items.filter((i) => !list.includes(i))].slice(0, MAX);
  });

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

  const sheet = mains.find((m) => m.key === open) ?? null;
  const sheetAll = sheet ? sheet.items.every((i) => chosen.includes(i)) : false;

  return (
    <div className={`${WELCOME_BG} min-h-[100svh] text-white`}>
      <div className="mx-auto w-full max-w-xl px-4 pb-32 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <div className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center">
          <button type="button" aria-label="Back" onClick={() => router.push(`/welcome${next ? `?next=${encodeURIComponent(next)}` : ''}`)} className="inline-flex h-11 w-11 items-center justify-center rounded-full text-white/85 hover:bg-white/10">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <span className="flex items-center justify-center gap-2"><EnhakkoreMark size={28} light /><span className="text-[1.05rem] font-bold tracking-tight">Enhakkore</span></span>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(goTo); }} className="min-h-10 rounded-full text-sm font-semibold text-white/65 hover:text-white">Skip</button>
        </div>
        <div className="mt-1 flex items-center justify-end gap-2 text-xs text-white/60" aria-label="Step 2 of 2">Step 2 of 2 <span className="flex gap-1"><span className="h-1 w-4 rounded-full bg-ds-surface-raised/70" /><span className="h-1 w-4 rounded-full bg-ds-surface-raised/70" /></span></div>

        <h1 className="mt-3 text-center text-[clamp(1.5rem,6vw,1.9rem)] font-extrabold leading-tight tracking-tight">Choose your interests</h1>
        <p className="mx-auto mt-1 max-w-xs text-center text-sm text-white/60">Tap a category to pick what you like. You can change it any time.</p>

        <ul className="mt-5 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {mains.map((m) => {
            const count = m.items.filter((i) => chosen.includes(i)).length;
            return (
              <li key={m.key}>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={`${m.label}${count ? `, ${count} chosen` : ''}`}
                  onClick={() => setOpen(m.key)}
                  className={`relative block aspect-[4/5] w-full overflow-hidden rounded-2xl text-left transition active:scale-[.97] ${count ? 'ring-2 ring-white/80' : 'ring-1 ring-white/10'} ${m.cover ? 'bg-[#232838]' : GLASS}`}
                >
                  {m.cover ? (
                    <>
                      <SmartImage src={m.cover} alt="" fill sizes="(max-width:640px) 33vw, 160px" className="object-cover saturate-[.8]" />
                      <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-black/5" />
                    </>
                  ) : (
                    <span aria-hidden className="absolute inset-0 flex items-center justify-center pb-6 text-3xl opacity-90">{m.icon}</span>
                  )}
                  <span className="absolute inset-x-2 bottom-2 text-[0.78rem] font-bold leading-tight">{m.label}</span>
                  {count > 0 && <span className="absolute right-1.5 top-1.5 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-ds-surface-raised px-1.5 text-[0.7rem] font-extrabold text-ds-ink">{count}</span>}
                </button>
              </li>
            );
          })}
        </ul>

        {chosen.length > 0 && (
          <section className="mt-6" aria-label="Your picks">
            <h2 className="text-sm font-bold text-white/80">Your picks</h2>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {chosen.map((c) => (
                <li key={c}><button type="button" onClick={() => toggle(c)} aria-label={`Remove ${c}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-white/[0.1] px-3 text-[0.8rem] font-semibold ring-1 ring-white/15 hover:bg-white/[0.16]">{c}<span aria-hidden className="text-white/50">×</span></button></li>
              ))}
            </ul>
          </section>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-[#b42318] px-4 py-3 text-sm text-[#fdf0ee]">{error}</p>}
      </div>

      <div className="kb-hide fixed inset-x-0 bottom-0 bg-gradient-to-t from-[#07090f] via-[#07090f]/95 to-transparent px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-6">
        <div className="mx-auto max-w-xl">
          <button type="button" disabled={busy || chosen.length === 0} onClick={() => void done()} className={CONTINUE}>
            <span>{busy ? 'Saving…' : chosen.length ? `Continue · ${chosen.length} chosen` : 'Choose at least one'}</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="absolute right-5"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        </div>
      </div>

      {sheet && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
          <button type="button" aria-label="Close" onClick={() => setOpen(null)} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
          <div className="relative max-h-[80svh] w-full max-w-xl overflow-y-auto rounded-t-[1.75rem] bg-ds-ground px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 ring-1 ring-white/10 sm:rounded-[1.75rem]">
            <span aria-hidden className="mx-auto block h-1 w-10 rounded-full bg-white/25 sm:hidden" />
            <div className="mt-3 flex items-center gap-3">
              <span aria-hidden className="text-2xl">{sheet.icon}</span>
              <h2 id="sheet-title" className="flex-1 text-lg font-extrabold">{sheet.label}</h2>
              <button type="button" onClick={() => toggleAll(sheet)} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/80 ring-1 ring-white/20 hover:bg-white/10">{sheetAll ? 'Clear all' : 'Select all'}</button>
            </div>
            <ul className="mt-4 flex flex-wrap gap-2">
              {sheet.items.map((item) => {
                const on = chosen.includes(item);
                return (
                  <li key={item}>
                    <label className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-[0.88rem] font-semibold transition ${on ? 'bg-ds-surface-raised text-ds-ink' : 'bg-white/[0.08] text-white ring-1 ring-white/15 hover:bg-white/[0.14]'}`}>
                      <input type="checkbox" checked={on} onChange={() => toggle(item)} className="sr-only" />
                      <span aria-hidden>{SUB_ICON[item] ?? EXTRA_ICON[item] ?? sheet.icon}</span>
                      {item}
                      {on && <span aria-hidden className="text-xs">✓</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
            <button type="button" onClick={() => setOpen(null)} className="mt-5 min-h-12 w-full rounded-full bg-ds-surface-raised text-sm font-extrabold text-ds-ink">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
