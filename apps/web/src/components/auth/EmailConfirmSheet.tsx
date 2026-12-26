'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { registerEmailConfirmAsker } from '@/lib/emailGate';
import { useSession } from '@/lib/session';

/**
 * "Confirm your email": the sheet that appears over the screen when a money,
 * hosting or voting action needs a confirmed address (see lib/emailGate.ts).
 * It emails a code as it opens, takes the 6 digits, and once confirmed the
 * action the member was taking goes ahead by itself. Nothing else is asked.
 *
 * Mounted once in the root layout, inside SessionProvider.
 */
export function EmailConfirmSheetHost() {
  const { user, refresh } = useSession();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
    setCode('');
    setBusy(false);
    setNote(null);
  }, []);

  const sendCode = useCallback(
    async (opening: boolean) => {
      setBusy(true);
      try {
        const result = await api.post<{ alreadyVerified?: boolean }>('/auth/email/send-code', {});
        if (result?.alreadyVerified) {
          void refresh();
          finish(true);
          return;
        }
        setCode('');
        setNote({ tone: 'ok', text: opening ? 'We emailed you a 6-digit code.' : 'We sent a new code.' });
      } catch (caught) {
        // Just signed up: the code from the welcome email still works, so the wait is not an error.
        if (caught instanceof ApiError && caught.code === 'verify_cooldown') {
          setNote({ tone: 'ok', text: opening ? 'Use the code we emailed you. You can ask for a new one in a minute.' : caught.message });
        } else {
          setNote({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not send a code. Check your connection and try again.' });
        }
      } finally {
        setBusy(false);
        setTimeout(() => field.current?.focus(), 30);
      }
    },
    [finish, refresh],
  );

  useEffect(() => {
    registerEmailConfirmAsker(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setOpen(true);
        }),
    );
    return () => {
      registerEmailConfirmAsker(null);
      resolver.current?.(false);
      resolver.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    void sendCode(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const confirm = async () => {
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setNote(null);
    try {
      await api.post('/auth/email/verify', { code });
      void refresh();
      finish(true);
    } catch (caught) {
      setBusy(false);
      setCode('');
      setNote({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not check the code. Check your connection and try again.' });
      field.current?.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="email-confirm-title" data-testid="email-confirm-sheet">
      <button type="button" aria-label="Cancel" onClick={() => finish(false)} className="absolute inset-0 bg-[#0b0d14]/55 backdrop-blur-[3px]" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
        className="relative w-full max-w-md animate-[enh-fade_.22s_ease-out] rounded-t-[1.75rem] bg-white px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 text-[#0b0e16] shadow-2xl sm:rounded-[1.75rem] sm:px-7 sm:pb-7"
      >
        <span aria-hidden className="mx-auto mb-4 block h-1.5 w-10 rounded-full bg-[#e9e4da] sm:hidden" />

        <div className="flex flex-col items-center text-center">
          <span aria-hidden className="grid h-14 w-14 place-items-center rounded-2xl bg-[#111521] shadow-[0_10px_30px_rgba(17,21,33,.25)]">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#e3c891" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2.5" />
              <path d="M3.5 6.5l8.5 6 8.5-6" />
            </svg>
          </span>
          <h2 id="email-confirm-title" className="mt-3 text-[1.1875rem] font-extrabold tracking-tight">
            Confirm your email
          </h2>
          <p className="mt-1 max-w-[21rem] text-[0.875rem] leading-relaxed text-[#5d6270]">
            Payments, hosting and voting need a confirmed email. Type the 6-digit code we emailed you, and we will carry on where you were.
          </p>
          {user?.email && (
            <span className="mt-3 inline-flex max-w-full items-center truncate rounded-full bg-[#f7f4ee] px-3 py-1.5 text-[0.8125rem] font-semibold text-[#3a3f4c]" data-testid="email-confirm-address">
              <span className="truncate">{user.email}</span>
            </span>
          )}
        </div>

        <label className="mt-5 block">
          <span className="sr-only">6-digit code</span>
          <input
            ref={field}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              if (note?.tone === 'error') setNote(null);
            }}
            aria-invalid={note?.tone === 'error'}
            placeholder="••••••"
            data-testid="email-confirm-code"
            className="h-14 w-full rounded-2xl border border-[#e9e4da] bg-[#fbf9f5] text-center text-[1.5rem] font-bold tracking-[0.5em] outline-none transition-colors placeholder:text-[#cfc8ba] focus:border-[#d4b07a] focus:bg-white"
          />
        </label>

        <p
          role={note?.tone === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`mt-2 min-h-[1.25rem] text-center text-[0.8125rem] font-semibold ${note?.tone === 'error' ? 'text-[#b42318]' : 'text-[#3d6b4f]'} ${note ? '' : 'invisible'}`}
          data-testid="email-confirm-note"
        >
          {note?.text ?? '.'}
        </p>

        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => finish(false)} className="h-12 rounded-full bg-[#f7f4ee] font-bold text-[#333]">
            Not now
          </button>
          <button
            type="submit"
            disabled={busy || code.length !== 6}
            data-testid="email-confirm-submit"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#d4b07a] font-bold text-[#0b0d14] transition-opacity disabled:opacity-40"
          >
            {busy && <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-[#0b0d14]/30 border-t-[#0b0d14]" />}
            Confirm
          </button>
        </div>
        <button type="button" onClick={() => void sendCode(false)} disabled={busy} className="mx-auto mt-2 block min-h-11 text-[0.8125rem] font-semibold text-[#5d6270] underline disabled:opacity-40" data-testid="email-confirm-resend">
          Send a new code
        </button>
      </form>
    </div>
  );
}
