'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';

/** Small building blocks shared by the modern admin screens (voting, hosting builder, review queue). */

export const fail = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Check your connection and try again.');

/** Shows the saved copy at once and refreshes it in the background. */
export function useCached<T>(path: string | null) {
  const [data, setData] = useState<T | null>(() => (path ? readCache<T>(`adm:${path}`) : null));
  const [error, setError] = useState<string | null>(null);
  const live = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const id = ++live.current;
    try { const r = await api.get<T>(path); writeCache(`adm:${path}`, r); if (live.current === id) { setData(r); setError(null); } } catch (e) { if (live.current === id) setError(fail(e)); }
  }, [path]);
  useEffect(() => { if (path) { setData(readCache<T>(`adm:${path}`)); void reload(); } }, [path, reload]);
  return { data, error, reload, setData };
}

function Toast({ text, tone, testId }: { text: string; tone: 'ok' | 'bad'; testId: string }) {
  return <div role="status" className={`fixed inset-x-4 bottom-24 z-[70] mx-auto max-w-md rounded-2xl px-4 py-3 text-center text-[0.88rem] font-semibold text-white shadow-xl md:bottom-8 ${tone === 'ok' ? 'bg-[#0b1f3a]' : 'bg-[#b42318]'}`} style={{ animation: 'hbIn .2s ease-out' }} data-testid={testId}>{text}</div>;
}

export function useToast(testId: string) {
  const [t, setT] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => { setT({ text, tone }); clearTimeout(timer.current); timer.current = setTimeout(() => setT(null), 3200); }, []);
  return { node: t ? <Toast {...t} testId={testId} /> : null, show };
}

/** Big tappable choice cards (one of several). */
export function Choices({ value, options, onPick, testId }: { value: string; options: { key: string; icon: string; title: string; text: string }[]; onPick: (k: string) => void; testId: string }) {
  return (
    <div className="grid gap-2" role="radiogroup">
      {options.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} onClick={() => onPick(o.key)} data-testid={`${testId}-${o.key}`} className={`flex items-start gap-3 rounded-2xl p-4 text-left ring-1 transition active:scale-[0.99] ${value === o.key ? 'bg-[#0b1f3a] text-white ring-[#0b1f3a]' : 'bg-white ring-[#eaecf0] hover:ring-[#98a2b3]'}`}>
          <span className="text-2xl" aria-hidden>{o.icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[0.95rem] font-bold">{o.title}</span><span className={`mt-0.5 block text-[0.8rem] ${value === o.key ? 'text-white/75' : 'text-[#667085]'}`}>{o.text}</span></span>
          <span className={`mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full ring-2 ${value === o.key ? 'bg-[#ff2d78] ring-[#ff2d78]' : 'ring-[#d0d5dd]'}`} aria-hidden>{value === o.key && <span className="h-2 w-2 rounded-full bg-white" />}</span>
        </button>
      ))}
    </div>
  );
}

/** "3 h ago" style age. */
export function ago(at: string | Date) {
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
