'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { fail } from '@/components/admin/kit';
import { Skeleton, chip, useLive, when, type HistoryEntry, type HistoryPage } from './common';

type Kind = 'all' | 'settings' | 'word' | 'held_post';
const KINDS: { key: Kind; label: string }[] = [
  { key: 'all', label: 'Everything' },
  { key: 'settings', label: 'Switch & categories' },
  { key: 'word', label: 'Words' },
  { key: 'held_post', label: 'Held posts' },
];
const kindOf = (e: HistoryEntry): Kind => (e.what === 'word' ? 'word' : e.what === 'held_post' ? 'held_post' : 'settings');
const ICON: Record<string, string> = { switch: '⏻', categories: '🗂', word: '📖', held_post: '🛡' };

/** Who changed what and when — switch, categories, words and decisions on held posts. Staff names only. */
export function ModerationHistory({ toast }: { toast: (text: string, tone?: 'ok' | 'bad') => void }) {
  const [kind, setKind] = useState<Kind>('all');
  const first = useLive<HistoryPage>('/cc/content-moderation/history?limit=50');
  const [older, setOlder] = useState<HistoryEntry[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);

  const items = [...(first.data?.items ?? []), ...older];
  const next = cursor === undefined ? first.data?.nextBefore ?? null : cursor;
  const shown = kind === 'all' ? items : items.filter((e) => kindOf(e) === kind);

  const more = async () => {
    if (!next) return;
    try {
      const r = await api.get<HistoryPage>(`/cc/content-moderation/history?limit=50&before=${encodeURIComponent(next)}`);
      setOlder((o) => [...o, ...r.items]);
      setCursor(r.nextBefore);
    } catch (e) { toast(fail(e), 'bad'); }
  };

  return (
    <div className="grid gap-4">
      <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3">
        {KINDS.map((k) => <button key={k.key} type="button" onClick={() => setKind(k.key)} className={chip(kind === k.key)} data-testid={`history-${k.key}`}>{k.label}</button>)}
      </div>
      {!first.data ? (
        <Skeleton rows={4} />
      ) : shown.length === 0 ? (
        <p className="rounded-[1.25rem] bg-white p-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-black/5" data-testid="history-empty">Nothing recorded yet.</p>
      ) : (
        <ol className="relative grid gap-2 before:absolute before:bottom-3 before:left-[1.15rem] before:top-3 before:w-px before:bg-[#e9e4da]" data-testid="history-list">
          {shown.map((e) => (
            <li key={e.id} className="relative flex gap-3" data-testid="history-row">
              <span className="z-[1] grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[0.95rem] ring-1 ring-[#e9e4da]" aria-hidden>{ICON[e.what] ?? ICON[kindOf(e)] ?? '•'}</span>
              <div className="min-w-0 flex-1 rounded-2xl bg-white p-3 ring-1 ring-black/5">
                <p className="text-[0.88rem] font-semibold text-[#0b0e16]">{e.summary}</p>
                <p className="mt-0.5 text-[0.75rem] text-[#8d93a1]">{e.by.name} · {when(e.at)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {next && <button type="button" onClick={() => void more()} className="mx-auto inline-flex min-h-11 items-center rounded-full bg-white px-5 text-[0.88rem] font-bold text-[#232838] ring-1 ring-[#e9e4da]">Show older</button>}
    </div>
  );
}
