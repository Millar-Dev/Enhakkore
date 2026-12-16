'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Enhakkore's own yes/no and "type a reason" sheets, used everywhere instead
 * of the browser's pop-ups (which show the website address in a black box).
 *
 *   if (!(await askConfirm('Leave this group?'))) return;
 *   const reason = await askText('Why are you reporting this?');
 */

type Request =
  | { kind: 'confirm' | 'notice'; message: string; resolve: (v: boolean) => void }
  | { kind: 'text'; message: string; initial?: string; resolve: (v: string | null) => void };

let push: ((r: Request) => void) | null = null;
const queue: Request[] = [];

export function askConfirm(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const r: Request = { kind: 'confirm', message, resolve };
    if (push) push(r); else if (typeof window !== 'undefined') queue.push(r); else resolve(false);
  });
}

/** A short notice with one OK button. */
export function tell(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    const r: Request = { kind: 'notice', message, resolve };
    if (push) push(r); else if (typeof window !== 'undefined') queue.push(r); else resolve(true);
  });
}

export function askText(message: string, initial?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const r: Request = { kind: 'text', message, initial, resolve };
    if (push) push(r); else if (typeof window !== 'undefined') queue.push(r); else resolve(null);
  });
}

const DANGER = /\b(delete|remove|block|leave|cancel|suspend|reject|decline|archive|unsend|ban|kick|disable|revoke|clear)\b/i;

/** Mounted once in the root layout. */
export function AskSheetHost() {
  const [current, setCurrent] = useState<Request | null>(null);
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    push = (r) => setCurrent((c) => { if (c) { queue.push(r); return c; } return r; });
    if (queue.length) setCurrent(queue.shift()!);
    return () => { push = null; };
  }, []);
  useEffect(() => { setText(current?.kind === 'text' ? current.initial ?? '' : ''); if (current?.kind === 'text') setTimeout(() => field.current?.focus(), 50); }, [current]);

  if (!current) return null;
  const close = (value: boolean | string | null) => {
    if (current.kind !== 'text') current.resolve(value === true);
    else current.resolve(typeof value === 'string' ? value : null);
    setCurrent(queue.shift() ?? null);
  };
  const danger = current.kind === 'confirm' && DANGER.test(current.message);
  const [title, ...rest] = current.message.split(/(?<=[?.!:])\s+/);

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Cancel" onClick={() => close(current.kind === 'confirm' ? false : null)} className="absolute inset-0 bg-black/35 backdrop-blur-[2px]" />
      <form
        onSubmit={(e) => { e.preventDefault(); close(current.kind === 'text' ? text.trim() || null : true); }}
        className="relative w-full max-w-md rounded-t-[1.75rem] bg-ds-surface-raised px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 text-ds-ink shadow-2xl sm:rounded-[1.75rem]"
      >
        <span aria-hidden className="mx-auto mb-3 block h-1.5 w-10 rounded-full bg-ds-surface-sunken" />
        <h2 className="text-center text-[1.0625rem] font-extrabold">{title}</h2>
        {rest.length > 0 && <p className="mt-1 text-center text-sm text-ds-ink-muted">{rest.join(' ')}</p>}
        {current.kind === 'text' && (
          <textarea ref={field} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1000} placeholder="Type here…" aria-label={title} className="mt-3 w-full resize-none rounded-2xl border border-ds-line bg-ds-surface-raised p-3 text-[0.9375rem] outline-none focus:border-ds-primary" />
        )}
        {current.kind === 'notice' ? <button type="submit" className="mt-4 h-12 w-full rounded-full bg-ds-primary font-bold text-ds-primary-ink">OK</button> : <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => close(current.kind === 'confirm' ? false : null)} className="h-12 rounded-full bg-ds-surface-sunken font-bold text-ds-ink">Cancel</button>
          <button type="submit" disabled={current.kind === 'text' && !text.trim()} className={`h-12 rounded-full bg-ds-primary font-bold text-ds-primary-ink disabled:opacity-40`}>{current.kind === 'text' ? 'Send' : danger ? (current.message.match(DANGER)?.[0] ?? 'OK').replace(/^./, (c) => c.toUpperCase()) : 'Yes'}</button>
        </div>}
      </form>
    </div>
  );
}
