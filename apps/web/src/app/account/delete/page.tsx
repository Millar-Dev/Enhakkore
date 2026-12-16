'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { nativeSignOut } from '@/lib/native';

/** Delete my account: what goes, what stays, then password + typing DELETE. */
export default function DeleteAccountPage() {
  const { signOut } = useSession();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const ready = password.length > 0 && confirm.trim().toUpperCase() === 'DELETE';

  async function remove() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/me/delete-account', { password, confirm: 'DELETE' });
      await nativeSignOut().catch(() => undefined);
      setDone(true);
      // Show the confirmation first; signing out straight away would send the
      // account shell to the sign-in page before it could be read.
      setTimeout(() => {
        Promise.resolve(signOut()).catch(() => undefined);
        window.location.replace('/');
      }, 2500);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not delete the account. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      <div className="mx-auto max-w-lg" data-testid="delete-account">
        <h1 className="text-2xl font-black italic text-ds-primary-strong">Delete my account</h1>
        {done ? (
          <p className="mt-4 rounded-2xl bg-ds-primary-soft p-4 text-sm font-semibold text-ds-primary-strong" role="status" data-testid="delete-account-done">Your account has been deleted. Thank you for being part of Enhakkore.</p>
        ) : (
          <>
            <div className="mt-4 space-y-3 rounded-2xl bg-ds-surface-raised p-4 text-sm text-ds-ink shadow-[0_8px_24px_-16px_rgba(212,176,122,0.45)]">
              <p className="font-bold">This cannot be undone. Straight away we erase:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>your name, username, email, photo, cover, phone, bio and birthday</li>
                <li>your location, Nearby settings, friends, blocks and saved items</li>
                <li>your notifications, Nia history, devices and every signed-in session</li>
              </ul>
              <p className="font-bold">What stays, without your name on it:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>messages you already sent in chats show as “Deleted member”</li>
                <li>bookings and payments are kept for the accounts, as the law requires</li>
              </ul>
              <p>You can join again later with the same email as a new member.</p>
            </div>

            <label className="mt-5 block text-sm font-bold" htmlFor="del-password">Your password</label>
            <input id="del-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-4 text-base outline-none focus:border-ds-primary" />
            <label className="mt-4 block text-sm font-bold" htmlFor="del-confirm">Type DELETE to confirm</label>
            <input id="del-confirm" autoCapitalize="characters" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-4 text-base uppercase outline-none focus:border-ds-primary" />
            {error && <p className="mt-3 text-sm font-semibold text-danger" role="alert" data-testid="delete-account-error">{error}</p>}
            <button type="button" disabled={!ready || busy} onClick={remove} className="mt-5 h-12 w-full rounded-full bg-ds-danger text-sm font-bold text-ds-surface disabled:opacity-40" data-testid="delete-account-submit">
              {busy ? 'Deleting…' : 'Delete my account for good'}
            </button>
            <Link href="/account" className="mt-3 block text-center text-sm font-semibold text-ds-primary-strong">Keep my account</Link>
          </>
        )}
      </div>
    </DashboardShell>
  );
}
