'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { EXPERIENCE_CATEGORIES } from '@enhakkore/shared';
import { SUB_ICON } from '@/components/xp/XpUI';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { markWelcomeSkipped } from '@/lib/welcome';
import { WELCOME_BG } from './GetStarted';

interface Main { key: string; label: string; icon: string; gradient: string; items: string[] }

const ICON: Record<string, string> = { SPORTS: '🏃', ENTERTAINMENT: '🎬', ARTS: '🎨', LEARNING: '🎓', EVENTS: '📅', NIGHTLIFE: '🍸' };
const FALLBACK_GAMES = ['eFootball', 'EA SPORTS FC', 'Free Fire', 'PUBG Mobile', 'Call of Duty', 'GTA 6'];
const TRAVEL = ['Safari', 'Beaches', 'Mountain climbing', 'Weekend trips', 'Road trips', 'Volunteering', 'Community projects'];
const EXTRA_ICON: Record<string, string> = { Safari: '🦁', Beaches: '🏖️', 'Mountain climbing': '⛰️', 'Weekend trips': '🧳', 'Road trips': '🚙', Volunteering: '🤝', 'Community projects': '🌱' };
const MAX = 80;

/**
 * Step 2 of Get Started: every main category of the site, each opening a list
 * of what is inside it to tick. The ticked names are saved as the member's
 * interests and drive Recommended and Upcoming. Skip and Done lead home.
 */
export function InterestsPicker() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, status, updateUser } = useSession();
  const [chosen, setChosen] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>('SPORTS');
  const [games, setGames] = useState<string[]>(FALLBACK_GAMES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = params.get('next');
  const goTo = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome/interests');
    if (user?.interests?.length) setChosen((c) => (c.length ? c : user.interests ?? []));
  }, [status, user, router]);
  // The games that have a community on the site.
  useEffect(() => {
    api.get<{ items: { game: { name: string } | null }[] }>('/public/gaming/communities')
      .then((r) => { const names = Array.from(new Set(r.items.map((c) => c.game?.name).filter((n): n is string => !!n))); if (names.length) setGames(names); })
      .catch(() => undefined);
  }, []);

  const mains: Main[] = useMemo(() => [
    ...EXPERIENCE_CATEGORIES.map((c) => ({ key: c.key, label: c.label, icon: ICON[c.key] ?? '✨', gradient: c.gradient, items: [...c.subcategories] })),
    { key: 'GAMING', label: 'Gaming', icon: '🎮', gradient: 'from-[#2f7bff] to-[#6d28d9]', items: games },
    { key: 'TRAVEL', label: 'Travel & Impact', icon: '✈️', gradient: 'from-[#0891b2] to-[#0e7490]', items: TRAVEL },
  ], [games]);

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

  return (
    <div className={`${WELCOME_BG} min-h-[100svh] text-white`}>
      <div className="mx-auto w-full max-w-2xl px-4 pb-32 pt-[calc(1rem+env(safe-area-inset-top))]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5" aria-label="Step 2 of 2"><span className="h-1.5 w-1.5 rounded-full bg-white/35" /><span className="h-1.5 w-6 rounded-full bg-white" /></div>
          <button type="button" onClick={() => { markWelcomeSkipped(); router.push(goTo); }} className="min-h-10 rounded-full px-3 text-sm font-semibold text-white/75 hover:text-white">Skip</button>
        </div>
        <h1 className="mt-3 text-[clamp(1.6rem,6.5vw,2.1rem)] font-extrabold leading-tight tracking-tight">What do you love{user?.name ? `, ${user.name.split(' ')[0]}` : ''}?</h1>
        <p className="mt-1 text-sm text-white/70">Open a category and tick what you like. You can change it any time in your profile.</p>

        <ul className="mt-5 space-y-2.5">
          {mains.map((m) => {
            const count = m.items.filter((i) => chosen.includes(i)).length;
            const isOpen = open === m.key;
            const all = count === m.items.length;
            return (
              <li key={m.key} className="overflow-hidden rounded-[1.25rem] bg-white/[0.06] ring-1 ring-white/10">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`cat-${m.key}`}
                  onClick={() => setOpen(isOpen ? null : m.key)}
                  className={`flex min-h-[4.25rem] w-full items-center gap-3 bg-gradient-to-r ${m.gradient} px-4 text-left`}
                >
                  <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/20 text-2xl">{m.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[1.05rem] font-extrabold leading-tight">{m.label}</span>
                    <span className="block text-[0.75rem] text-white/80">{count ? `${count} chosen` : `${m.items.length} to choose from`}</span>
                  </span>
                  {count > 0 && <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1.5 text-xs font-extrabold text-[#14142b]">{count}</span>}
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
                </button>
                {isOpen && (
                  <div id={`cat-${m.key}`} className="p-2">
                    <button type="button" onClick={() => toggleAll(m)} className="mb-1 flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-sm font-bold text-[#ff8fd8] hover:bg-white/5">
                      {all ? 'Clear all' : 'Select all'}
                      <span className="text-xs font-medium text-white/50">{m.label}</span>
                    </button>
                    <ul className="grid gap-1 sm:grid-cols-2">
                      {m.items.map((item) => {
                        const on = chosen.includes(item);
                        return (
                          <li key={item}>
                            <label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-3 transition ${on ? 'bg-white/12 ring-1 ring-[#ff5ccf]/60' : 'hover:bg-white/5'}`}>
                              <input type="checkbox" checked={on} onChange={() => toggle(item)} className="sr-only" />
                              <span aria-hidden className="text-lg">{SUB_ICON[item] ?? EXTRA_ICON[item] ?? m.icon}</span>
                              <span className="min-w-0 flex-1 text-[0.9rem] font-semibold">{item}</span>
                              <span aria-hidden className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${on ? 'bg-[#ff5ccf] text-white' : 'ring-1 ring-white/40'}`}>{on ? '✓' : ''}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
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
