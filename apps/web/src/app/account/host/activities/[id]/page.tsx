'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { STATUS_LABELS } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { FilterTabs } from '@/components/account/RecordCards';
import { API_URL, ApiError, api, getToken } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { Select } from '@/components/ui/Select';
import { venueText } from '@/lib/venueTime';
import { DEFAULT_TIMEZONE, localToUtc, resolveTimeZone, timeZoneDisplayName } from '@enhakkore/shared';

const venueZone = (zone: string | null | undefined) => resolveTimeZone(zone, DEFAULT_TIMEZONE);

interface Person { id: string; name: string; username: string | null; avatarUrl: string | null }
interface Detail {
  activity: { id: string; slug: string; title: string; status: string; scheduleType: string; recurrence: string | null; startsAt: string | null; endsAt: string | null; timezone?: string | null; meetingPoint: string | null; capacity: number | null; spotsTaken: number; verification: string; description: string; summary: string | null; reviewNotes: string | null; joinMode?: string; chatEnabled?: boolean };
  sessions: { id: string; startsAt: string; endsAt: string | null; meetingPoint: string | null; status: string; notice: string | null; capacity: number | null; registered: { id: string; attended: boolean; user: Person }[] }[];
  participants: { id: string; status: string; message: string | null; createdAt: string; checkedInAt: string | null; attendedAt?: string | null; user: Person & { id?: string } }[];
}

/** Activity times on the clock where it happens, with the zone label (the host may be elsewhere). */
const at = (value: string | null, zone?: string | null) => (value ? venueText(value, zone, 'full') : '');
const who = (p: Person) => (p.username ? `@${p.username}` : p.name);
const ACTIONS: Record<string, { action: string; label: string; tone: string; confirm?: string }[]> = {
  DRAFT: [{ action: 'publish', label: 'Publish', tone: 'bg-clay-400 text-acacia-700' }, { action: 'cancel', label: 'Delete draft', tone: 'border border-line', confirm: 'Cancel this draft?' }],
  PUBLISHED: [{ action: 'pause', label: 'Pause', tone: 'border border-line' }, { action: 'complete', label: 'Mark completed', tone: 'border border-line', confirm: 'Mark it as completed? Registration closes.' }, { action: 'unpublish', label: 'Unpublish', tone: 'border border-line' }, { action: 'cancel', label: 'Cancel activity', tone: 'border border-danger text-danger', confirm: 'Cancel the whole activity? Everyone registered is told and passes stop working.' }],
  FULL: [{ action: 'pause', label: 'Pause', tone: 'border border-line' }, { action: 'complete', label: 'Mark completed', tone: 'border border-line' }, { action: 'cancel', label: 'Cancel activity', tone: 'border border-danger text-danger', confirm: 'Cancel the whole activity? Everyone registered is told.' }],
  PAUSED: [{ action: 'resume', label: 'Resume', tone: 'bg-clay-400 text-acacia-700' }, { action: 'cancel', label: 'Cancel activity', tone: 'border border-danger text-danger', confirm: 'Cancel the whole activity? Everyone registered is told.' }],
  PENDING_REVIEW: [{ action: 'cancel', label: 'Withdraw', tone: 'border border-line', confirm: 'Withdraw it from review?' }],
};

/** Manage one hosted activity: status, sessions, participants, announcements, attendance and export. */
export default function ManageActivityPage() {
  const { id } = useParams<{ id: string }>();
  const created = useSearchParams().get('created');
  const { data, error, reload } = useApi<Detail>(`/host/activities/${id}`);
  const [tab, setTab] = useState<'OVERVIEW' | 'SESSIONS' | 'PEOPLE'>('OVERVIEW');
  const [message, setMessage] = useState<string | null>(created ? (created === 'PUBLISHED' ? 'Published — it now appears in Discover and on its own page.' : created === 'DRAFT' ? 'Saved as a draft. Publish it when you are ready.' : 'Sent to the Enhakkore team for a check before it goes live.') : null);
  const [announce, setAnnounce] = useState('');
  const [newDate, setNewDate] = useState('');
  const [editing, setEditing] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      setMessage(ok);
      await reload();
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'That did not work. Try again.');
    }
  };
  const status = async (action: string, confirmText?: string) => {
    if (confirmText && !(await askConfirm(confirmText))) return;
    const reason = action === 'cancel' || action === 'pause' ? (await askText('Message for participants (optional):', '')) ?? undefined : undefined;
    await run(() => api.post(`/host/activities/${id}/status`, { action, reason: reason || undefined }), `Done: ${action}.`);
  };
  const exportCsv = async () => {
    const response = await fetch(`${API_URL}/host/activities/${id}/export`, { headers: { Authorization: `Bearer ${getToken() ?? ''}` } });
    if (!response.ok) return setMessage('Could not export.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `${data?.activity.slug ?? 'activity'}-participants.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!data) return <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Manage activity">{error ? <p className="text-sm text-danger">{error}</p> : <p className="text-sm text-ink-muted">Loading…</p>}</DashboardShell>;
  const a = data.activity;
  const upcoming = data.sessions.filter((s) => new Date(s.startsAt).getTime() > Date.now() - 3 * 3600_000);
  const waiting = data.participants.filter((p) => p.status === 'REQUESTED');

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title={a.title}>
      <p className="-mt-2 mb-3 text-sm"><Link href="/account/host" className="font-semibold text-acacia-700">‹ Host & organise</Link></p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-[#07090f] px-3 py-1 text-xs font-bold text-white">{STATUS_LABELS[a.status] ?? a.status}</span>
        <span className="text-sm text-ink-muted">{a.scheduleType === 'ONE_TIME' ? at(a.startsAt, a.timezone) : a.recurrence ?? a.scheduleType.toLowerCase()} · {a.spotsTaken}{a.capacity ? ` / ${a.capacity}` : ''} participants</span>
      </div>
      {a.reviewNotes && ['PENDING_REVIEW', 'REJECTED'].includes(a.status) && <p className="mt-2 rounded-xl bg-[#fbf6ec] p-3 text-sm">{a.reviewNotes}</p>}
      {message && <p role="status" className="mt-3 rounded-xl bg-sand p-3 text-sm">{message}</p>}

      <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {[
          ['👥', 'Participants', () => setTab('PEOPLE')],
          ['📷', 'Check-in', null, '/account/scanner'],
          ['📣', 'Announce', () => setTab('OVERVIEW')],
          ['✏️', 'Edit', () => { setTab('OVERVIEW'); setEditing(true); }],
          ['🗓️', 'Schedule', () => setTab('SESSIONS')],
          ['⬇️', 'Export', exportCsv],
        ].map(([icon, label, onClick, href]) => {
          const cls = 'flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-white text-xs font-semibold hover:border-clay-400';
          return href ? <Link key={label as string} href={href as string} className={cls}><span className="text-xl" aria-hidden>{icon as string}</span>{label as string}</Link> : <button key={label as string} type="button" onClick={onClick as () => void} className={cls}><span className="text-xl" aria-hidden>{icon as string}</span>{label as string}</button>;
        })}
      </div>

      <div className="mt-5"><FilterTabs value={tab} onChange={setTab} tabs={[{ key: 'OVERVIEW', label: 'Overview' }, { key: 'SESSIONS', label: 'Sessions', count: upcoming.length }, { key: 'PEOPLE', label: 'Participants', count: data.participants.length + data.sessions.reduce((n, s) => n + s.registered.length, 0) }]} /></div>

      {tab === 'OVERVIEW' && (
        <div className="mt-4 grid gap-4">
          <div className="flex flex-wrap gap-2">
            {(ACTIONS[a.status] ?? []).map((item) => <button key={item.action} type="button" onClick={() => status(item.action, item.confirm)} className={`min-h-11 rounded-full px-5 text-sm font-bold ${item.tone}`}>{item.label}</button>)}
            {['PUBLISHED', 'FULL', 'PAUSED', 'COMPLETED', 'CANCELLED'].includes(a.status) && <Link href={`/activities/${a.slug}`} className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm font-semibold">View public page</Link>}
          </div>
          <div className="grid gap-3 rounded-2xl border border-line bg-white p-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-semibold">
              When someone taps Join
              <Select value={a.joinMode ?? 'INSTANT'} onChange={(event) => void run(() => api.patch(`/host/activities/${id}`, { joinMode: event.target.value }), event.target.value === 'INSTANT' ? 'Saved. People who tap Join are in at once.' : 'Saved. You will approve each person.')} className="field">
                <option value="INSTANT">Accept automatically — straight to the group chat</option>
                <option value="APPROVAL">I approve each person first</option>
              </Select>
            </label>
            <label className="flex min-h-11 items-center gap-3 self-end text-sm font-semibold">
              <input type="checkbox" checked={!!a.chatEnabled} onChange={(event) => void run(() => api.patch(`/host/activities/${id}`, { chatEnabled: event.target.checked }), event.target.checked ? 'Group chat is on.' : 'Group chat is off.')} className="h-5 w-5" /> Group chat for participants
            </label>
          </div>
          {editing && (
            <form
              className="grid gap-3 rounded-2xl border border-line bg-white p-4"
              onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const get = (k: string) => String(form.get(k) ?? '').trim();
                void run(() => api.patch(`/host/activities/${id}`, { title: get('title'), summary: get('summary'), description: get('description'), meetingPoint: get('meetingPoint'), capacity: get('capacity') ? Number(get('capacity')) : null, notice: get('notice') || undefined }), 'Saved. Anyone registered was told if the meeting place changed.').then(() => setEditing(false));
              }}
            >
              <label className="grid gap-1 text-sm font-semibold">Title<input name="title" defaultValue={a.title} minLength={4} maxLength={160} className="field" /></label>
              <label className="grid gap-1 text-sm font-semibold">Summary<input name="summary" defaultValue={a.summary ?? ''} maxLength={300} className="field" /></label>
              <label className="grid gap-1 text-sm font-semibold">Description<textarea name="description" defaultValue={a.description} minLength={20} rows={4} className="field" /></label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm font-semibold">Meeting place<input name="meetingPoint" defaultValue={a.meetingPoint ?? ''} maxLength={200} className="field" /></label>
                <label className="grid gap-1 text-sm font-semibold">Capacity<input name="capacity" type="number" min={1} defaultValue={a.capacity ?? ''} className="field" /></label>
              </div>
              <label className="grid gap-1 text-sm font-semibold">Note to participants if the place changes (optional)<input name="notice" maxLength={500} className="field" /></label>
              <div className="flex gap-2"><button className="min-h-11 rounded-full bg-clay-400 px-5 text-sm font-bold text-acacia-700">Save changes</button><button type="button" onClick={() => setEditing(false)} className="min-h-11 rounded-full border border-line px-5 text-sm">Close</button></div>
            </form>
          )}
          <form
            className="grid gap-2 rounded-2xl border border-line bg-white p-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (announce.trim().length < 3) return;
              void run(async () => {
                const result = await api.post<{ sentTo: number }>(`/host/activities/${id}/announce`, { message: announce });
                setAnnounce('');
                setMessage(`Announcement sent to ${result.sentTo} ${result.sentTo === 1 ? 'person' : 'people'} (in-app; push where they allow it).`);
              }, 'Announcement sent.');
            }}
          >
            <label className="text-sm font-semibold" htmlFor="announce">Announcement to participants</label>
            <textarea id="announce" value={announce} onChange={(e) => setAnnounce(e.target.value)} maxLength={1000} rows={2} className="field" placeholder="Meet 10 minutes early — we start on time." />
            <button disabled={announce.trim().length < 3} className="min-h-11 justify-self-start rounded-full bg-acacia-600 px-5 text-sm font-bold text-white disabled:opacity-50">Send announcement</button>
          </form>
          {waiting.length > 0 && <p className="text-sm"><button type="button" onClick={() => setTab('PEOPLE')} className="font-semibold text-acacia-700 underline">{waiting.length} {waiting.length === 1 ? 'person is' : 'people are'} waiting for your answer</button></p>}
        </div>
      )}

      {tab === 'SESSIONS' && (
        <div className="mt-4 grid gap-3">
          {a.scheduleType === 'ONE_TIME' && data.sessions.length === 0 && <p className="text-sm text-ink-muted">One-time activity on {at(a.startsAt, a.timezone)}. Add a date below to turn it into a series.</p>}
          {a.scheduleType === 'ONGOING' && data.sessions.length === 0 && <p className="text-sm text-ink-muted">Ongoing — no fixed dates. Add a date if you want people to register for a specific meeting.</p>}
          <ul className="grid gap-2">
            {data.sessions.map((s) => (
              <li key={s.id} className={`rounded-2xl border bg-white p-3 ${s.status === 'CANCELLED' ? 'border-danger/40 opacity-70' : 'border-line'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><span className="block font-semibold">{at(s.startsAt, a.timezone)}</span><span className="text-xs text-ink-muted">{s.meetingPoint ?? a.meetingPoint ?? ''} · {s.registered.length}{s.capacity ? ` / ${s.capacity}` : ''} registered · {s.registered.filter((r) => r.attended).length} attended</span></span>
                  <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-bold ${s.status === 'CANCELLED' ? 'bg-[#b42318] text-[#0b0d14]' : s.status === 'CHANGED' ? 'bg-[#d4b07a] text-[#07090f]' : 'bg-sand'}`}>{s.status === 'SCHEDULED' ? 'Scheduled' : s.status === 'CHANGED' ? 'Changed' : s.status === 'CANCELLED' ? 'Cancelled' : 'Completed'}</span>
                </div>
                {s.notice && <p className="mt-1 text-xs text-ink-muted">{s.notice}</p>}
                {s.status !== 'CANCELLED' && new Date(s.startsAt).getTime() > Date.now() && (
                  <button type="button" className="mt-2 min-h-10 text-sm font-semibold text-danger" onClick={async () => { const note = (await askText('Cancel only this date. Message for the people registered (optional):', '')); if (note === null) return; void run(() => api.patch(`/host/activities/${id}/sessions/${s.id}`, { cancel: true, notice: note || undefined }), 'That date is cancelled. The other dates go ahead, and the people registered were told.'); }}>Cancel this date only</button>
                )}
              </li>
            ))}
          </ul>
          {!['CANCELLED', 'COMPLETED'].includes(a.status) && (
            <form className="flex flex-wrap items-end gap-2 rounded-2xl border border-line bg-white p-3" onSubmit={(event) => { event.preventDefault(); if (!newDate) return; void run(() => api.post(`/host/activities/${id}/sessions`, { startsAt: localToUtc(newDate, venueZone(a.timezone))?.toISOString() ?? '' }), 'Date added.').then(() => setNewDate('')); }}>
              <label className="grid gap-1 text-sm font-semibold">Add a date <span className="text-xs font-normal text-ink-muted">(time at the venue · {timeZoneDisplayName(venueZone(a.timezone))})</span><input type="datetime-local" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="field" /></label>
              <button className="min-h-11 rounded-full bg-acacia-600 px-5 text-sm font-bold text-white">Add</button>
            </form>
          )}
        </div>
      )}

      {tab === 'PEOPLE' && (
        <div className="mt-4 grid gap-5">
          <section>
            <h3 className="text-sm font-bold uppercase tracking-wider text-ink-muted">Requests and participants</h3>
            {data.participants.length === 0 ? <p className="mt-2 text-sm text-ink-muted">No one has asked to join yet.</p> : (
              <ul className="mt-2 grid gap-2">
                {data.participants.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-white p-3">
                    <span className="min-w-0"><span className="block font-semibold">{who(p.user)}</span><span className="text-xs text-ink-muted">{p.status.toLowerCase()}{p.checkedInAt ? ' · checked in' : p.attendedAt ? ' · attended' : ''}{p.message ? ` · “${p.message}”` : ''}</span></span>
                    {p.status === 'APPROVED' && !p.checkedInAt && p.user.id && (
                      // Confirmed attendance is what shows "Attended" on this person's recaps.
                      <button type="button" data-testid="mark-attended" className={`min-h-10 rounded-full px-4 text-sm font-semibold ${p.attendedAt ? 'bg-[#eaf5ef] text-[#1a6340]' : 'border border-line'}`} onClick={() => run(() => api.post(`/recaps/attendance/${id}`, { userId: p.user.id, attended: !p.attendedAt }), p.attendedAt ? 'Attendance removed.' : `${who(p.user)} marked as attended.`)}>{p.attendedAt ? '✓ Attended' : 'Mark attended'}</button>
                    )}
                    {(p.status === 'REQUESTED' || p.status === 'WAITLIST') && (
                      <span className="flex gap-2">
                        <button type="button" className="min-h-10 rounded-full bg-[#217a4d] px-4 text-sm font-bold text-white" onClick={() => run(() => api.post(`/community/hosting/participants/${p.id}`, { status: 'APPROVED' }), `${who(p.user)} approved.`)}>Approve</button>
                        {p.status === 'REQUESTED' && <button type="button" className="min-h-10 rounded-full border border-line px-4 text-sm" onClick={() => run(() => api.post(`/community/hosting/participants/${p.id}`, { status: 'WAITLIST' }), 'Moved to the waitlist.')}>Waitlist</button>}
                        <button type="button" className="min-h-10 rounded-full border border-line px-4 text-sm" onClick={() => run(() => api.post(`/community/hosting/participants/${p.id}`, { status: 'DECLINED' }), 'Declined.')}>Decline</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {data.sessions.some((s) => s.registered.length > 0) && (
            <section>
              <h3 className="text-sm font-bold uppercase tracking-wider text-ink-muted">Registered per date — attendance</h3>
              {data.sessions.filter((s) => s.registered.length > 0).map((s) => (
                <div key={s.id} className="mt-2 rounded-2xl border border-line bg-white p-3">
                  <p className="text-sm font-semibold">{at(s.startsAt, a.timezone)}</p>
                  <ul className="mt-1 grid gap-1">
                    {s.registered.map((r) => (
                      <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                        <span>{who(r.user)}</span>
                        {r.attended ? <span className="text-xs font-bold text-[#217a4d]">✓ Attended</span> : <button type="button" className="min-h-9 rounded-full border border-line px-3 text-xs font-semibold" onClick={() => run(() => api.post(`/host/activities/${id}/attendance`, { registrationId: r.id }), `${who(r.user)} checked in.`)}>Check in</button>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </DashboardShell>
  );
}
