'use client';

/**
 * Shared building blocks for creation canvases (hosting builder, voting admin):
 * bottom sheets that slide in from the side on wide screens, tappable rows,
 * segmented choices, switches, a scrolling day strip and phone-photo shrinking.
 */
import { useEffect, useMemo, useRef } from 'react';

const SHEET_KEYFRAMES = '@keyframes hbUp{from{transform:translateY(100%)}to{transform:none}}@keyframes hbIn{from{opacity:0}to{opacity:1}}@keyframes hbSide{from{transform:translateX(100%)}to{transform:none}}';

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const INK = 'text-ds-ink';
export const input = 'h-12 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-3.5 text-[0.95rem] text-ds-ink outline-none transition placeholder:text-ds-ink-muted focus:border-ds-ink focus:ring-4 focus:ring-[#0b0e16]/5';
export const textarea = `${input} h-auto min-h-[5.5rem] py-3`;
export const pill = (on: boolean) =>
  `inline-flex min-h-10 items-center rounded-full px-3.5 text-[0.85rem] font-semibold transition active:scale-[0.97] ${on ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-surface-sunken text-ds-ink hover:bg-ds-line'}`;

export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const nice = (date: string) => { if (!date) return ''; const d = new Date(`${date}T12:00:00`); return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
export const addMinutes = (time: string, minutes: number) => { const [h, m] = time.split(':').map(Number); const t = ((h * 60 + m + minutes) % 1440 + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
export const hours = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);


/** Phones take 4000 px photos; send at most 1600 px. Falls back to the original (e.g. HEIC, which the server converts). */
export async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 350_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'cover'}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

export function CoverProgress({ cover, onRetry }: { cover: { progress: number; error: string | null }; onRetry: () => void }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-ds-surface-raised/85 p-4 text-center backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
      {cover.error ? (
        <span>
          <span className="block text-[0.88rem] font-semibold text-ds-danger">{cover.error}</span>
          <span role="button" tabIndex={0} onClick={onRetry} onKeyDown={(e) => e.key === 'Enter' && onRetry()} className="mt-2 inline-flex h-10 items-center rounded-full bg-ds-primary px-4 text-[0.82rem] font-semibold text-ds-primary-ink">Try again</span>
        </span>
      ) : (
        <span className="w-2/3">
          <span className={`block text-[0.85rem] font-semibold ${INK}`}>Uploading… {Math.round(cover.progress * 100)}%</span>
          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-ds-surface-sunken"><span className="block h-full rounded-full bg-ds-primary transition-all" style={{ width: `${Math.max(4, cover.progress * 100)}%` }} /></span>
        </span>
      )}
    </span>
  );
}

export function AutoText({ value, onChange, placeholder, className, maxLength, ariaLabel, refEl, testId }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; maxLength: number; ariaLabel: string; refEl: React.RefObject<HTMLTextAreaElement | null>; testId: string }) {
  useEffect(() => {
    const el = refEl.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, refEl]);
  return <textarea ref={refEl} rows={1} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} aria-label={ariaLabel} className={className} data-testid={testId} />;
}

export function Row({ icon, title, empty, sub, onClick, badge, testId }: { icon: string; title: string; empty?: string; sub?: string; onClick: () => void; badge?: string; testId?: string }) {
  const filled = !!title;
  return (
    <li>
      <button type="button" onClick={onClick} data-testid={testId} className="flex min-h-[4rem] w-full items-center gap-3.5 py-3 text-left">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ds-surface-sunken text-[1.05rem] text-ds-ink" aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[0.95rem] font-semibold ${filled ? INK : 'text-ds-ink-muted'}`}>{filled ? title : empty}</span>
          {sub && <span className="block truncate text-[0.8rem] text-ds-ink-muted">{sub}</span>}
        </span>
        {badge && <span className="shrink-0 rounded-full bg-ds-primary-soft px-2 py-0.5 text-[0.68rem] font-semibold text-ds-primary-strong">{badge}</span>}
        <span className="text-ds-ink-muted" aria-hidden>›</span>
      </button>
    </li>
  );
}

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={title} data-testid="host-sheet">
      <style>{SHEET_KEYFRAMES}</style>
      <div className="absolute inset-0 bg-[#0b0e16]/45" onClick={onClose} style={{ animation: 'hbIn .18s ease-out' }} />
      <div className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-[22px] bg-ds-surface-raised shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-[22px] max-md:[animation:hbUp_.24s_cubic-bezier(.2,.8,.2,1)] md:[animation:hbSide_.24s_cubic-bezier(.2,.8,.2,1)]">
        <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-ds-surface-sunken md:hidden" aria-hidden />
        <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-2 pt-3">
          <h2 className={`text-[1.1rem] font-bold ${INK}`}>{title}</h2>
          <button type="button" onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-ds-ink-muted hover:bg-ds-line" aria-label="Close">✕</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-1">{children}</div>
        <div className="shrink-0 border-t border-ds-line px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {footer ?? <button type="button" onClick={onClose} className="h-12 w-full rounded-full bg-ds-primary text-[0.95rem] font-semibold text-ds-primary-ink" data-testid="host-sheet-done">Done</button>}
        </div>
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className={`text-[0.85rem] font-semibold ${INK}`}>{label}</span>
      {children}
      {hint && <span className="text-[0.78rem] text-ds-ink-muted">{hint}</span>}
      {error && <span className="text-[0.78rem] font-semibold text-ds-danger">{error}</span>}
    </label>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-full bg-ds-surface-sunken p-1" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`h-10 min-w-0 flex-1 truncate rounded-full px-2 text-[0.82rem] font-semibold transition ${value === v ? 'bg-ds-surface-raised text-ds-ink shadow-sm' : 'text-ds-ink-muted'}`}>{label}</button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-12 w-full items-center gap-3 text-left">
      <span className="min-w-0 flex-1"><span className={`block text-[0.92rem] font-semibold ${INK}`}>{label}</span>{hint && <span className="block text-[0.78rem] text-ds-ink-muted">{hint}</span>}</span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-ds-ground' : 'bg-ds-surface-sunken'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-ds-surface-raised shadow transition-all ${on ? 'left-[1.4rem]' : 'left-0.5'}`} /></span>
    </button>
  );
}

export function DayStrip({ value, onPick, from, label }: { value: string; onPick: (d: string) => void; from?: string; label: string }) {
  const days = useMemo(() => {
    const start = from ? new Date(`${from}T12:00:00`) : new Date();
    return Array.from({ length: 45 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [from]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, []);
  return (
    <div ref={ref} className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1" role="group" aria-label={label}>
      {days.map((d, i) => {
        const key = ymd(d);
        const on = key === value;
        return (
          <button key={key} type="button" aria-pressed={on} aria-label={nice(key)} onClick={() => onPick(key)}
            className={`flex h-[4.25rem] w-[3.25rem] shrink-0 flex-col items-center justify-center rounded-2xl transition ${on ? 'bg-ds-ground text-white' : 'bg-ds-surface-sunken text-ds-ink'}`}>
            <span className={`text-[0.68rem] font-semibold ${on ? 'text-ds-primary-ink/70' : 'text-ds-ink-muted'}`}>{i === 0 && !from ? 'Today' : DAY_NAMES[d.getDay()]}</span>
            <span className="text-[1.1rem] font-bold leading-tight">{d.getDate()}</span>
            <span className={`text-[0.62rem] ${on ? 'text-ds-primary-ink/70' : 'text-ds-ink-muted'}`}>{MONTHS[d.getMonth()]}</span>
          </button>
        );
      })}
    </div>
  );
}

