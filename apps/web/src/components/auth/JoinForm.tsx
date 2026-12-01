'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { USERNAME_PATTERN } from '@enhakkore/shared';
import { CountryCity } from '@/components/public/CountryCity';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { AUTH_LINK, AUTH_PRIMARY, AUTH_SECONDARY, AuthField, AuthTitle } from './AuthUI';
import { PasswordToggle, savePasswordInBrowser, useWakeApi } from './passwords';

/** Create an account. Next step, before anything else: choose interests (/welcome/interests). */
export function JoinForm() {
  useWakeApi();
  const router = useRouter();
  const params = useSearchParams();
  const { register } = useSession();
  const [form, setForm] = useState({ name: '', email: '', password: '', country: '', city: '', username: '', dateOfBirth: '' });
  const [show, setShow] = useState(false);
  const [nameCheck, setNameCheck] = useState<{ username: string; ok: boolean; reason?: string } | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  // Checks the username as it is typed, after a short pause.
  useEffect(() => {
    const value = form.username.trim().toLowerCase();
    if (!value) return setNameCheck(null);
    if (!USERNAME_PATTERN.test(value)) return setNameCheck({ username: value, ok: false, reason: 'Use 3–20 lowercase letters, numbers, dots or underscores.' });
    const timer = window.setTimeout(() => {
      api.get<{ available: boolean; reason: string | null }>(`/public/username-available?u=${encodeURIComponent(value)}`, { token: null })
        .then((result) => setNameCheck({ username: value, ok: result.available, reason: result.reason ?? undefined }))
        .catch(() => setNameCheck(null));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form.username]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const missing: Record<string, string> = {};
    if (!form.name.trim()) missing.name = 'Enter your name.';
    if (!form.username.trim()) missing.username = 'Choose a username.';
    else if (nameCheck && !nameCheck.ok) missing.username = nameCheck.reason ?? 'Choose another username.';
    if (!form.email.trim()) missing.email = 'Enter your email.';
    if (form.password.length < 8) missing.password = 'Use at least 8 characters.';
    if (!form.dateOfBirth) missing.dateOfBirth = 'Enter your date of birth.';
    if (!form.country) missing.country = 'Choose your country.';
    if (!form.city) missing.city = 'Choose your city.';
    if (Object.keys(missing).length) {
      setFields(missing);
      setError('Please complete the highlighted fields.');
      return;
    }
    if (!agreed) {
      setError('Please accept the terms to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const user = await register({ name: form.name.trim(), email: form.email.trim(), password: form.password, accountType: 'TRAVELER', country: form.country, city: form.city, username: form.username.trim().toLowerCase(), acceptedTerms: true, dateOfBirth: form.dateOfBirth });
      void savePasswordInBrowser(form.email.trim(), form.password, user.name);
      const next = params.get('next');
      router.push(`/welcome/interests${next ? `?next=${encodeURIComponent(next)}` : ''}`);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFields(caught.fields);
      } else setError('We could not reach Enhakkore. Check your connection and try again.');
      setBusy(false);
    }
  }

  return (
    <>
      <AuthTitle title="Create account" subtitle="Join trips, activities, communities and the Gaming Hub — free." />
      <form onSubmit={submit} method="post" action="#" className="space-y-4" noValidate autoComplete="on">
        {error && <p role="alert" className="rounded-xl bg-[#fce8e6] px-4 py-3 text-[0.875rem] text-[#a50e0e]">{error}</p>}
        <AuthField label="Full name" name="name" autoComplete="name" required value={form.name} onChange={(e) => set('name', e.target.value)} error={fields.name} placeholder="Your name" />
        <AuthField
          label="Username"
          name="nickname"
          autoComplete="nickname"
          required
          maxLength={20}
          value={form.username}
          onChange={(e) => set('username', e.target.value.replace(/\s/g, '').toLowerCase())}
          error={fields.username ?? (nameCheck && !nameCheck.ok && nameCheck.username === form.username.trim().toLowerCase() ? nameCheck.reason : undefined)}
          hint={nameCheck?.ok ? `✓ @${nameCheck.username} is available.` : 'Shown to other members instead of your phone number or email.'}
          placeholder="e.g. amina_runs"
        />
        <AuthField label="Email" name="email" type="email" inputMode="email" autoComplete="username" required value={form.email} onChange={(e) => set('email', e.target.value)} error={fields.email} placeholder="you@example.com" />
        <AuthField label="Password" name="new-password" type={show ? 'text' : 'password'} autoComplete="new-password" required minLength={8} value={form.password} onChange={(e) => set('password', e.target.value)} error={fields.password} hint="At least 8 characters. Your browser can save it for you." trailing={<PasswordToggle shown={show} onToggle={() => setShow((v) => !v)} />} />
        <AuthField label="Date of birth" name="bday" type="date" autoComplete="bday" required max={new Date(Date.now() - 13 * 365.25 * 86_400_000).toISOString().slice(0, 10)} value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} error={fields.dateOfBirth} hint="Never shown to other members. You need to be 13 or older." />
        <CountryCity required country={form.country} city={form.city} errors={{ country: fields.country, city: fields.city }} onChange={(next) => setForm((current) => ({ ...current, ...next }))} />
        <label className="flex min-h-11 cursor-pointer gap-3 py-1 text-[0.8125rem] leading-relaxed text-[#3c4043]">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[#06152a]" />
          <span>I accept the <Link href="/legal/terms" className="underline">platform terms</Link>, <Link href="/legal/member" className="underline">member account terms</Link>, <Link href="/legal/community" className="underline">community guidelines</Link> and the <Link href="/legal/privacy" className="underline">privacy policy</Link>.</span>
        </label>
        <button type="submit" disabled={busy} className={AUTH_PRIMARY}>{busy ? 'Creating your account…' : 'Continue'}</button>
      </form>
      <div className="my-5 flex items-center gap-3 text-[0.75rem] text-[#9aa0a6]"><span className="h-px flex-1 bg-[#e8eaed]" />Already a member?<span className="h-px flex-1 bg-[#e8eaed]" /></div>
      <Link href={params.get('next') ? `/signin?next=${encodeURIComponent(params.get('next')!)}` : '/signin'} className={AUTH_SECONDARY}>Sign in</Link>
      <p className="mt-4 text-center text-[0.75rem] text-[#5f6368]">Next: choose what you’re into, so we show you the right trips, events and people. <Link href="/faq" className={`${AUTH_LINK} min-h-0`}>Help</Link></p>
    </>
  );
}
