'use client';

import { useState } from 'react';
import { DEFAULT_THEME, themeInfo, type ThemeAdminState, type ThemeId } from '@enhakkore/shared';
import { AdminShell } from '@/components/admin/AdminShell';
import { ago, fail, useCached, useToast } from '@/components/admin/kit';
import { ThemePreview } from '@/components/site/ThemePreview';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { refreshThemes } from '@/lib/theme';

type Row = ThemeAdminState['themes'][number];
const PATH = '/cc/themes';
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/**
 * Theme Management: which colour themes people can choose, on the website and
 * in the app. The list comes from the API, which knows every theme that is
 * built. The API checks permission again and never lets the default go off.
 */
export default function ThemesPage() {
  return (
    <AdminShell title="Theme Management" permission="settings.view">
      <Themes />
    </AdminShell>
  );
}

function Themes() {
  const { user } = useSession();
  const { data, error, reload, setData } = useCached<ThemeAdminState>(PATH);
  const toast = useToast('themes-toast');
  const [busy, setBusy] = useState<ThemeId | null>(null);

  async function flip(row: Row) {
    if (!data || busy) return;
    const enabled = !row.enabled;
    const before = data;
    setBusy(row.id);
    setData({ ...before, themes: before.themes.map((t) => (t.id === row.id ? { ...t, enabled } : t)) });
    try {
      const { moved, ...next } = await api.put<ThemeAdminState & { moved: number }>(`${PATH}/${row.id}`, { enabled, version: before.version });
      setData(next);
      toast.show(enabled ? `${row.name} is on. People can choose it on the website and in the app.` : `${row.name} is off.${moved ? ` ${people(moved)} moved to ${themeInfo(DEFAULT_THEME).name}.` : ''}`);
      // This browser may be using the theme that was just switched off.
      void refreshThemes(user?.id ?? null);
    } catch (e) {
      setData(before);
      toast.show(fail(e), 'bad');
      if (e instanceof ApiError && e.code === 'stale_settings') void reload();
    } finally {
      setBusy(null);
    }
  }

  if (!data) return error ? <p role="alert" className="rounded-2xl bg-white p-6 text-danger ring-1 ring-black/5">{error} <button type="button" onClick={() => void reload()} className="ml-1 font-bold underline">Try again</button></p> : <div className="grid gap-4 md:grid-cols-2" aria-busy>{[0, 1, 2, 3].map((i) => <div key={i} className="h-64 animate-pulse rounded-[1.25rem] bg-white" />)}</div>;

  const on = data.themes.filter((t) => t.enabled).length;
  const { lastChange: last } = data;
  return (
    <div className="grid max-w-5xl gap-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p className="max-w-xl text-[0.95rem] text-[#5d6474]">Choose which themes people can pick. Each switch works for the website and the app together. If you turn a theme off, everyone using it moves to {themeInfo(DEFAULT_THEME).name}. Nothing else on their account changes.</p>
        <p className="text-[0.85rem] font-semibold text-[#5d6474]" data-testid="themes-count">{on} of {data.themes.length} on</p>
      </div>
      {!data.canManage && <p className="rounded-2xl bg-white p-4 text-sm text-[#5d6474] ring-1 ring-black/5" data-testid="themes-locked">You can look, but your role cannot change themes. Ask the owner if you need to.</p>}

      <ul className="grid gap-4 md:grid-cols-2">
        {data.themes.map((t) => {
          const locked = t.isDefault || !data.canManage;
          return (
            <li key={t.id} className="overflow-hidden rounded-[1.25rem] bg-white shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5" data-testid={`theme-card-${t.id}`}>
              <ThemePreview theme={t.id} className={`h-36 transition duration-300 ${t.enabled ? '' : 'opacity-40 grayscale'}`} />
              <div className="flex items-start gap-4 border-t border-[#e9e4da] p-4">
                <div className="min-w-0 flex-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-[1.05rem] font-extrabold text-[#0b0e16]">
                    {t.name}
                    {t.isDefault && <span className="rounded-full bg-[#f4efe6] px-2.5 py-0.5 text-[0.75rem] font-bold text-[#232838]">Default</span>}
                  </h2>
                  <p className="mt-1 text-[0.88rem] text-[#5d6474]">{t.description}</p>
                  <p className="mt-2 text-[0.8rem] font-semibold text-[#5d6474]">{t.isDefault ? 'Always on. Everyone who has not chosen a theme sees this one.' : t.usedBy ? `${people(t.usedBy)} chose this theme` : 'Nobody is using this theme right now'}</p>
                </div>
                <button type="button" role="switch" aria-checked={t.enabled} aria-label={t.name} disabled={locked || busy !== null} onClick={() => void flip(t)} title={t.isDefault ? 'The default theme always stays on' : undefined} data-testid={`theme-switch-${t.id}`} className="group flex shrink-0 flex-col items-center gap-1 rounded-xl p-1 disabled:cursor-not-allowed">
                  <span className={`relative h-8 w-14 rounded-full transition duration-200 ${t.enabled ? 'bg-[#111521]' : 'bg-[#d8d0c2]'} ${locked ? 'opacity-50' : ''}`}>
                    <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all duration-200 ${t.enabled ? 'left-7' : 'left-1'} ${busy === t.id ? 'animate-pulse' : ''}`} />
                  </span>
                  <span className="text-[0.75rem] font-extrabold text-[#0b0e16]">{t.enabled ? 'ON' : 'OFF'}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="text-[0.85rem] text-[#5d6474]" data-testid="themes-last">{last ? `Last change: ${themeInfo(last.theme).name} turned ${last.enabled ? 'on' : 'off'}${last.by ? ` by ${last.by}` : ''}, ${ago(last.at)}.` : 'No changes yet. All themes are on.'}</p>
      {toast.node}
    </div>
  );
}
