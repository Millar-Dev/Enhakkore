'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { homeFor, useSession } from '@/lib/session';
import type { PublicUser } from '@enhakkore/shared';
import { AUTH_LINK, AUTH_PRIMARY, AUTH_SECONDARY, AuthField, AuthTitle } from './AuthUI';
import { PasswordToggle, savePasswordInBrowser } from './passwords';

/**
 * Forgot password: 1) the email address, 2) the 6-digit code from the email
 * and a new password. The email also has a link, which works too. The first
 * answer is the same whether or not the address has an account.
 */
export function ForgotPasswordForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { applyAuth } = useSession();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [emailConnected, setEmailConnected] = useState(true);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  /** Accounts with two-factor sign-in also need the authenticator code to finish a reset. */
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totp, setTotp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function send(event?: React.FormEvent) {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const r = await api.post<{ message: string; emailConnected?: boolean }>('/auth/forgot-password', { email: email.trim() }, { token: null });
      setSentNote(r.message);
      setEmailConnected(r.emailConnected !== false);
      setStep('code');
    } catch (caught) {
      if (caught instanceof ApiError) {
        setFields(caught.fields);
        if (!caught.fields.email) setError(caught.message);
      } else setError('We could not reach Enhakkore. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function reset(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const r = await api.post<{ token: string; user: PublicUser; organizer: null }>('/auth/reset-password/code', { email: email.trim(), code: code.trim(), password, ...(needsTotp ? { totpCode: totp } : {}) }, { token: null });
      applyAuth(r as never);
      void savePasswordInBrowser(email.trim(), password, r.user.name);
      router.push(homeFor(r.user.role));
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'two_factor_required') {
        setNeedsTotp(true);
      } else if (caught instanceof ApiError) {
        setFields(caught.fields);
        if (!Object.keys(caught.fields).length) setError(caught.message);
      } else setError('We could not reach Enhakkore. Check your connection and try again.');
      setBusy(false);
    }
  }

  if (step === 'email') {
    return (
      <>
        <AuthTitle title="Forgot password?" subtitle="Enter the email you signed up with. We’ll send you a 6-digit code to choose a new password." />
        <form onSubmit={send} className="space-y-4" noValidate>
          {error && <p role="alert" className="rounded-ds-md bg-ds-danger-soft px-4 py-3 text-[0.875rem] text-ds-danger">{error}</p>}
          <AuthField label="Email" name="email" type="email" inputMode="email" autoComplete="username" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} placeholder="you@example.com" />
          <button type="submit" disabled={busy || !email.trim()} className={AUTH_PRIMARY}>{busy ? 'Sending…' : 'Send code'}</button>
        </form>
        <p className="mt-5 text-center text-[0.875rem] text-ds-ink-muted">Remembered it? <Link href="/signin" className={AUTH_LINK}>Back to sign in</Link></p>
      </>
    );
  }

  return (
    <>
      <AuthTitle title="Enter your code" subtitle={sentNote ?? undefined} />
      {!emailConnected && (
        <p role="status" className="mb-4 rounded-ds-md bg-ds-citrus-soft px-4 py-3 text-[0.875rem] text-ds-citrus-ink">
          Emails are not switched on for Enhakkore yet, so no code can arrive right now. Please <Link href="/contact" className="font-semibold underline">contact the team</Link> — they can send you a secure link to set a new password.
        </p>
      )}
      <form onSubmit={reset} method="post" action="#" className="space-y-4" noValidate>
        {error && <p role="alert" className="rounded-ds-md bg-ds-danger-soft px-4 py-3 text-[0.875rem] text-ds-danger">{error}</p>}
        {/* Hidden username field so the browser saves the new password against the right account. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <AuthField label="6-digit code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} error={fields.code} placeholder="123456" className="tracking-[0.4em]" />
        <AuthField
          label="New password"
          name="new-password"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
          hint="At least 8 characters. You’ll be signed out on other devices."
          trailing={<PasswordToggle shown={show} onToggle={() => setShow((v) => !v)} />}
        />
        {needsTotp && (
          <AuthField label="Authenticator code" name="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))} hint="Two-factor sign-in is on for this account. Enter the 6-digit code from your authenticator app." placeholder="123456" className="tracking-[0.4em]" />
        )}
        <button type="submit" disabled={busy || code.length !== 6 || password.length < 8 || (needsTotp && totp.length !== 6)} className={AUTH_PRIMARY}>{busy ? 'Saving…' : 'Set new password'}</button>
      </form>
      <div className="mt-5 grid gap-2">
        <button type="button" disabled={busy} onClick={() => void send()} className={AUTH_SECONDARY}>Send a new code</button>
        <p className="text-center text-[0.8125rem] text-ds-ink-muted">Nothing arrived? Check spam, and that it’s the address you signed up with. A new code can be sent after a minute; only the newest one works. <button type="button" onClick={() => { setStep('email'); setCode(''); }} className="font-semibold text-ds-primary-strong underline">Use another email</button></p>
      </div>
    </>
  );
}
