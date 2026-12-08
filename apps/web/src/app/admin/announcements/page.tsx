'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import { useEffect, useState } from 'react';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { Select } from '@/components/ui/Select';

interface Row { id: string; title: string; body: string; link: string | null; type: string; audienceLabel: string | null; status: string; recipients: number; inApp: number; opened: number; createdAt: string }
interface Template { name: string; title: string; body: string; type: string }
interface Data { items: Row[]; push: { subscriptions: number; notRecentlyConfirmed: number }; templates: Template[]; channels: Record<string, boolean> }

const TYPES = [['ANNOUNCEMENT', 'Announcement'], ['IMPACT_UPDATE', 'Impact update'], ['SYSTEM_ALERT', 'System / security notice'], ['COMMUNITY_ANNOUNCEMENT', 'Community news'], ['EVENT_CHANGE', 'Event change'], ['TRIP_UPDATE', 'Trip update (booked travellers)'], ['ACTIVITY_UPDATE', 'Activity update'], ['EVENT_REMINDER', 'Event reminder'], ['TRAVEL_UPDATE', 'New trip / travel news'], ['PREDICTION_UPDATE', 'Predictions update']];
const AUDIENCES = [['ALL', 'All members'], ['COUNTRY', 'Members in a country'], ['CITY', 'Members in a city'], ['COMMUNITY', 'Members of a community or group (slug)'], ['ACTIVITY', 'Participants of an activity (slug)'], ['TRIP_DEPARTURE', 'Travellers on a departure (departure id)'], ['STAFF', 'The team only']];

/** Announcements: write once, choose who gets it, see how many received and opened it in the app. */
export default function AnnouncementsPage() {
  const { data, reload } = useApi<Data>('/cc/announcements');
  const [form, setForm] = useState({ title: '', body: '', link: '', type: 'ANNOUNCEMENT', kind: 'ALL', value: '' });
  const [reach, setReach] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const audience = { kind: form.kind, value: form.value || undefined };

  useEffect(() => {
    setReach(null);
    if (form.kind !== 'ALL' && form.kind !== 'STAFF' && !form.value) return;
    const timer = window.setTimeout(() => {
      api.post<{ recipients: number; label: string }>('/cc/announcements/preview', { audience }).then((r) => setReach(`${r.label}: ${r.recipients} ${r.recipients === 1 ? 'member' : 'members'}`)).catch((e) => setReach(e instanceof ApiError ? e.message : null));
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.kind, form.value]);

  const send = async () => {
    if (!(await askConfirm(`Send “${form.title}” to ${reach ?? 'this audience'}? Members get it in their notifications straight away.`))) return;
    setBusy(true);
    try {
      const result = await api.post<{ recipients: number }>('/cc/announcements', { title: form.title, body: form.body, link: form.link, type: form.type, audience });
      setMessage(`Sent to ${result.recipients} members' inboxes. Push goes to those who allowed it.`);
      setForm((f) => ({ ...f, title: '', body: '', link: '' }));
      await reload();
    } catch (caught) {
      setMessage(caught instanceof ApiError ? caught.message : 'Could not send.');
    } finally {
      setBusy(false);
    }
  };
  const saveTemplate = async () => {
    const name = (await askText('Template name'));
    if (!name || !data) return;
    await api.put('/cc/announcements/templates', [...data.templates.filter((t) => t.name !== name), { name, title: form.title, body: form.body, type: form.type }]).then(() => setMessage('Template saved.')).catch((e) => setMessage(e instanceof ApiError ? e.message : 'Could not save.'));
    await reload();
  };

  return (
    <AdminShell title="Announcements" permission="homepage.view">
      {data && (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <Panel><p className="text-xs text-ink-muted">Channels</p><p className="mt-1 text-sm">In-app ✓ · Push ✓{data.channels.email ? ' · Email ✓' : ''}{data.channels.whatsapp ? ' · WhatsApp (team) ✓' : ''}</p><p className="mt-1 text-xs text-ink-muted">SMS and WhatsApp to members are not connected.</p></Panel>
          <Panel><p className="text-xs text-ink-muted">Push devices</p><p className="mt-1 text-2xl font-bold">{data.push.subscriptions}</p><p className="text-xs text-ink-muted">{data.push.notRecentlyConfirmed} not confirmed by the push service in 30 days</p></Panel>
          <Panel><p className="text-xs text-ink-muted">Sent (last 50)</p><p className="mt-1 text-2xl font-bold">{data.items.reduce((n, r) => n + r.inApp, 0)}</p><p className="text-xs text-ink-muted">in-app notifications created</p></Panel>
        </div>
      )}
      <Panel>
        <h2 className="font-bold">New announcement</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="grid gap-1 text-sm font-semibold">Title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={120} className="field" /></label>
          <label className="grid gap-1 text-sm font-semibold">Category<Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="field">{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></label>
          <label className="grid gap-1 text-sm font-semibold md:col-span-2">Message<textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} maxLength={1000} rows={3} className="field" /></label>
          <label className="grid gap-1 text-sm font-semibold">Opens (link inside the site, optional)<input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="/travel/arusha-trip" className="field" /></label>
          <label className="grid gap-1 text-sm font-semibold">Audience<Select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, value: '' })} className="field">{AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></label>
          {form.kind !== 'ALL' && form.kind !== 'STAFF' && <label className="grid gap-1 text-sm font-semibold">{AUDIENCES.find(([v]) => v === form.kind)?.[1]}<input value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} className="field" /></label>}
        </div>
        {reach && <p className="mt-2 text-sm text-ink-soft">Reaches {reach}</p>}
        {message && <p role="status" className="mt-2 rounded-xl bg-sand p-3 text-sm">{message}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy || form.title.trim().length < 3 || form.body.trim().length < 3} onClick={send} className={btn.primary}>{busy ? 'Sending…' : 'Send announcement'}</button>
          <button type="button" disabled={form.title.trim().length < 3 || form.body.trim().length < 3} onClick={saveTemplate} className={btn.secondary}>Save as template</button>
          {data?.templates.map((t) => <button key={t.name} type="button" onClick={() => setForm({ ...form, title: t.title, body: t.body, type: t.type })} className="chip">{t.name}</button>)}
        </div>
      </Panel>
      <Panel className="mt-4 !p-0">
        {!data ? <p className="p-5 text-sm text-ink-muted">Loading…</p> : data.items.length === 0 ? <p className="p-5 text-sm text-ink-muted">No announcements yet.</p> : (
          <ul className="divide-y divide-line text-sm">
            {data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <span className="min-w-0">
                  <span className="font-semibold">{row.title}</span>{row.status === 'WITHDRAWN' && <span className="ml-2 rounded-full bg-danger-soft px-2 text-xs text-danger">Withdrawn</span>}
                  <span className="block text-xs text-ink-muted">{row.audienceLabel} · {new Date(row.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {row.inApp} in inboxes · {row.opened} opened</span>
                </span>
                {row.status !== 'WITHDRAWN' && <button type="button" className={btn.secondary} onClick={async () => { if (!(await askConfirm('Withdraw it from every inbox? A push already shown on a phone cannot be recalled.'))) return; await api.post(`/cc/announcements/${row.id}/withdraw`).catch(() => undefined); await reload(); }}>Withdraw</button>}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <p className="mt-3 text-xs text-ink-muted">“In inboxes” and “opened” are counts of real notifications. Push is sent only to members who allowed it and have that type switched on; members in quiet hours get it silently in the app.</p>
    </AdminShell>
  );
}
