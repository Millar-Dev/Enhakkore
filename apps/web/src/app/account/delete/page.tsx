'use client';

import Link from 'next/link';
import { useState } from 'react';
import { TICKET_LINES, formatMoney, paidStillLine, stillOwedLine } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { nativeSignOut } from '@/lib/native';
import { useApi } from '@/lib/useApi';

interface Before { owed: { currency: string; amount: number }[]; owedOnTicket: boolean; paidTickets: number; paidTrips: number }

/** Delete my account: what goes, what stays, then password (+ authenticator code when two-step sign-in is on) + typing DELETE. */
export default function DeleteAccountPage() {
  const { signOut } = useSession();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // The authenticator code, asked for once the API says two-step sign-in is on.
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  // If this cannot be read, the account can still be deleted: the money stays owed either way.
  const { data: before } = useApi<Before>('/me/delete-account/summary');
  const paid = before ? paidStillLine(before.paidTickets, before.paidTrips) : null;
  const ready = password.length > 0 && confirm.trim().toUpperCase() === 'DELETE' && (!needsCode || code.length === 6);

  async function remove() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/me/delete-account', { password, confirm: 'DELETE', ...(code ? { code } : {}) });
      await nativeSignOut().catch(() => undefined);
      setDone(true);
      // Show the confirmation first; signing out straight away would send the
      // account shell to the sign-in page before it could be read.
      setTimeout(() => {
        Promise.resolve(signOut()).catch(() => undefined);
        window.location.replace('/');
      }, 2500);
    } catch (caught) {
      if (caught instanceof ApiError && (caught.code === 'two_factor_required' || caught.code === 'two_factor_invalid')) setNeedsCode(true);
      setError(caught instanceof ApiError ? caught.message : 'Could not delete the account. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES}>
      <div className="mx-auto max-w-lg" data-testid="delete-account">
        <h1 className="text-2xl font-black italic text-[#8a6630]">Delete my account</h1>
        {done ? (
          <p className="mt-4 rounded-2xl bg-[#f6ecd6] p-4 text-sm font-semibold text-[#6b4f24]" role="status" data-testid="delete-account-done">Your account has been deleted. Thank you for being part of Enhakkore.</p>
        ) : (
          <>
            <div className="mt-4 space-y-3 rounded-2xl bg-white p-4 text-sm text-[#333] shadow-[0_8px_24px_-16px_rgba(212,176,122,0.45)]">
              <p className="font-bold">This cannot be undone. Straight away we remove from your account:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>your name, username, email, photo, cover, phone, bio and birthday</li>
                <li>your location, Nearby settings, friends, blocks and saved items</li>
                <li>your notifications, Nia history, devices and every signed-in session</li>
              </ul>
              <p className="font-bold">What stays, without your name on it:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>messages, recaps, comments, reviews and other posts you already published, shown as “Deleted member”, with the photos and videos in them</li>
                <li>bookings and payments are kept for the accounts, as the law requires</li>
              </ul>
              <p className="font-bold">Posts held for review:</p>
              <ul className="list-disc space-y-1 pl-5" data-testid="delete-account-held">
                <li>Posts still waiting for a moderator’s review are withdrawn and never published.</li>
                <li>Posts that were held for review are kept for 90 days for safety checks. After that their text is removed, normally within a day when Enhakkore’s services are available. Their photos and videos are deleted at the same time when they are your own uploads and nothing else uses them; if file storage is temporarily unavailable, this happens as soon as it can.</li>
              </ul>
              <p className="font-bold">Security records:</p>
              <ul className="list-disc space-y-1 pl-5" data-testid="delete-account-records">
                <li>records of sign-ins and account changes, which can include your email and IP address, are kept to protect accounts and investigate abuse</li>
              </ul>
              <p>You can join again later with the same email as a new member.</p>
            </div>

            {before && (before.owed.length > 0 || paid) && (
              <div className="mt-5 grid gap-2 rounded-2xl border border-[#d4b07a] bg-[#f6ecd6] p-4 text-sm text-[#6b4f24]" data-testid="delete-account-owed">
                {before.owed.map((owed) => <p key={owed.currency} className="font-semibold">{stillOwedLine(formatMoney(owed))}</p>)}
                {before.owed.length > 0 && before.owedOnTicket && <p>{TICKET_LINES.usePhone.en}</p>}
                {paid && <p>{paid}</p>}
              </div>
            )}

            <label className="mt-5 block text-sm font-bold" htmlFor="del-password">Your password</label>
            <input id="del-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-[#f6ecd6] bg-white px-4 text-base outline-none focus:border-[#d4b07a]" />
            {needsCode && (
              <>
                <label className="mt-4 block text-sm font-bold" htmlFor="del-code">Code from your authenticator app</label>
                <input id="del-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className="mt-1 h-12 w-full rounded-xl border border-[#f6ecd6] bg-white px-4 text-base tracking-[0.3em] outline-none focus:border-[#d4b07a]" data-testid="delete-account-code" />
              </>
            )}
            <label className="mt-4 block text-sm font-bold" htmlFor="del-confirm">Type DELETE to confirm</label>
            <input id="del-confirm" autoCapitalize="characters" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="mt-1 h-12 w-full rounded-xl border border-[#f6ecd6] bg-white px-4 text-base uppercase outline-none focus:border-[#d4b07a]" />
            {error && <p className="mt-3 text-sm font-semibold text-danger" role="alert" data-testid="delete-account-error">{error}</p>}
            <button type="button" disabled={!ready || busy} onClick={remove} className="mt-5 h-12 w-full rounded-full bg-[#b42318] text-sm font-bold text-white disabled:opacity-40" data-testid="delete-account-submit">
              {busy ? 'Deleting…' : 'Delete my account for good'}
            </button>
            <Link href="/account" className="mt-3 block text-center text-sm font-semibold text-[#8a6630]">Keep my account</Link>
          </>
        )}
      </div>
    </DashboardShell>
  );
}
