'use client';

import { useState, type ReactNode } from 'react';
import { themeInfo, type ThemeId } from '@enhakkore/shared';
import type { ThemeChoice } from '@enhakkore/design-tokens/redesign';
import { ThemePreview } from '@/components/site/ThemePreview';
import { useSession } from '@/lib/session';
import { chooseColour, chooseMode, useTheme } from '@/lib/theme';

const LINE = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const MODES: { key: ThemeChoice; label: string; icon: ReactNode }[] = [
  { key: 'light', label: 'Light', icon: <svg {...LINE}><circle cx="12" cy="12" r="4.2" /><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4" /></svg> },
  { key: 'dark', label: 'Dark', icon: <svg {...LINE}><path d="M20.2 14.4A8.6 8.6 0 0 1 9.6 3.8a8.6 8.6 0 1 0 10.6 10.6Z" /></svg> },
  { key: 'system', label: 'System', icon: <svg {...LINE}><rect x="6.5" y="2.8" width="11" height="18.4" rx="2.6" /><path d="M10.7 18.2h2.6" /></svg> },
];

/**
 * How Enhakkore looks: a colour theme (saved on the account, so the app shows
 * the same) and light, dark or system (this device). Only the themes an
 * administrator has switched on are here. A tap shows the change at once.
 */
export function Appearance() {
  const { user } = useSession();
  const now = useTheme();
  const [note, setNote] = useState<string | null>(null);
  const oneMode = now && themeInfo(now.theme).modes.length === 1 ? themeInfo(now.theme) : null;

  async function pick(theme: ThemeId) {
    if (theme === now?.theme) return;
    setNote(null);
    setNote(await chooseColour(theme, user?.id ?? null));
  }

  return (
    <section className="rounded-2xl border border-line bg-white p-5" aria-labelledby="appearance" data-testid="appearance">
      <h2 id="appearance" className="text-lg font-bold text-ink">Appearance</h2>
      <p className="mt-1 text-sm text-ink-muted">Your theme is saved on your account and used in the Enhakkore app too.</p>

      <div role="radiogroup" aria-label="Theme" className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="theme-list">
        {now ? now.available.map((id) => {
          const on = id === now.theme;
          return (
            <button key={id} type="button" role="radio" aria-checked={on} onClick={() => void pick(id)} data-testid={`theme-${id}`} className={`rounded-2xl p-1.5 text-left transition duration-200 active:scale-[0.97] ${on ? 'ring-2 ring-ink' : 'ring-1 ring-line-strong hover:ring-ink-muted'}`}>
              <ThemePreview theme={id} className="aspect-[4/3] rounded-xl ring-1 ring-black/10" />
              <span className="flex min-h-11 items-center justify-between gap-2 px-1.5">
                <span className="text-sm font-semibold leading-tight text-ink">{themeInfo(id).name}</span>
                <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#111521] text-white transition duration-200 ${on ? 'scale-100' : 'scale-0'}`}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                </span>
              </span>
            </button>
          );
        }) : [0, 1].map((i) => <span key={i} className="aspect-square animate-pulse rounded-2xl bg-sand" />)}
      </div>

      <div role="radiogroup" aria-label="Light or dark" className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-sand p-1" data-testid="mode-list">
        {MODES.map(({ key, label, icon }) => {
          const on = now?.choice === key;
          return (
            <button key={key} type="button" role="radio" aria-checked={on} disabled={!now || !!oneMode} onClick={() => chooseMode(key)} data-testid={`mode-${key}`} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition disabled:opacity-50 ${on ? 'bg-white text-ink shadow-sm ring-1 ring-black/10' : 'text-ink-muted'}`}>
              {icon}{label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink-muted">{oneMode ? `${oneMode.name} is always ${oneMode.modes[0]}.` : 'System follows this device. Light or dark is kept on this device only.'}</p>
      {note && <p role="status" className="mt-2 text-sm font-semibold text-danger">{note}</p>}
    </section>
  );
}
