'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { highlightPieces, type HighlightRange } from '@enhakkore/shared';
import { api } from '@/lib/api';
import { fail } from '@/components/admin/kit';

/* ------------------------------------------------------------------ */
/* Types — the shapes the API returns for the Control Centre           */
/* ------------------------------------------------------------------ */

export interface Stamp { by: { id: string | null; name: string | null } | null; at: string; reason: string | null }
export interface Settings {
  enabled: boolean;
  status: 'ON' | 'OFF';
  categories: { key: string; label: string; enabled: boolean }[];
  lastSwitchChange: Stamp | null;
  lastCategoryChange: Stamp | null;
  version: number;
  pendingHolds: number;
  canManage: boolean;
  notice: string;
}

export interface TermView { id: string; term: string; category: string; categoryLabel: string; language: 'EN' | 'SW' | 'BOTH'; matchType: 'WORD' | 'PHRASE' | 'CONTAINS'; enabled: boolean; createdAt: string; updatedAt: string }
export interface TermsPage {
  items: TermView[];
  page: number;
  pages: number;
  matching: number;
  canManage: boolean;
  counts: { total: number; enabled: number; disabled: number; byCategory: { key: string; label: string; total: number; enabled: number; disabled: number }[] };
}

export interface HeldMatch { field: string; term: string; category: string; categoryLabel: string; start: number; end: number; found: string }
export interface HeldItem {
  id: string;
  surface: string;
  surfaceLabel: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
  statusLabel: string;
  createdAt: string;
  author: { id: string; name: string; username: string | null; avatarUrl: string | null; active: boolean };
  context: { label: string; kind: string; link: string | null };
  content: { fields: { key: string; label: string; text: string }[]; details: Record<string, unknown>; removed?: boolean };
  matches: HeldMatch[];
  categories: { key: string; label: string }[];
  decision: null | { status: string; by: { id: string; name: string } | null; at: string | null; reason: string | null; reasonLabel: string | null; note: string | null };
  publishedId: string | null;
  publishedLink: string | null;
}
export interface Reason { key: string; label: string }
export interface HeldPage {
  items: HeldItem[];
  page: number;
  total: number;
  hasMore: boolean;
  canDecide: boolean;
  reasons: Reason[];
  counts: { byStatus: Record<string, number>; pendingBySurface: { key: string; label: string; count: number }[] };
}

export interface HistoryEntry { id: string; at: string; by: { id: string | null; name: string }; what: string; entityId: string; summary: string; before: unknown; after: unknown }
export interface HistoryPage { items: HistoryEntry[]; nextBefore: string | null }

/* ------------------------------------------------------------------ */
/* Fast loading without storing anything on the device                 */
/* ------------------------------------------------------------------ */

/**
 * The last answer for each address, kept in memory for this visit only.
 * This screen shows staff names, members' names and what they wrote, so
 * nothing is written to browser storage (unlike public lists).
 */
const memory = new Map<string, unknown>();

/** Shows the last copy at once (if this visit has one) and refreshes it in the background. */
export function useLive<T>(path: string | null) {
  const [data, setDataState] = useState<T | null>(() => (path ? ((memory.get(path) as T | undefined) ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const live = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const id = ++live.current;
    setLoading(true);
    try {
      const r = await api.get<T>(path);
      memory.set(path, r);
      if (live.current === id) { setDataState(r); setError(null); }
    } catch (e) {
      if (live.current === id) setError(fail(e));
    } finally {
      if (live.current === id) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    if (!path) return;
    setDataState((memory.get(path) as T | undefined) ?? null);
    void reload();
  }, [path, reload]);
  const setData = useCallback((next: T) => { if (path) memory.set(path, next); setDataState(next); }, [path]);
  return { data, error, loading, reload, setData };
}

/** Forget remembered copies whose address starts with this prefix (after a change). */
export function forget(prefix: string) {
  for (const key of [...memory.keys()]) if (key.startsWith(prefix)) memory.delete(key);
}

/* ------------------------------------------------------------------ */
/* Small visual pieces                                                 */
/* ------------------------------------------------------------------ */

export const chip = (on: boolean) =>
  `inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.82rem] font-semibold transition active:scale-[0.97] ${on ? 'bg-[#111521] text-white shadow-sm' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da] hover:ring-[#8d93a1]'}`;

export function Count({ n, on }: { n: number; on?: boolean }) {
  return <span className={`rounded-full px-1.5 text-[0.7rem] font-bold tabular-nums ${on ? 'bg-white/20 text-white' : 'bg-[#f4efe6] text-[#5d6474]'}`}>{n}</span>;
}

/** The words the filter found, marked in the author's own text. */
export function Marked({ text, ranges, testId }: { text: string; ranges: HighlightRange[]; testId?: string }) {
  return (
    <span className="whitespace-pre-wrap break-words" data-testid={testId}>
      {highlightPieces(text, ranges).map((p, i) =>
        p.hit ? (
          <mark key={i} title={p.labels.join(', ')} data-testid="flagged-word" className="rounded-md bg-[#fde8e4] px-0.5 font-semibold text-[#9f1d10] underline decoration-[#e5484d] decoration-wavy decoration-1 underline-offset-[3px]">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  );
}

/** A clear "you can look but not change" note, with the reason. */
export function Locked({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p className="flex items-start gap-2 rounded-2xl bg-[#f4efe6] px-3.5 py-2.5 text-[0.82rem] text-[#5d6474]" data-testid={testId}>
      <span aria-hidden>🔒</span>
      <span>{children}</span>
    </p>
  );
}

export function when(at: string | null | undefined) {
  if (!at) return '';
  return new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function Initial({ name }: { name: string }) {
  return <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#f3e3c3] to-[#d4b07a] text-[0.85rem] font-extrabold text-[#5b4016]">{(name.trim()[0] ?? '?').toUpperCase()}</span>;
}

/** Shared skeleton rows while the first copy loads. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid gap-3" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="h-24 animate-pulse rounded-[1.25rem] bg-white ring-1 ring-black/5" />)}
    </div>
  );
}

export const WORD_FILTER_ROLE_NOTE = 'Only the Owner, a Super Administrator, or a role that names “Word filter” can change this.';
