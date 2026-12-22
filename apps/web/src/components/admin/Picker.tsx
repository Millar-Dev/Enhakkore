'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { touchScreen, usePinnedWhileTyping } from '@/lib/keyboard';

export interface PickerOption { value: string; label: string; hint?: string; icon?: ReactNode; group?: string }

/**
 * A light drop-down list that opens right under the field (never a dark
 * full-screen picker). Long lists get a search box; arrow keys and Enter work.
 */
export function Picker({ value, options, onChange, placeholder = 'Choose', emptyLabel, disabled = false, ariaLabel, searchAt = 8 }: {
  value: string | null | undefined;
  options: PickerOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** Shown as the first row, to clear the choice. Leave out when a choice is required. */
  emptyLabel?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Show the search box when there are at least this many options. */
  searchAt?: number;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const pinned = usePinnedWhileTyping(panel, open);
  const id = useId();
  const chosen = options.find((o) => o.value === String(value ?? ''));
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    const hits = n ? options.filter((o) => `${o.label} ${o.hint ?? ''} ${o.group ?? ''}`.toLowerCase().includes(n)) : options;
    return emptyLabel !== undefined && !n ? [{ value: '', label: emptyLabel }, ...hits] : hits;
  }, [q, options, emptyLabel]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('touchstart', close); };
  }, [open]);
  useEffect(() => { setActive(Math.max(0, rows.findIndex((r) => r.value === String(value ?? '')))); }, [open, rows, value]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(true); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && rows[active]) { e.preventDefault(); pick(rows[active]!.value); }
  };
  const searchable = options.length >= searchAt;
  let lastGroup: string | undefined;

  return (
    <div ref={box} className="relative" onKeyDown={keys}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { setOpen((o) => !o); setQ(''); }}
        className="field flex w-full items-center justify-between gap-2 text-left disabled:opacity-60"
      >
        <span className={`flex min-w-0 items-center gap-2 truncate ${chosen ? 'text-ink' : 'text-ink-muted'}`}>
          {chosen?.icon && <span aria-hidden>{chosen.icon}</span>}
          <span className="truncate">{chosen ? chosen.label : placeholder}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden className={`shrink-0 text-ink-muted transition ${open ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div ref={panel} data-keyboard-managed style={pinned ?? undefined} className="absolute left-0 right-0 top-full z-40 mt-1.5 flex max-h-80 min-w-[14rem] flex-col rounded-2xl bg-white p-1.5 text-ink shadow-[0_12px_32px_rgba(17,21,33,0.18)] ring-1 ring-black/5">
          {searchable && (
            <label className="mb-1 flex h-10 shrink-0 items-center gap-2 rounded-xl bg-[#f7f4ee] px-3">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--t-muted, #5d6474)" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input autoFocus={!touchScreen()} type="search" enterKeyHint="search" value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} placeholder="Search…" aria-label="Search the list" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none" />
            </label>
          )}
          <ul id={id} ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {rows.length === 0 && <li className="px-3 py-3 text-sm text-ink-muted">Nothing found</li>}
            {rows.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group ?? lastGroup;
              const on = o.value === String(value ?? '');
              return (
                <li key={`${o.value}-${i}`}>
                  {head && <p className="px-3 pb-1 pt-2 text-[0.6875rem] font-bold uppercase tracking-wider text-ink-muted">{head}</p>}
                  <button
                    type="button"
                    role="option"
                    data-i={i}
                    aria-selected={on}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(o.value)}
                    className={`flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm ${i === active ? 'bg-[#f7f4ee]' : ''} ${on ? 'font-bold text-acacia-700' : ''} ${o.value === '' ? 'text-ink-muted' : ''}`}
                  >
                    {o.icon && <span className="w-5 shrink-0 text-center" aria-hidden>{o.icon}</span>}
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.hint && <span className="shrink-0 text-xs text-ink-muted">{o.hint}</span>}
                    {on && <span aria-hidden>✓</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
