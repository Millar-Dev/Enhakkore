'use client';

import { timeZonePickerRows, timeZoneSummary, type PublicUser, type TimeZoneRow } from '@enhakkore/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useDetectedTimeZone } from '@/lib/timeZone';

/** The section's words, in the member's language (the same text as the app's Me → Time zone). */
const COPY = {
  en: {
    title: 'Time zone',
    automatic: 'Automatic',
    automaticDetected: (zone: string) => `Automatic (detected: ${zone})`,
    automaticBody: 'Follows this device. Changes by itself when you travel.',
    chosenBody: 'Times are shown in this zone on every device you use.',
    change: 'Change',
    changeLabel: 'Change time zone',
    search: 'Search city, country or UTC+3',
    noResults: (q: string) => `No time zone matches “${q}”.`,
    saved: (zone: string) => `Time zone saved: ${zone}`,
    savedAutomatic: 'Time zone set to automatic',
    failed: 'Could not save your time zone. Your previous choice is back.',
    close: 'Close',
    note: 'Event times are shown in the place where they happen, with your own time beside them.',
    detecting: 'Detecting…',
  },
  sw: {
    title: 'Saa za eneo',
    automatic: 'Otomatiki',
    automaticDetected: (zone: string) => `Otomatiki (imetambuliwa: ${zone})`,
    automaticBody: 'Inafuata kifaa hiki. Hubadilika yenyewe unaposafiri.',
    chosenBody: 'Muda unaonyeshwa kwa saa za eneo hili kwenye kila kifaa unachotumia.',
    change: 'Badilisha',
    changeLabel: 'Badilisha saa za eneo',
    search: 'Tafuta mji, nchi au UTC+3',
    noResults: (q: string) => `Hakuna saa za eneo zinazolingana na “${q}”.`,
    saved: (zone: string) => `Saa za eneo zimehifadhiwa: ${zone}`,
    savedAutomatic: 'Saa za eneo zimewekwa otomatiki',
    failed: 'Imeshindikana kuhifadhi saa za eneo. Chaguo lako la awali limerudishwa.',
    close: 'Funga',
    note: 'Muda wa matukio unaonyeshwa kwa saa za mahali yanapofanyika, pamoja na saa zako kando yake.',
    detecting: 'Inatambua…',
  },
} as const;

/** Tick every 30 seconds so the clocks stay right; only after mount (no server/client mismatch). */
function useNow(active: boolean): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (!active) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * Settings → Time zone. A card with the zone in effect and its live clock; "Change" opens a
 * searchable sheet (bottom sheet on phones, panel on larger screens): "Automatic (detected: …)"
 * first, then every supported zone with its offset and current time. Keyboard: type to search,
 * ↑/↓ to move, Enter to choose, Esc to close. Saving is optimistic.
 *
 * Nothing zone-dependent is rendered until the page has mounted, so the server HTML and the
 * first browser render are identical (no hydration mismatch).
 */
export function TimeZoneSection() {
  const { user, updateUser } = useSession();
  const copy = COPY[user?.locale === 'sw' ? 'sw' : 'en'];
  const detected = useDetectedTimeZone();
  const now = useNow(detected !== null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [note, setNote] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const saved = user?.timeZone ?? null;
  const ready = detected !== null && now !== null;
  const summary = ready ? timeZoneSummary(saved, detected, now) : null;
  const rows = useMemo<TimeZoneRow[]>(
    () => (ready ? timeZonePickerRows({ query, saved, detected, automaticTitle: copy.automaticDetected(detected), now }) : []),
    [ready, query, saved, detected, copy, now],
  );

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!user) return null;

  function close() {
    setOpen(false);
    setQuery('');
    opener.current?.focus();
  }

  async function choose(row: TimeZoneRow) {
    if (!user) return;
    close();
    if (row.selected) return;
    const before = user;
    // Optimistic: the card shows the new choice at once.
    updateUser({ ...user, timeZone: row.id });
    setNote(null);
    try {
      const updated = await api.patch<PublicUser>('/me', { timeZone: row.id });
      updateUser({ ...before, ...updated });
      setNote({ text: row.id ? copy.saved(row.title) : copy.savedAutomatic, tone: 'ok' });
    } catch (err) {
      updateUser(before);
      setNote({ text: `${copy.failed}${err instanceof ApiError && err.fields.timeZone ? ` ${err.fields.timeZone}` : ''}`, tone: 'error' });
    }
  }

  function onSearchKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(rows.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter' && rows[active]) {
      event.preventDefault();
      void choose(rows[active]);
    }
  }

  return (
    <section id="time-zone" className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-white" data-testid="time-zone-settings">
      <div className="flex items-center gap-4 p-5">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-clay-100 to-clay-50 text-clay-700 ring-1 ring-clay-100" aria-hidden>
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-ink">{copy.title}</h2>
          {summary ? (
            <>
              <p className="truncate text-[0.9375rem] font-semibold text-ink" data-testid="time-zone-value">
                {summary.automatic ? copy.automatic : summary.name}
              </p>
              <p className="truncate text-xs text-ink-muted">
                {summary.zone.replace(/_/g, ' ')} · {summary.offset}
              </p>
            </>
          ) : (
            <p className="mt-1 h-4 w-40 animate-pulse rounded bg-sand" aria-label={copy.detecting} />
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <span className="text-2xl font-bold tabular-nums text-ink">
            {summary?.time ?? ' '}
          </span>
          <button
            ref={opener}
            type="button"
            onClick={() => setOpen(true)}
            disabled={!ready}
            aria-haspopup="dialog"
            aria-label={copy.changeLabel}
            className="inline-flex h-10 items-center rounded-full bg-acacia-600 px-4 text-sm font-bold text-white transition hover:bg-acacia-700 active:scale-95 disabled:opacity-50"
          >
            {copy.change}
          </button>
        </div>
      </div>
      <p className="border-t border-line bg-sand/50 px-5 py-2 text-xs text-ink-muted">{summary && !summary.automatic ? copy.chosenBody : copy.automaticBody}</p>
      {note && (
        <p role="status" className={`px-5 py-2 text-sm ${note.tone === 'ok' ? 'text-acacia-700' : 'text-danger'}`}>
          {note.text}
        </p>
      )}

      {open && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={close}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={copy.title}
            onClick={(event) => event.stopPropagation()}
            className="flex h-[88vh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl motion-safe:animate-[tzsheet_220ms_ease-out] sm:h-[80vh] sm:rounded-3xl"
          >
            <style>{'@keyframes tzsheet{from{transform:translateY(24px);opacity:.4}to{transform:none;opacity:1}}'}</style>
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden />
            <div className="flex items-center gap-3 px-5 pb-2 pt-3">
              <h3 className="flex-1 text-lg font-bold text-ink">{copy.title}</h3>
              <button type="button" onClick={close} aria-label={copy.close} className="flex h-10 w-10 items-center justify-center rounded-full text-ink-muted hover:bg-sand">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            <div className="px-5 pb-3">
              <label className="flex h-12 items-center gap-2 rounded-full border border-line-strong bg-sand/60 px-4 focus-within:border-clay-400 focus-within:ring-2 focus-within:ring-clay-100">
                <svg viewBox="0 0 24 24" className="h-5 w-5 text-ink-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                <input
                  ref={input}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
                  aria-autocomplete="list"
                  aria-label={copy.search}
                  placeholder={copy.search}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={onSearchKey}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted"
                  data-testid="time-zone-search"
                />
              </label>
            </div>
            <ul ref={list} id={listId} role="listbox" aria-label={copy.title} className="flex-1 overflow-y-auto overscroll-contain px-3 pb-4">
              {rows.length === 0 && <li className="px-2 py-6 text-center text-sm text-ink-muted">{copy.noResults(query.trim())}</li>}
              {rows.map((row, index) => (
                <li
                  key={row.key}
                  id={`${listId}-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={row.selected}
                  onClick={() => void choose(row)}
                  onMouseMove={() => setActive(index)}
                  data-testid={`time-zone-row-${row.key}`}
                  className={`mb-1 flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2 transition ${
                    row.selected ? 'border-clay-400 bg-clay-50' : index === active ? 'border-line bg-sand' : 'border-transparent'
                  }`}
                >
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${row.id === null ? 'bg-acacia-50 text-acacia-700' : 'bg-sand text-ink-muted'}`} aria-hidden>
                    {row.id === null ? (
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11l18-8-8 18-2-8-8-2z" /></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></svg>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">{row.title}</span>
                    <span className="block truncate text-xs text-ink-muted">
                      {row.subtitle} · {row.offset}
                    </span>
                  </span>
                  <span className="text-sm tabular-nums text-ink-soft">{row.time}</span>
                  {row.selected && (
                    <svg viewBox="0 0 24 24" className="h-5 w-5 text-clay-700" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg>
                  )}
                </li>
              ))}
              <li className="px-2 pt-3 text-xs text-ink-muted" role="presentation">{copy.note}</li>
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
