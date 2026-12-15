'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { homeFor, useSession } from '@/lib/session';
import { AuthField, AuthTitle, NIGHT_LINK, NIGHT_PRIMARY, NIGHT_SECONDARY } from './AuthUI';
import { PasswordToggle, savePasswordInBrowser, useWakeApi } from './passwords';

/** Demo accounts — local development only. On the live site they cannot sign in and their password is never shown. */
const DEMO_ACCOUNTS = [
  { label: 'Traveller', email: 'michael@traveller.demo' },
  { label: 'Tour operator', email: 'trips@tanzuexpeditions.demo' },
  { label: 'Admin', email: 'admin@enhakkore.com' },
];
const DEMO_PASSWORD = 'Enhakkore2026!';

export function SignInForm() {
  const router = useRouter();
  useWakeApi();
  const params = useSearchParams();
  const pathname = usePathname();
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const next = params.get('next');
  const isAdmin = pathname.startsWith('/admin');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const user = await signIn(email.trim(), password, needsCode ? code : undefined, remember);
      // Offer to save the password, but never wait for the browser's prompt before moving on.
      if (remember) void savePasswordInBrowser(email.trim(), password, user.name);
      router.push(next ?? homeFor(user.role));
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'two_factor_required') {
        setNeedsCode(true);
      } else if (caught instanceof ApiError) {
        setError(caught.message);
        setFields(caught.fields);
      } else {
        setError('We could not reach Enhakkore. Check your connection and try again.');
      }
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle title={isAdmin ? 'Control centre' : 'Sign in'} subtitle={next ? 'Sign in to continue where you left off.' : 'Welcome back to your Enhakkore account.'} />
      {/* A real form with named fields, so browsers offer to save and fill the password. */}
      <form onSubmit={submit} method="post" action="#" className="space-y-4" noValidate autoComplete="on">
        {error && <p role="alert" className="rounded-ds-md bg-ds-danger-soft px-4 py-3 text-[0.875rem] text-ds-danger">{error}</p>}
        <AuthField label="Email" name="email" type="email" inputMode="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} placeholder="you@example.com" />
        <AuthField
          label="Password"
          name="password"
          type={show ? 'text' : 'password'}
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fields.password}
          trailing={<PasswordToggle shown={show} onToggle={() => setShow((v) => !v)} />}
        />
        {needsCode && (
          <AuthField label="6-digit code from your authenticator app" name="code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" autoFocus />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.875rem] text-ds-ink">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-5 w-5 cursor-pointer accent-[var(--ds-primary)]" />
            Keep me signed in
          </label>
          <Link href={email ? `/forgot-password?email=${encodeURIComponent(email)}` : '/forgot-password'} className={`${NIGHT_LINK} text-[0.875rem]`}>Forgot password?</Link>
        </div>
        {isAdmin && <p className="-mt-2 text-right text-xs text-ds-ink-muted">Owner without email access? <Link href="/admin/recover" className="font-semibold underline">Recover Super Admin access</Link></p>}
        <button type="submit" disabled={busy} className={NIGHT_PRIMARY}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      {!isAdmin && (
        <>
          <div className="my-5 flex items-center gap-3 text-[0.75rem] text-ds-ink-muted"><span className="h-px flex-1 bg-ds-line" />New to Enhakkore?<span className="h-px flex-1 bg-ds-line" /></div>
          <Link href={next ? `/join?next=${encodeURIComponent(next)}` : '/join'} className={NIGHT_SECONDARY}>Create account</Link>
        </>
      )}
      <p className="mt-5 text-center text-[0.75rem] leading-relaxed text-ds-ink-muted">{remember ? 'You stay signed in on this device until you sign out.' : 'You will be signed out when you close the browser.'} Don’t tick “Keep me signed in” on a shared computer.</p>
      {process.env.NODE_ENV !== 'production' && (
        <div className="mt-6 rounded-ds-md bg-ds-surface-sunken p-4 text-[0.8125rem]">
          <p className="font-bold text-ds-ink">Development demo accounts</p>
          <p className="mt-1 text-ds-ink-muted">Password <code className="rounded bg-ds-surface-raised px-1 font-mono ring-1 ring-ds-line">{DEMO_PASSWORD}</code></p>
          <div className="mt-2 flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map((a) => <button key={a.email} type="button" onClick={() => { setEmail(a.email); setPassword(DEMO_PASSWORD); }} className="min-h-10 rounded-full bg-ds-surface-raised px-3 font-semibold ring-1 ring-ds-line hover:ring-ds-line-strong text-ds-ink">{a.label}</button>)}
          </div>
        </div>
      )}
    </>
  );
}
