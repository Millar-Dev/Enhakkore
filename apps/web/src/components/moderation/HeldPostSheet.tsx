'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isHeldPostReply, type HeldPostReply } from '@enhakkore/shared';

/**
 * "Waiting for review" — shown when the server holds a post for a moderator
 * instead of publishing it (HTTP 202 with a HeldPostReply). The wording comes
 * from the server, which takes it from the shared vocabulary, so the website,
 * the app and the notification all say the same thing.
 *
 *   const reply = await api.post<Thing | HeldPostReply>(...);
 *   if (heldForReview(reply)) return;  // the sheet is already showing
 */

let push: ((reply: HeldPostReply) => void) | null = null;
const queue: HeldPostReply[] = [];

export function showHeldPost(reply: HeldPostReply): void {
  if (push) push(reply);
  else if (typeof window !== 'undefined') queue.push(reply);
}

/** True when the reply is a held post — and then the sheet is shown. */
export function heldForReview(value: unknown): value is HeldPostReply {
  if (!isHeldPostReply(value)) return false;
  showHeldPost(value);
  return true;
}

/** Mounted once in the root layout. */
export function HeldPostSheetHost() {
  const [current, setCurrent] = useState<HeldPostReply | null>(null);
  useEffect(() => {
    push = (reply) => setCurrent((c) => (c ? (queue.push(reply), c) : reply));
    if (queue.length) setCurrent(queue.shift()!);
    return () => {
      push = null;
    };
  }, []);
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setCurrent(queue.shift() ?? null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current]);
  if (!current) return null;
  const close = () => setCurrent(queue.shift() ?? null);

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="held-post-title" data-testid="held-post-sheet">
      <button type="button" aria-label="Close" onClick={close} className="absolute inset-0 bg-black/40 backdrop-blur-[3px] motion-safe:animate-[fadeIn_.2s_ease-out]" />
      <div className="relative w-full max-w-md overflow-hidden rounded-t-[1.75rem] bg-white px-6 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 text-[#0b0e16] shadow-2xl motion-safe:animate-[sheetUp_.28s_cubic-bezier(.2,.9,.3,1.1)] sm:rounded-[1.75rem]">
        <span aria-hidden className="mx-auto mb-4 block h-1.5 w-10 rounded-full bg-[#e9e4da]" />
        <span aria-hidden className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-[#f6e7c8] blur-2xl" />
        <div className="relative flex flex-col items-center text-center">
          <span aria-hidden className="relative grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-[#f8e3b5] to-[#d4b07a] text-3xl shadow-[0_12px_28px_-12px_rgba(180,130,40,0.8)]">
            <span className="absolute inset-0 rounded-full ring-4 ring-[#d4b07a]/30 motion-safe:animate-ping" />
            <span className="motion-safe:animate-[tilt_2.4s_ease-in-out_infinite]">⏳</span>
          </span>
          <p className="mt-4 text-[0.7rem] font-extrabold uppercase tracking-[0.14em] text-[#a77b2c]">{current.title}</p>
          <h2 id="held-post-title" className="mt-1 text-[1.15rem] font-extrabold leading-snug">Thanks — we’ll take a quick look first</h2>
          <p className="mt-2 text-[0.9rem] leading-relaxed text-[#4b5263]" data-testid="held-post-message">{current.message}</p>
          <p className="mt-2 text-[0.78rem] text-[#7b8191]">You will get a notification when a moderator has decided.</p>
        </div>
        <div className="relative mt-5 grid grid-cols-2 gap-2">
          <Link href="/account/held-posts" onClick={close} className="flex h-12 items-center justify-center rounded-full bg-[#f7f4ee] text-sm font-bold text-[#333]" data-testid="held-post-see">
            My posts in review
          </Link>
          <button type="button" onClick={close} className="h-12 rounded-full bg-[#111521] text-sm font-bold text-white" autoFocus>
            Got it
          </button>
        </div>
      </div>
      <style>{`
        @keyframes sheetUp { from { transform: translateY(24px); opacity: 0 } to { transform: none; opacity: 1 } }
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes tilt { 0%, 40% { transform: rotate(0) } 50%, 90% { transform: rotate(180deg) } 100% { transform: rotate(180deg) } }
      `}</style>
    </div>
  );
}
