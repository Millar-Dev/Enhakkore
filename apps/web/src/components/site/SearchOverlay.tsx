'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

interface Suggestion {
  label: string;
  kind: string;
  href: string;
}

const EXAMPLES = ['Free Fire tournaments', 'Basketball', 'Restaurants in Zanzibar', 'Hotels in Dar es Salaam', 'Arusha Escape', 'Beaches'];

/**
 * The search that opens from the header: one field, live suggestions, nothing else until asked.
 * `scope` (Explore) adds a first row that searches only the open tab, in place.
 */
export function SearchOverlay({ onClose, scope }: { onClose: () => void; scope?: { label: string; onSearch: (q: string) => void } }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Suggestion[]>([]);

  useEffect(() => {
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) return setItems([]);
    const timer = setTimeout(() => {
      api.get<{ items: Suggestion[] }>(`/public/suggest?q=${encodeURIComponent(text)}`).then((data) => setItems(data.items)).catch(() => setItems([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [q]);

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div className="mx-auto mt-2 w-[calc(100%-1rem)] max-w-2xl overflow-hidden rounded-2xl bg-ds-surface-raised text-ds-ink shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <form
          className="flex items-center gap-2 border-b border-ds-line px-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (q.trim()) go(`/search?q=${encodeURIComponent(q.trim())}`);
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-ds-ink-muted" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={input}
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Search places, trips, activities, games…"
            className="h-14 min-w-0 flex-1 bg-transparent text-[1rem] text-ds-ink outline-none placeholder:text-ds-ink-muted"
            aria-label="Search Enhakkore"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls="search-suggestions"
          />
          <button type="button" onClick={onClose} className="min-h-11 px-1 text-sm font-semibold text-ds-ink-muted">Close</button>
        </form>
        <ul id="search-suggestions" role="listbox" className="max-h-[60vh] overflow-y-auto">
          {scope && q.trim().length >= 1 && (
            <li role="option" aria-selected="false">
              <button type="button" onClick={() => { scope.onSearch(q.trim()); onClose(); }} className="flex w-full items-center justify-between gap-3 border-b border-ds-line px-4 py-3 text-left hover:bg-ds-surface-sunken" data-testid="search-scope">
                <span className="truncate font-semibold text-ds-ink">Search {scope.label} for “{q.trim()}”</span>
                <span className="shrink-0 text-[0.6875rem] font-bold uppercase tracking-wider text-ds-primary-strong">Explore</span>
              </button>
            </li>
          )}
          {items.map((item) => (
            <li key={`${item.kind}-${item.href}`} role="option" aria-selected="false">
              <button type="button" onClick={() => go(item.href)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-ds-surface-sunken">
                <span className="truncate font-semibold text-ds-ink">{item.label}</span>
                <span className="shrink-0 text-[0.6875rem] font-bold uppercase tracking-wider text-ds-primary-strong">{item.kind}</span>
              </button>
            </li>
          ))}
          {q.trim().length >= 2 && (
            <li>
              <button type="button" onClick={() => go(`/search?q=${encodeURIComponent(q.trim())}`)} className="w-full px-4 py-3 text-left text-sm font-semibold text-ds-primary-strong hover:bg-ds-surface-sunken">
                See all results for “{q.trim()}” →
              </button>
            </li>
          )}
        </ul>
        {q.trim().length < 2 && (
          <div className="px-4 py-3">
            <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-ds-ink-muted">Try</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EXAMPLES.map((example) => (
                <Link key={example} href={`/search?q=${encodeURIComponent(example)}`} onClick={onClose} className="inline-flex h-9 items-center rounded-full border border-ds-line bg-ds-surface px-3 text-[0.8125rem] font-medium text-ds-ink hover:border-ds-line-strong">{example}</Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
