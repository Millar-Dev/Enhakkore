'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { resourceByKey, type FieldDef } from '@enhakkore/shared';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ResourceForm } from '@/components/admin/ResourceForm';
import { Field, LookupProvider } from '@/components/admin/Fields';
import { ApiError, api } from '@/lib/api';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * One composer for everything the team publishes. Pick a content type and
 * only its fields appear; every type saves through the same server routes,
 * permissions and audit trail as its own editor. Each draft carries one
 * publish key, so a double tap or a retry never creates a second copy.
 */

type Kind = 'showcase' | 'visit' | 'activity' | 'event' | 'announcement' | 'post' | 'impact' | 'travel' | 'predictions';

const KINDS: { key: Kind; label: string; icon: string; body: string; permission: string }[] = [
  { key: 'showcase', label: 'Experience / Business Showcase', icon: '🏨', body: 'A restaurant, stay, venue or attraction for Experiences.', permission: 'places.create' },
  { key: 'visit', label: 'Visit / Vlog', icon: '🎬', body: 'Add an Enhakkore visit or video to a place already listed.', permission: 'places.edit' },
  { key: 'activity', label: 'Activity', icon: '🏃', body: 'Something people join — appears in Explore → Activities.', permission: 'activities.create' },
  { key: 'event', label: 'Event', icon: '🎟️', body: 'An organised event — appears in Explore → Events.', permission: 'events.create' },
  { key: 'announcement', label: 'Community Announcement', icon: '📣', body: 'Notifies every member and appears in the community chat.', permission: 'communities.edit' },
  { key: 'post', label: 'Community Post', icon: '💬', body: 'A post from the team in a community chat, with photos.', permission: 'communities.edit' },
  { key: 'impact', label: 'Impact / WSC Update', icon: '💛', body: 'An Impact project or WSC update.', permission: 'impact.create' },
  { key: 'travel', label: 'Travel Update', icon: '✈️', body: 'A trip for the Travel tab.', permission: 'trips.create' },
  { key: 'predictions', label: 'Predictions', icon: '🎯', body: 'Bet slips and tips, with the existing Predictions rules.', permission: 'predictions.view' },
];

/** The fields that matter for a business showcase — no booking, no map pins. */
const SHOWCASE_FIELDS = ['name', 'categoryId', 'summary', 'description', 'countryId', 'cityId', 'area', 'address', 'openingHours', 'priceRange', 'menu', 'menuUrl', 'phone', 'whatsapp', 'email', 'website', 'socials', 'coverImage', 'gallery', 'videos', 'visitedAt', 'visitNotes', 'infoSource', 'imageCredit', 'sponsored', 'featured', 'status'];

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');

export default function PublishPage() {
  const { user } = useSession();
  const [kind, setKind] = useState<Kind | null>(null);
  // A new key for every new draft (and every time the type changes).
  const key = useMemo(() => newKey(), [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const allowed = KINDS.filter((k) => can(user, k.permission));

  return (
    <AdminShell title="Publish content" team>
      <Panel title="What are you publishing?">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3" data-testid="publish-types">
          {allowed.map((k) => (
            <button key={k.key} type="button" data-testid={`publish-type-${k.key}`} onClick={() => setKind(k.key)} aria-pressed={kind === k.key} className={`rounded-xl border p-3 text-left ${kind === k.key ? 'border-[#111521] bg-[#111521] text-white' : 'border-line bg-white hover:border-[#a87d45]'}`}>
              <span className="text-lg" aria-hidden>{k.icon}</span>
              <span className="mt-1 block text-sm font-bold leading-tight">{k.label}</span>
              <span className={`mt-0.5 block text-xs ${kind === k.key ? 'text-white/75' : 'text-ink-muted'}`}>{k.body}</span>
            </button>
          ))}
        </div>
        {allowed.length === 0 && <p className="text-sm text-ink-muted">Your role cannot publish content. Ask a Super Admin for access.</p>}
      </Panel>

      <div className="mt-5" key={`${kind}-${key}`}>
        {kind === 'showcase' && <ResourceForm resource={resourceByKey('places')!} only={SHOWCASE_FIELDS} preset={{ bookingMode: 'NONE' }} publishKey={key} />}
        {kind === 'activity' && <ResourceForm resource={resourceByKey('activities')!} publishKey={key} />}
        {kind === 'event' && <ResourceForm resource={resourceByKey('events')!} publishKey={key} />}
        {kind === 'impact' && <ResourceForm resource={resourceByKey('impact')!} publishKey={key} />}
        {kind === 'travel' && <ResourceForm resource={resourceByKey('trips')!} publishKey={key} />}
        {kind === 'visit' && <VisitComposer />}
        {(kind === 'announcement' || kind === 'post') && <CommunityComposer kind={kind} publishKey={key} />}
        {kind === 'predictions' && (
          <Panel title="Predictions">
            <p className="text-sm text-ink-soft">Predictions keep their own publishing rules (slip builder, expiry, settlement and second approval).</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href="/admin/predictions" className={btn.gold} data-testid="publish-predictions">Open Manage Predictions</Link>
            </div>
          </Panel>
        )}
      </div>
    </AdminShell>
  );
}

/** Search a list in the control centre (places or communities) and pick one. */
function SearchPick({ resource, label, onPick, picked }: { resource: 'places' | 'communities'; label: string; onPick: (row: any) => void; picked: any }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => {
    const t = setTimeout(() => {
      void api.get<{ items: any[] }>(`/cc/r/${resource}?${new URLSearchParams({ q, pageSize: '12' })}`).then((r) => setRows(r.items)).catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, resource]);
  if (picked) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white p-3">
        <p className="min-w-0 truncate text-sm font-bold">{picked.name ?? picked.title}</p>
        <button type="button" className={btn.secondary} onClick={() => onPick(null)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label}`} data-testid={`pick-${resource}`} />
      <ul className="mt-2 max-h-64 divide-y divide-line overflow-auto rounded-xl border border-line bg-white">
        {rows.map((r) => (
          <li key={r.id}><button type="button" className="w-full px-3 py-2.5 text-left text-sm hover:bg-sand" onClick={() => onPick(r)}>{r.name ?? r.title}<span className="ml-2 text-xs text-ink-muted">{r.status}</span></button></li>
        ))}
        {rows.length === 0 && <li className="px-3 py-2.5 text-sm text-ink-muted">Nothing found.</li>}
      </ul>
    </div>
  );
}

const VIDEO: FieldDef = { name: 'url', label: 'Video (upload or link)', type: 'video', required: true };
const POSTER: FieldDef = { name: 'poster', label: 'Thumbnail (optional)', type: 'image' };

/** Adds a visit and/or a video to a place that is already listed — never a second business record. */
function VisitComposer() {
  const [place, setPlace] = useState<any>(null);
  const [form, setForm] = useState<Record<string, any>>({ url: '', title: '', poster: '', addedAt: new Date().toISOString().slice(0, 10), visited: true, visitedAt: new Date().toISOString().slice(0, 10), visitNotes: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    if (!place || busy || done) return;
    setBusy(true); setMsg(null);
    try {
      const current = await api.get<{ values: Record<string, any> }>(`/cc/r/places/${place.id}`);
      const videos: any[] = Array.isArray(current.values.videos) ? current.values.videos : [];
      const patch: Record<string, any> = {};
      if (form.url && !videos.some((v) => v.url === form.url)) patch.videos = [{ url: form.url, title: form.title || undefined, poster: form.poster || undefined, addedAt: form.addedAt }, ...videos];
      if (form.visited) { patch.visitedAt = form.visitedAt; if (form.visitNotes.trim()) patch.visitNotes = form.visitNotes.trim(); }
      if (Object.keys(patch).length === 0) { setMsg({ ok: false, text: 'Add a video or a visit first.' }); return; }
      await api.patch(`/cc/r/places/${place.id}`, { values: patch });
      setDone(true);
      setMsg({ ok: true, text: 'Saved to the place.' });
    } catch (caught) {
      setMsg({ ok: false, text: caught instanceof ApiError ? caught.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <LookupProvider>
      <div className="grid gap-5">
        <Panel title="1. Which place?"><SearchPick resource="places" label="listed places" picked={place} onPick={setPlace} /></Panel>
        {place && (
          <>
            <Panel title="2. Video">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field field={VIDEO} value={form.url} onChange={(v) => set('url', v)} siblings={form} errors={{}} path="url" />
                <label className="grid gap-1 text-sm font-semibold">Title<input className="field" value={form.title} maxLength={160} onChange={(e) => set('title', e.target.value)} /></label>
                <Field field={POSTER} value={form.poster} onChange={(v) => set('poster', v)} siblings={form} errors={{}} path="poster" />
                <label className="grid gap-1 text-sm font-semibold">Published on<input type="date" className="field" value={form.addedAt} onChange={(e) => set('addedAt', e.target.value)} /></label>
              </div>
            </Panel>
            <Panel title="3. Our visit">
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.visited} onChange={(e) => set('visited', e.target.checked)} /> The Enhakkore team genuinely visited this place</label>
              {form.visited && (
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-semibold">Visited on<input type="date" className="field" value={form.visitedAt} onChange={(e) => set('visitedAt', e.target.value)} /></label>
                  <label className="grid gap-1 text-sm font-semibold sm:col-span-2">What we found<textarea className="field min-h-28" maxLength={6000} value={form.visitNotes} onChange={(e) => set('visitNotes', e.target.value)} /></label>
                </div>
              )}
            </Panel>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btn.gold} disabled={busy || done} onClick={submit} data-testid="visit-save">{busy ? 'Saving…' : done ? 'Saved' : 'Save to place'}</button>
              {done && <Link className={btn.secondary} href={`/experiences/places/${place.slug}?tab=visit`} target="_blank">View on the website ↗</Link>}
              {msg && <span className={`text-sm font-semibold ${msg.ok ? 'text-safari-700' : 'text-danger'}`}>{msg.text}</span>}
            </div>
          </>
        )}
      </div>
    </LookupProvider>
  );
}

const PHOTOS: FieldDef = { name: 'attachments', label: 'Photos or videos (optional)', type: 'gallery' };

/** Announcement (notifies members) or post (in the chat), sent once per draft. */
function CommunityComposer({ kind, publishKey }: { kind: 'announcement' | 'post'; publishKey: string }) {
  const [community, setCommunity] = useState<any>(null);
  const [form, setForm] = useState<Record<string, any>>({ title: '', body: '', attachments: [] });
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const ready = community && form.body.trim().length >= (kind === 'announcement' ? 3 : 1) && (kind === 'post' || form.title.trim().length >= 3);

  const submit = async () => {
    if (!ready || busy || done) return;
    setBusy(true); setMsg(null);
    try {
      if (kind === 'announcement') await api.post(`/cc/communities/${community.id}/announcements`, { title: form.title.trim(), body: form.body.trim(), publishKey });
      else await api.post(`/cc/communities/${community.id}/posts`, { body: form.body.trim(), attachments: form.attachments, publishKey });
      setDone(true);
      setMsg({ ok: true, text: kind === 'announcement' ? 'Announced. Members were notified.' : 'Posted in the community chat.' });
    } catch (caught) {
      setMsg({ ok: false, text: caught instanceof ApiError ? caught.message : 'Could not send.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <LookupProvider>
      <div className="grid gap-5">
        <Panel title="1. Which community?"><SearchPick resource="communities" label="communities" picked={community} onPick={setCommunity} /></Panel>
        {community && (
          <Panel title={kind === 'announcement' ? '2. Announcement' : '2. Post'}>
            <div className="grid gap-4">
              {kind === 'announcement' && <label className="grid gap-1 text-sm font-semibold">Title<input className="field" value={form.title} maxLength={160} onChange={(e) => set('title', e.target.value)} data-testid="community-title" /></label>}
              <label className="grid gap-1 text-sm font-semibold">Message<textarea className="field min-h-32" value={form.body} maxLength={4000} onChange={(e) => set('body', e.target.value)} data-testid="community-body" /></label>
              {kind === 'post' && <Field field={PHOTOS} value={form.attachments} onChange={(v) => set('attachments', v)} siblings={form} errors={{}} path="attachments" />}
            </div>
            {preview && (
              <div className="mt-4 rounded-xl border border-line bg-sand p-4 text-sm">
                <p className="text-xs font-bold uppercase tracking-wide text-ink-muted">Preview · {community.name}</p>
                {kind === 'announcement' ? <p className="mt-1 whitespace-pre-wrap">📣 <strong>{form.title}</strong>{'\n'}{form.body}</p> : <p className="mt-1 whitespace-pre-wrap">{form.body}</p>}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" className={btn.secondary} onClick={() => setPreview((p) => !p)}>{preview ? 'Hide preview' : 'Preview'}</button>
              <button type="button" className={btn.gold} disabled={!ready || busy || done} onClick={submit} data-testid="community-send">{busy ? 'Sending…' : done ? 'Sent' : kind === 'announcement' ? 'Publish announcement' : 'Publish post'}</button>
              {msg && <span className={`text-sm font-semibold ${msg.ok ? 'text-safari-700' : 'text-danger'}`}>{msg.text}</span>}
            </div>
          </Panel>
        )}
      </div>
    </LookupProvider>
  );
}
