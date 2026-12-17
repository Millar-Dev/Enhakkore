'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, getToken } from '@/lib/api';
import { holdReauthToken, registerReauthAsker } from '@/lib/reauth';
import { useSession } from '@/lib/session';

/**
 * "Confirm it's you": the sheet that appears when the API asks for proof that
 * the person at the keyboard is still the account holder before a sensitive
 * team change (see lib/reauth.ts). Password first; the authenticator code is
 * asked for only when the account has two-factor sign-in on. Once confirmed,
 * the change the person was making goes ahead by itself, and further sensitive
 * changes need no confirmation for 10 minutes.
 *
 * Mounted once in the root layout, inside SessionProvider.
 */
export function ReauthSheetHost() {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
    setPassword('');
    setCode('');
    setNeedCode(false);
    setShow(false);
    setBusy(false);
    setError(null);
  }, []);

  useEffect(() => {
    registerReauthAsker(
      () =>
        new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setOpen(true);
        }),
    );
    return () => {
      registerReauthAsker(null);
      resolver.current?.(false);
      resolver.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => (needCode ? codeField.current : passwordField.current)?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) finish(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, needCode, busy, finish]);

  if (!open) return null;

  const submit = async () => {
    if (!password || (needCode && code.length < 6) || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sessionToken = getToken();
      const result = await api.post<{ reauthToken: string; expiresAt: string }>('/auth/reauth', {
        password,
        ...(needCode ? { code } : {}),
      });
      holdReauthToken(result.reauthToken, result.expiresAt, sessionToken);
      finish(true);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === 'two_factor_required') {
        setNeedCode(true);
        setError(null);
        return;
      }
      if (e instanceof ApiError && e.code === 'two_factor_invalid') {
        setCode('');
        setError(e.message);
        codeField.current?.focus();
        return;
      }
      setError(e instanceof ApiError ? e.message : 'We could not check that. Check your connection and try again.');
      if (e instanceof ApiError && e.status === 400) {
        setPassword('');
        passwordField.current?.focus();
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby="reauth-title" data-testid="reauth-sheet">
      <button type="button" aria-label="Cancel" disabled={busy} onClick={() => finish(false)} className="absolute inset-0 bg-[#0b0d14]/55 backdrop-blur-[3px]" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="relative w-full max-w-md animate-[enh-fade_.22s_ease-out] rounded-t-[1.75rem] bg-white px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 text-[#0b0e16] shadow-2xl sm:rounded-[1.75rem] sm:px-7 sm:pb-7"
      >
        <span aria-hidden className="mx-auto mb-4 block h-1.5 w-10 rounded-full bg-[#e9e4da] sm:hidden" />

        <div className="flex flex-col items-center text-center">
          <span aria-hidden className="relative grid h-14 w-14 place-items-center rounded-2xl bg-[#111521] shadow-[0_10px_30px_rgba(17,21,33,.25)]">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#e3c891" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
              {needCode ? <path d="M9 12h.01M12 12h.01M15 12h.01" strokeWidth="2.6" /> : <path d="M9 12l2 2 4-4" />}
            </svg>
          </span>
          <h2 id="reauth-title" className="mt-3 text-[1.1875rem] font-extrabold tracking-tight">
            {needCode ? 'Enter your authenticator code' : 'Confirm it’s you'}
          </h2>
          <p className="mt-1 max-w-[20rem] text-[0.875rem] leading-relaxed text-[#5d6270]">
            {needCode
              ? 'Open your authenticator app and type the 6-digit code for Enhakkore.'
              : 'This is a sensitive change, so we need your password first. You won’t be asked again for 10 minutes.'}
          </p>
          {user?.email && (
            <span className="mt-3 inline-flex max-w-full items-center gap-2 truncate rounded-full bg-[#f7f4ee] px-3 py-1.5 text-[0.8125rem] font-semibold text-[#3a3f4c]" data-testid="reauth-account">
              <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#d4b07a] text-[0.6875rem] font-extrabold text-[#0b0d14]">
                {(user.name || user.email).trim().charAt(0).toUpperCase()}
              </span>
              <span className="truncate">{user.email}</span>
            </span>
          )}
        </div>

        <label className={`mt-5 block ${needCode ? 'sr-only' : ''}`}>
          <span className="mb-1.5 block text-[0.8125rem] font-bold text-[#3a3f4c]">Password</span>
          <span className="flex h-12 items-center rounded-2xl border border-[#e9e4da] bg-[#fbf9f5] pr-1 transition-colors focus-within:border-[#d4b07a] focus-within:bg-white">
            <input
              ref={passwordField}
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy || needCode}
              aria-invalid={!!error && !needCode}
              data-testid="reauth-password"
              className="h-full min-w-0 flex-1 bg-transparent px-4 text-[0.9375rem] outline-none"
            />
            <button
              type="button"
              onClick={() => setShow((v) => !v)}
              aria-label={show ? 'Hide password' : 'Show password'}
              className="grid h-10 w-10 place-items-center rounded-xl text-[#7a7f8c] hover:bg-[#f1ece2]"
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
                {show && <path d="M4 4l16 16" />}
              </svg>
            </button>
          </span>
        </label>

        {needCode && (
          <label className="mt-5 block">
            <span className="sr-only">6-digit code</span>
            <input
              ref={codeField}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                setCode(next);
                setError(null);
              }}
              disabled={busy}
              aria-invalid={!!error}
              placeholder="••••••"
              data-testid="reauth-code"
              className="h-14 w-full rounded-2xl border border-[#e9e4da] bg-[#fbf9f5] text-center text-[1.5rem] font-bold tracking-[0.5em] outline-none transition-colors placeholder:text-[#cfc8ba] focus:border-[#d4b07a] focus:bg-white"
            />
          </label>
        )}

        <p role="alert" aria-live="polite" className={`mt-2 min-h-[1.25rem] text-[0.8125rem] font-semibold text-[#b42318] ${error ? '' : 'invisible'}`} data-testid="reauth-error">
          {error ?? '.'}
        </p>

        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => finish(false)} disabled={busy} className="h-12 rounded-full bg-[#f7f4ee] font-bold text-[#333] disabled:opacity-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !password || (needCode && code.length < 6)}
            data-testid="reauth-confirm"
            className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#d4b07a] font-bold text-[#0b0d14] transition-opacity disabled:opacity-40"
          >
            {busy && <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-[#0b0d14]/30 border-t-[#0b0d14]" />}
            {busy ? 'Checking…' : needCode ? 'Confirm' : 'Continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
