'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { stepUp, type StepUpAnswer, type StepUpHeaders, type StepUpPrompt } from '@enhakkore/shared';

/**
 * "Confirm it's you" sheet for sensitive account changes (A6): password, plus
 * the 6-digit authenticator code when the server asks for it. Same look as
 * AskSheet; mounted once in the root layout.
 *
 *   await withStepUp((headers) => api.post('/me/sessions/others/revoke', {}, { headers }));
 */

type Pending = StepUpPrompt & { resolve: (answer: StepUpAnswer | null) => void };

let show: ((request: Pending) => void) | null = null;

export function askStepUp(prompt: StepUpPrompt): Promise<StepUpAnswer | null> {
  return new Promise((resolve) => {
    if (show) show({ ...prompt, resolve });
    else resolve(null);
  });
}

/** Runs a request that may need step-up; asks for the password only if the server says so. */
export function withStepUp<T>(run: (headers: StepUpHeaders) => Promise<T>): Promise<T> {
  return stepUp(run, {
    ask: askStepUp,
    confirm: (answer) => api.post<{ reauthToken: string; expiresAt: string }>('/auth/reauth', answer),
  });
}

export function StepUpSheetHost() {
  const [current, setCurrent] = useState<Pending | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const passwordField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    show = (request) => setCurrent((open) => {
      open?.resolve(null);
      return request;
    });
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!current) return;
    setCode('');
    // Keep the typed password when only the code is missing or wrong.
    if (!current.needsCode) setPassword('');
    setTimeout(() => (current.needsCode ? codeField.current : passwordField.current)?.focus(), 50);
  }, [current]);

  if (!current) return null;
  const close = (answer: StepUpAnswer | null) => {
    current.resolve(answer);
    setCurrent(null);
    setCode('');
    // The password is kept briefly only in case the server asks for the code next.
    if (!answer) setPassword('');
    else setTimeout(() => setPassword(''), 60_000);
  };
  const ready = password.length > 0 && (!current.needsCode || /^\d{6}$/.test(code));

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Confirm it’s you" data-testid="step-up-sheet">
      <button type="button" aria-label="Cancel" onClick={() => close(null)} className="absolute inset-0 bg-black/35 backdrop-blur-[2px]" />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) close(current.needsCode ? { password, code } : { password });
        }}
        className="relative w-full max-w-md rounded-t-[1.75rem] bg-white px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-3 text-[#0b0e16] shadow-2xl sm:rounded-[1.75rem]"
      >
        <span aria-hidden className="mx-auto mb-3 block h-1.5 w-10 rounded-full bg-[#e9e4da]" />
        <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#0b0e16] text-xl text-[#d4b07a]" aria-hidden>🔒</div>
        <h2 className="text-center text-[1.0625rem] font-extrabold">Confirm it’s you</h2>
        <p className="mt-1 text-center text-sm text-[#666]">
          {current.needsCode ? 'Enter your password and the 6-digit code from your authenticator app.' : 'For your security, enter your password to continue. You won’t be asked again for 10 minutes.'}
        </p>
        {current.problem && <p className="mt-3 rounded-2xl bg-[#fdecea] px-3 py-2 text-center text-sm font-semibold text-[#a12d22]" role="alert">{current.problem}</p>}
        <input
          ref={passwordField}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          aria-label="Password"
          placeholder="Password"
          className="mt-4 h-12 w-full rounded-2xl border border-[#e9e4da] bg-[#fbf9f5] px-4 text-[0.9375rem] outline-none focus:border-[#d4b07a]"
        />
        {current.needsCode && (
          <input
            ref={codeField}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label="6-digit code"
            placeholder="6-digit code"
            className="mt-2 h-12 w-full rounded-2xl border border-[#e9e4da] bg-[#fbf9f5] px-4 text-center font-mono text-lg tracking-[0.4em] outline-none focus:border-[#d4b07a]"
          />
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => close(null)} className="h-12 rounded-full bg-[#f7f4ee] font-bold text-[#333]">Cancel</button>
          <button type="submit" disabled={!ready} className="h-12 rounded-full bg-[#d4b07a] font-bold text-[#0b0d14] disabled:opacity-40">Confirm</button>
        </div>
      </form>
    </div>
  );
}
