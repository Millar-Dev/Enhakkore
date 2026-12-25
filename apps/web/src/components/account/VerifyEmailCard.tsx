'use client';

import { useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/**
 * "Confirm your email": shown on the account page until the member types the 6-digit code
 * emailed at sign-up. Inline code field and a resend link; nothing else on the account waits on it.
 */
export function VerifyEmailCard({ className = '' }: { className?: string }) {
  const { user, refresh } = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [verified, setVerified] = useState(false);

  // The thank-you stays after the session refreshes with the address verified.
  if (!user || (user.emailVerified !== false && !verified)) return null;

  if (verified) {
    return (
      <p className={`rounded-2xl bg-white p-4 text-sm font-semibold text-acacia-700 shadow-[0_8px_24px_-16px_rgba(17,21,33,0.35)] ${className}`} role="status" data-testid="verify-email-done">
        Email confirmed. Thank you.
      </p>
    );
  }

  async function confirm() {
    if (code.length !== 6) return;
    setBusy(true);
    setNote(null);
    try {
      await api.post('/auth/email/verify', { code });
      setVerified(true);
      void refresh();
    } catch (caught) {
      setNote({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not check the code. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setNote(null);
    try {
      await api.post('/auth/email/send-code', {});
      setCode('');
      setNote({ tone: 'ok', text: `We sent a new code to ${user!.email}.` });
    } catch (caught) {
      setNote({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not send a code. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`rounded-2xl bg-white p-4 shadow-[0_8px_24px_-16px_rgba(17,21,33,0.35)] ${className}`} data-testid="verify-email">
      <h2 className="text-[0.9375rem] font-extrabold text-acacia-700">Confirm your email</h2>
      <p className="mt-1 text-sm text-ink-soft">Type the 6-digit code we emailed to <span className="font-semibold break-all">{user.email}</span>.</p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void confirm();
        }}
      >
        <label htmlFor="verify-email-code" className="sr-only">6-digit code</label>
        <input
          id="verify-email-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="000000"
          className="h-12 min-w-0 flex-1 rounded-xl border border-sand-deep bg-white px-4 text-base tracking-[0.3em] outline-none focus:border-clay-400"
          data-testid="verify-email-input"
        />
        <button type="submit" disabled={busy || code.length !== 6} className="h-12 shrink-0 rounded-full bg-acacia-700 px-5 text-sm font-bold text-white disabled:opacity-40" data-testid="verify-email-submit">
          Confirm
        </button>
      </form>
      {note && (
        <p className={`mt-2 text-sm font-semibold ${note.tone === 'error' ? 'text-danger' : 'text-acacia-700'}`} role={note.tone === 'error' ? 'alert' : 'status'}>
          {note.text}
        </p>
      )}
      <button type="button" onClick={() => void resend()} disabled={busy} className="mt-2 min-h-11 text-sm font-semibold text-acacia-700 underline disabled:opacity-40" data-testid="verify-email-resend">
        Send a new code
      </button>
    </section>
  );
}
