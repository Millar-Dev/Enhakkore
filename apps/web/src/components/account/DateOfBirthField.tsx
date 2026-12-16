'use client';

import { useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/api';

interface DobStatus {
  dateOfBirth: string | null;
  locked: boolean;
  ageCategory: 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';
  request: { id: string; requestedDob: string; reason: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; note: string | null; createdAt: string; reviewedAt: string | null } | null;
  discoveryPausedUntil: string | null;
}

const pretty = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const maxDob = () => new Date(Date.now() - 13 * 365.25 * 86_400_000).toISOString().slice(0, 10);

/**
 * Date of birth on the profile page. Before one is saved, a normal date input
 * (named `dateOfBirth`, sent with the profile). Once saved it is locked: the
 * member sees it with a "Request a correction" action, and the status of any
 * request. The safety team reviews every correction (H-5).
 */
export function DateOfBirthField({ saved }: { saved: string | null }) {
  // Show what we already know at once; refresh the request status in the background.
  const [status, setStatus] = useState<DobStatus | null>(saved ? { dateOfBirth: saved.slice(0, 10), locked: true, ageCategory: 'UNKNOWN', request: null, discoveryPausedUntil: null } : null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.get<DobStatus>('/me/date-of-birth').then((s) => { if (live) setStatus(s); }).catch(() => undefined);
    return () => { live = false; };
  }, [saved]);

  const locked = status?.locked ?? !!saved;
  const hint = 'Never shown to other members. It decides your age group (under 16 or 16 and over), which controls who you can find and message.';

  if (!locked) {
    return (
      <label className="grid gap-1 text-sm font-semibold text-ink-soft">
        Date of birth
        <input name="dateOfBirth" type="date" defaultValue="" max={maxDob()} className="field" data-testid="dob-input" />
        <span className="text-xs font-normal text-ink-muted">{hint} You can add it once; after that, corrections are checked by the Enhakkore safety team.</span>
      </label>
    );
  }

  const pending = status?.request?.status === 'PENDING' ? status.request : null;
  const last = status?.request && status.request.status !== 'PENDING' ? status.request : null;

  const submit = async () => {
    setError(null);
    if (!date) return setError('Choose the correct date.');
    if (reason.trim().length < 10) return setError('Tell the team briefly why the saved date is wrong.');
    setBusy(true);
    try {
      const request = await api.post<NonNullable<DobStatus['request']>>('/me/date-of-birth/correction', { dateOfBirth: date, reason: reason.trim() });
      setStatus((s) => (s ? { ...s, request } : s));
      setOpen(false);
      setDate('');
      setReason('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  };
  const stopEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); };

  return (
    <div className="grid gap-2" data-testid="dob-locked">
      <span className="text-sm font-semibold text-ink-soft">Date of birth</span>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ds-surface-raised px-4 py-3">
        <span className="flex items-center gap-2 text-[0.95rem] text-ink">
          <span aria-hidden>🔒</span>
          {status?.dateOfBirth ? pretty(status.dateOfBirth) : '—'}
        </span>
        {pending ? (
          <span className="rounded-full bg-ds-primary-soft px-3 py-1 text-xs font-bold text-ds-primary-strong" data-testid="dob-pending">Correction under review</span>
        ) : (
          <button type="button" onClick={() => { setOpen((o) => !o); setError(null); }} aria-expanded={open} className="rounded-full px-3 py-1.5 text-xs font-semibold text-acacia-700 ring-1 ring-ds-primary/40 transition hover:bg-ds-primary-hover hover:text-ds-primary-ink" data-testid="dob-request">
            {open ? 'Cancel' : 'Request a correction'}
          </button>
        )}
      </div>
      {pending && (
        <p className="rounded-xl bg-ds-primary-soft px-3 py-2 text-xs text-ds-primary-strong">
          You asked to change it to <strong>{pretty(pending.requestedDob)}</strong>. The safety team will review it; until then your saved date stays in place.
        </p>
      )}
      {!pending && last && (
        <p className={`rounded-xl px-3 py-2 text-xs ${last.status === 'APPROVED' ? 'bg-[#eef7f1] text-acacia-700' : 'bg-ds-danger-soft text-ds-danger'}`}>
          {last.status === 'APPROVED' ? 'Your last correction was approved.' : 'Your last correction was not approved.'}{last.note ? ` ${last.note}` : ''}
        </p>
      )}
      {status?.discoveryPausedUntil && (
        <p className="rounded-xl bg-ds-surface-sunken px-3 py-2 text-xs text-ink-soft">
          Your age group changed recently. Finding people, Nearby and new friend requests are paused until {new Date(status.discoveryPausedUntil).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.
        </p>
      )}
      <div className={`grid overflow-hidden transition-all duration-300 ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`} onKeyDown={stopEnter}>
        <div className="min-h-0">
          <div className="grid gap-3 rounded-2xl bg-ds-surface-sunken p-4">
            <label className="grid gap-1 text-xs font-semibold text-ink-soft">
              Correct date of birth
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} max={maxDob()} className="field" data-testid="dob-correction-date" />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-ink-soft">
              Why is the saved date wrong?
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} placeholder="For example: I picked the wrong year when I signed up." className="field" data-testid="dob-correction-reason" />
            </label>
            {error && <p role="alert" className="text-xs text-ds-danger">{error}</p>}
            <button type="button" disabled={busy} onClick={submit} className="h-11 w-fit rounded-full bg-ds-primary px-6 text-sm font-semibold text-ds-primary-ink transition active:scale-[0.98] disabled:opacity-50" data-testid="dob-correction-send">
              {busy ? 'Sending…' : 'Send for review'}
            </button>
            <p className="text-[0.7rem] text-ink-muted">One request at a time. If it moves you to another age group, Nearby is switched off and finding people pauses for 14 days.</p>
          </div>
        </div>
      </div>
      <span className="text-xs font-normal text-ink-muted">{hint}</span>
    </div>
  );
}
