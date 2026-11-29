'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { SUGGESTED_INTERESTS } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { homeFor, useSession } from '@/lib/session';
import { AUTH_PRIMARY, AuthTitle } from './AuthUI';

/** What new members pick from, in groups, with a picture each. Profile suggestions are included. */
const GROUPS: { title: string; items: [string, string][] }[] = [
  { title: 'Travel & outdoors', items: [['Travel', '✈️'], ['Safari', '🦁'], ['Beaches', '🏖️'], ['Hiking', '🥾'], ['Camping', '⛺'], ['Road trips', '🚙'], ['Culture', '🏛️'], ['Photography', '📸']] },
  { title: 'Sports & fitness', items: [['Football', '⚽'], ['Basketball', '🏀'], ['Running', '🏃'], ['Cycling', '🚴'], ['Swimming', '🏊'], ['Tennis', '🎾'], ['Fitness', '💪'], ['Volleyball', '🏐']] },
  { title: 'Gaming', items: [['Gaming', '🎮'], ['Esports & tournaments', '🏆'], ['Mobile games', '📱'], ['Console gaming', '🕹️']] },
  { title: 'Fun & going out', items: [['Music', '🎵'], ['Concerts', '🎤'], ['Parties', '🎉'], ['Nightlife', '🌃'], ['Food', '🍲'], ['Dance', '💃'], ['Art', '🎨'], ['Movies', '🎬']] },
  { title: 'Learning & giving back', items: [['Study groups', '📚'], ['Books', '📖'], ['Languages', '🗣️'], ['Business & networking', '💼'], ['Volunteering', '🤝'], ['Community projects', '🌱']] },
];
const KNOWN = new Set(GROUPS.flatMap((g) => g.items.map(([name]) => name)));
const EXTRA = SUGGESTED_INTERESTS.filter((name) => !KNOWN.has(name));
const MIN = 3;

export function InterestsPicker() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, status, updateUser } = useSession();
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/welcome/interests');
    if (user?.interests?.length) setChosen((c) => (c.length ? c : user.interests ?? []));
  }, [status, user, router]);

  const toggle = (name: string) => setChosen((list) => (list.includes(name) ? list.filter((x) => x !== name) : list.length >= 30 ? list : [...list, name]));
  const groups = EXTRA.length ? [...GROUPS, { title: 'More', items: EXTRA.map((n) => [n, '✨'] as [string, string]) }] : GROUPS;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.patch('/me', { interests: chosen });
      if (user) updateUser({ ...user, interests: chosen });
      const next = params.get('next');
      router.push(next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(user?.role ?? 'TRAVELER'));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save. Check your connection and try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <p className="mb-1 text-[0.75rem] font-bold uppercase tracking-[0.14em] text-[#0b57d0]">Step 2 of 2</p>
      <AuthTitle title={`What are you into${user?.name ? `, ${user.name.split(' ')[0]}` : ''}?`} subtitle={`Pick at least ${MIN}. We use them to show you trips, events, communities and people you’ll enjoy. You can change them any time in your profile.`} />
      <div className="grid gap-5">
        {groups.map((g) => (
          <fieldset key={g.title}>
            <legend className="mb-2 text-[0.8125rem] font-bold text-[#3c4043]">{g.title}</legend>
            <div className="flex flex-wrap gap-2">
              {g.items.map(([name, emoji]) => {
                const on = chosen.includes(name);
                return (
                  <button key={name} type="button" aria-pressed={on} onClick={() => toggle(name)} className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-[0.9375rem] font-medium transition ${on ? 'border-[#06152a] bg-[#06152a] text-white' : 'border-[#dadce0] bg-white text-[#202124] hover:border-[#06152a]'}`}>
                    <span aria-hidden>{emoji}</span>{name}{on && <span aria-hidden>✓</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl bg-[#fce8e6] px-4 py-3 text-[0.875rem] text-[#a50e0e]">{error}</p>}
      <div className="sticky bottom-0 -mx-5 mt-6 border-t border-[#e8eaed] bg-white/95 px-5 pb-1 pt-4 backdrop-blur sm:-mx-8 sm:px-8">
        <button type="button" disabled={busy || chosen.length < MIN} onClick={() => void save()} className={AUTH_PRIMARY}>
          {busy ? 'Saving…' : chosen.length < MIN ? `Choose ${MIN - chosen.length} more` : `Continue with ${chosen.length} interests`}
        </button>
      </div>
    </>
  );
}
