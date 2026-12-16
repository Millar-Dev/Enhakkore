'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { BackLink } from '@/components/ui/BackLink';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { COUNTRIES } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { AREA, FIELD, L, PhotoPicker } from './XpForms';
import { PRIMARY, SECONDARY, SUB_ICON } from './XpUI';
import { Select } from '@/components/ui/Select';

/* ------------------------------------------------------------------ */
/* Create                                                               */
/* ------------------------------------------------------------------ */

/** Publish a Social & Nightlife experience: live at once, no approval wait. Up to three photos. */
export function NewGathering({ categories }: { categories: { id: string; name: string }[] }) {
  const { status, user } = useSession();
  const router = useRouter();
  const [form, setForm] = useState({ title: '', description: '', categoryId: categories[0]?.id ?? '', startsAt: '', endsAt: '', countryCode: 'TZ', city: user?.city ?? '', area: '', address: '', capacity: '', entryRequirements: '', ageRestriction: '18+', visibility: 'PUBLIC', chatEnabled: true });
  const [photos, setPhotos] = useState<string[]>([]);
  const [cover, setCover] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (status === 'anonymous') router.replace('/signin?next=/experiences/nightlife/new');
  }, [status, router]);
  if (status !== 'authenticated') return <p className="p-6 text-center text-sm text-ds-ink-muted">Checking your account…</p>;
  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <form className="space-y-5" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try {
        const r = await api.post<{ href: string }>('/community/xp/gatherings', {
          ...form, startsAt: new Date(form.startsAt).toISOString(), endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : undefined,
          capacity: form.capacity ? Number(form.capacity) : undefined, address: form.address || undefined, entryRequirements: form.entryRequirements || undefined,
          photos, coverIndex: cover,
        });
        router.push(r.href);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not publish.');
        setBusy(false);
      }
    }}>
      <div><p className="mb-1 text-sm font-semibold">Photos</p><PhotoPicker value={photos} onChange={setPhotos} cover={cover} onCover={setCover} max={3} /></div>
      <L label="Category"><Select required value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)} className={FIELD}>{categories.map((c) => <option key={c.id} value={c.id}>{SUB_ICON[c.name] ?? '✨'} {c.name}</option>)}</Select></L>
      <L label="Name"><input required minLength={3} maxLength={100} value={form.title} onChange={(e) => set('title', e.target.value)} className={FIELD} placeholder="e.g. The Move – House Party" /></L>
      <L label="Description"><textarea required minLength={10} maxLength={4000} rows={4} value={form.description} onChange={(e) => set('description', e.target.value)} className={AREA} placeholder="A chill house party with good music, great people and the right vibes." /></L>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Starts"><input required type="datetime-local" value={form.startsAt} onChange={(e) => set('startsAt', e.target.value)} className={FIELD} /></L>
        <L label="Ends (optional)"><input type="datetime-local" value={form.endsAt} onChange={(e) => set('endsAt', e.target.value)} className={FIELD} /></L>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Country"><Select value={form.countryCode} onChange={(e) => set('countryCode', e.target.value)} className={FIELD}>{COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></L>
        <L label="City"><input required minLength={2} maxLength={80} value={form.city} onChange={(e) => set('city', e.target.value)} className={FIELD} placeholder="e.g. Dar es Salaam" /></L>
      </div>
      <L label="Venue or area" hint="Shown to everyone."><input required minLength={2} maxLength={160} value={form.area} onChange={(e) => set('area', e.target.value)} className={FIELD} placeholder="e.g. Masaki" /></L>
      <L label="Exact address (optional)" hint={form.visibility === 'PRIVATE' ? 'Private: only guests you approve will see it.' : 'Shown on the page.'}><input maxLength={300} value={form.address} onChange={(e) => set('address', e.target.value)} className={FIELD} /></L>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">Who can see it</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {[
            { v: 'PUBLIC', t: 'Public', b: 'Listed in Social & Nightlife' },
            { v: 'UNLISTED', t: 'Link only', b: 'Anyone with the link' },
            { v: 'PRIVATE', t: 'Invitation only', b: 'You approve guests' },
          ].map((o) => (
            <label key={o.v} className={`flex cursor-pointer flex-col rounded-xl border-2 p-3 text-sm ${form.visibility === o.v ? 'border-ds-primary bg-ds-primary-soft' : 'border-ds-line'}`}>
              <input type="radio" name="visibility" value={o.v} checked={form.visibility === o.v} onChange={() => set('visibility', o.v)} className="sr-only" />
              <span className="font-bold">{o.t}</span><span className="text-xs text-ds-ink-muted">{o.b}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Maximum guests (optional)"><input type="number" min={2} max={100000} value={form.capacity} onChange={(e) => set('capacity', e.target.value)} className={FIELD} /></L>
        <L label="Age"><Select value={form.ageRestriction} onChange={(e) => set('ageRestriction', e.target.value)} className={FIELD}><option value="">All ages</option><option value="16+">16+</option><option value="18+">18+</option><option value="21+">21+</option></Select></L>
      </div>
      <L label="Entry requirements (optional)"><input maxLength={500} value={form.entryRequirements} onChange={(e) => set('entryRequirements', e.target.value)} className={FIELD} placeholder="e.g. Dress code: all white · Bring your ID" /></L>
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={form.chatEnabled} onChange={(e) => set('chatEnabled', e.target.checked)} className="h-5 w-5" /> Guest chat (opens in Chats for people who are Going)</label>
      {error && <p className="text-sm font-semibold text-ds-danger">{error}</p>}
      <button disabled={busy || !photos.length} className={`${PRIMARY} w-full`}>{busy ? 'Publishing…' : photos.length ? 'Publish now' : 'Add a photo to publish'}</button>
      <p className="text-xs text-ds-ink-muted">Published straight away. Listings that break the <Link href="/legal/community" className="underline">community guidelines</Link> are hidden by moderators.</p>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Invitation page                                                      */
/* ------------------------------------------------------------------ */

interface Gathering {
  gathering: { id: string; slug: string; title: string; description: string; category: string | null; startsAt: string; endsAt: string | null; area: string | null; city: string | null; country: string | null; address: string | null; addressHidden: boolean; capacity: number | null; entryRequirements: string | null; ageRestriction: string | null; visibility: string; photos: string[]; cover: string | null; chatEnabled: boolean; status: string; host: { id: string; name: string; username: string | null; avatarUrl: string | null }; shareCode: string | null };
  counts: { going: number; maybe: number; notGoing: number; requested?: number; waitlist: number };
  guests: { id: string; name: string; username: string | null; avatarUrl: string | null }[];
  updates: { id: string; body: string; createdAt: string }[];
  viewer: { rsvp: string | null; notify: boolean; isHost: boolean; isStaff: boolean; chatId: string | null } | null;
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' });
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });

function icsFor(g: Gathering['gathering']) {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const start = new Date(g.startsAt);
  const end = g.endsAt ? new Date(g.endsAt) : new Date(start.getTime() + 4 * 3600_000);
  const esc = (s: string) => s.replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Enhakkore//Experiences//EN', 'BEGIN:VEVENT', `UID:${g.id}@enhakkore`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${esc(g.title)}`, `LOCATION:${esc([g.address, g.area, g.city].filter(Boolean).join(', '))}`, `URL:${window.location.href}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}

const Avatar = ({ p, size = 36 }: { p: { name: string; avatarUrl: string | null }; size?: number }) =>
  p.avatarUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.avatarUrl} alt="" width={size} height={size} className="rounded-full object-cover ring-2 ring-white" style={{ width: size, height: size }} />
  ) : (
    <span className="inline-flex items-center justify-center rounded-full bg-gradient-to-br from-[#e3c891] to-[#b38a52] text-xs font-bold text-white ring-2 ring-white" style={{ width: size, height: size }}>{p.name.slice(0, 1).toUpperCase()}</span>
  );

/**
 * The invitation: the cover photo fills the screen behind a soft gradient,
 * with the title, date, place and host on top, then Going / Maybe / Can't go.
 * Once in: Event, Chat (when the host switched it on), Guests and Updates.
 * Chat opens the existing Messages conversation; nothing separate.
 */
export function GatheringView({ slug, code, initial }: { slug: string; code?: string; initial: Gathering | null }) {
  const { status } = useSession();
  const router = useRouter();
  const [data, setData] = useState<Gathering | null>(initial);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [tab, setTab] = useState<'event' | 'guests' | 'updates'>('event');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setData(await api.get<Gathering>(`/public/xp/gatherings/${slug}${code ? `?code=${encodeURIComponent(code)}` : ''}`));
    } catch {
      if (!initial) setMissing(true);
    }
  }, [slug, code, initial]);
  useEffect(() => {
    if (status !== 'loading') void load();
  }, [status, load]);

  if (missing) return <div className="mx-auto max-w-md p-10 text-center"><p className="text-lg font-bold">This experience is not available</p><p className="mt-1 text-sm text-ds-ink-muted">It may be private (ask the host for the link) or it was removed.</p><Link href="/experiences/nightlife" className={`${PRIMARY} mt-4`}>Social & Nightlife</Link></div>;
  if (!data) return <div className="h-[80svh] animate-pulse bg-ds-ground" aria-busy="true" />;
  const g = data.gathering;
  const v = data.viewer;
  const past = new Date(g.endsAt ?? g.startsAt).getTime() < Date.now();
  const going = v?.rsvp === 'GOING';
  const full = !!g.capacity && data.counts.going >= g.capacity;

  const answer = async (s: 'GOING' | 'MAYBE' | 'NOT_GOING') => {
    if (status !== 'authenticated') return router.push(`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ status: string }>(`/community/xp/gatherings/${slug}/rsvp`, { status: s, code });
      await load();
      if (r.status === 'GOING') setConfirm(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your answer.');
    } finally {
      setBusy(false);
    }
  };
  const share = async () => {
    const url = `${window.location.origin}/experiences/nightlife/${g.slug}${g.visibility !== 'PUBLIC' && g.shareCode ? `?code=${g.shareCode}` : ''}`;
    if (navigator.share) await navigator.share({ title: g.title, url }).catch(() => undefined);
    else await navigator.clipboard?.writeText(url);
  };
  const where = [g.area, g.city].filter(Boolean).join(', ');

  return (
    <div className="relative min-h-[100svh] bg-ds-ground text-white">
      {/* The cover photo is the page's background. */}
      <div className="fixed inset-0 -z-0" aria-hidden>
        {g.cover && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={g.cover} alt="" className="h-full w-full object-cover" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-[#111521]/55 to-[#07090f]" />
      </div>

      <div className="relative z-10 mx-auto max-w-xl px-4 pb-28 pt-4">
        <div className="flex items-center justify-between">
          <BackLink fallback="/experiences/nightlife" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/35 backdrop-blur">‹</BackLink>
          <div className="flex gap-2">
            <button type="button" onClick={() => void share()} aria-label="Share" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/35 backdrop-blur">⤴</button>
          </div>
        </div>

        <div className="mt-[28svh]">
          {going && <span className="mb-2 inline-flex items-center gap-1 rounded-full bg-ds-success px-3 py-1 text-xs font-bold text-ds-surface">✓ Going</span>}
          {g.category && <span className="inline-flex rounded-full bg-ds-primary px-3 py-1 text-xs font-bold text-ds-primary-ink">{g.category}</span>}
          {g.status !== 'PUBLISHED' && <span className="ml-2 inline-flex rounded-full bg-white/20 px-3 py-1 text-xs font-bold">{g.status === 'CANCELLED' ? 'Cancelled' : g.status === 'HIDDEN' ? 'Hidden by moderators' : 'Removed'}</span>}
          <h1 className="mt-2 text-[2.2rem] font-extrabold leading-[1.05] tracking-tight drop-shadow">{g.title}</h1>
          <p className="mt-3 flex items-center gap-2 text-[0.98rem]"><span aria-hidden>📅</span>{fmtDate(g.startsAt)}, {fmtTime(g.startsAt)}{g.endsAt ? ` – ${fmtTime(g.endsAt)}` : ' – Late'}</p>
          <p className="mt-1 flex items-center gap-2 text-[0.98rem]"><span aria-hidden>📍</span>{where}{g.country ? `, ${g.country}` : ''}</p>
          <p className="mt-3 flex items-center gap-2 text-sm"><Avatar p={g.host} size={30} /> Hosted by <strong>{g.host.username ? `@${g.host.username}` : g.host.name}</strong></p>
        </div>

        {/* Going / Maybe / Can't go */}
        {!v?.isHost && g.status === 'PUBLISHED' && !past && (
          <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl bg-white/12 p-1.5 backdrop-blur-md" role="group" aria-label="Your answer">
            {([['GOING', '✓', full && !going ? 'Waitlist' : 'Going'], ['MAYBE', '?', 'Maybe'], ['NOT_GOING', '✕', 'Can’t Go']] as const).map(([s, icon, label]) => {
              const on = v?.rsvp === s || (s === 'GOING' && (v?.rsvp === 'REQUESTED' || v?.rsvp === 'WAITLIST'));
              return (
                <button key={s} type="button" disabled={busy} aria-pressed={on} onClick={() => void answer(s)} className={`flex min-h-[3.5rem] flex-col items-center justify-center rounded-xl text-sm font-bold ${on ? 'bg-ds-surface-raised text-ds-success' : 'text-white'}`}>
                  <span aria-hidden className="text-lg leading-none">{icon}</span>{label}
                </button>
              );
            })}
          </div>
        )}
        {v?.rsvp === 'REQUESTED' && <p className="mt-2 text-sm text-white/90">Request sent — the host approves guests for this private experience.</p>}
        {v?.rsvp === 'WAITLIST' && <p className="mt-2 text-sm text-white/90">It is full. You are on the waiting list and will be told if a place opens.</p>}
        {error && <p className="mt-2 text-sm font-semibold text-[#fdf0ee]">{error}</p>}

        {/* Joined view: Event · Chat · Guests · Updates */}
        <div className="mt-6 overflow-hidden rounded-3xl bg-ds-surface-raised text-ds-ink">
          <div role="tablist" className="flex border-b border-ds-line text-sm font-bold">
            {(['event', 'guests', 'updates'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-12 flex-1 ${tab === t ? 'border-b-2 border-ds-primary text-ds-primary-strong' : 'text-ds-ink'}`}>{t === 'event' ? 'Event' : t === 'guests' ? `Guests (${data.counts.going})` : `Updates${data.updates.length ? ` (${data.updates.length})` : ''}`}</button>
            ))}
            {g.chatEnabled && (going || v?.isHost) && <Link href={`/account/chats/open?type=GATHERING&id=${g.id}`} className="flex min-h-12 flex-1 items-center justify-center text-ds-ink">💬 Chat</Link>}
          </div>

          {tab === 'event' && (
            <div className="space-y-5 p-5">
              <section><h2 className="font-extrabold">About this {g.category ? g.category.replace(/s$/, '').toLowerCase() : 'experience'}</h2><p className="mt-1 whitespace-pre-line text-[0.95rem] leading-relaxed text-[#444]">{g.description}</p></section>
              <dl className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl bg-ds-surface-sunken p-3"><dt className="text-xs text-ds-ink-muted">Going</dt><dd className="text-lg font-extrabold">{data.counts.going}</dd></div>
                <div className="rounded-2xl bg-ds-surface-sunken p-3"><dt className="text-xs text-ds-ink-muted">Capacity</dt><dd className="text-lg font-extrabold">{g.capacity ?? '—'}</dd></div>
                <div className="rounded-2xl bg-ds-surface-sunken p-3"><dt className="text-xs text-ds-ink-muted">Age</dt><dd className="text-lg font-extrabold">{g.ageRestriction ?? 'All'}</dd></div>
              </dl>
              {g.entryRequirements && <p className="rounded-2xl bg-ds-primary-soft p-3 text-sm"><strong>Entry:</strong> {g.entryRequirements}</p>}
              <section className="rounded-2xl bg-ds-surface-sunken p-4">
                <h3 className="font-bold">📍 Location</h3>
                <p className="mt-1 text-sm">{[g.address, where, g.country].filter(Boolean).join(', ')}</p>
                {g.addressHidden && <p className="mt-1 text-xs text-ds-ink-muted">The exact address is shared with guests the host approves.</p>}
              </section>
              {g.photos.length > 0 && (
                <section>
                  <h3 className="mb-2 font-bold">Photos ({g.photos.length})</h3>
                  <ul className="grid grid-cols-3 gap-2">{g.photos.map((p) => <li key={p}><a href={p} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-xl">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={p} alt="" className="h-full w-full object-cover" /></a></li>)}</ul>
                </section>
              )}
              {v && !v.isHost && <ReportLinks slug={g.slug} />}
            </div>
          )}
          {tab === 'guests' && (
            <div className="p-5">
              <p className="text-sm text-ds-ink-muted">{data.counts.going} going{data.counts.maybe ? ` · ${data.counts.maybe} maybe` : ''}{data.counts.waitlist ? ` · ${data.counts.waitlist} waiting` : ''}</p>
              <ul className="mt-3 grid grid-cols-2 gap-2">{data.guests.map((p) => <li key={p.id} className="flex items-center gap-2 text-sm"><Avatar p={p} />{p.username ? `@${p.username}` : p.name}</li>)}</ul>
              {v?.isHost && <HostGuests slug={g.slug} onChange={load} />}
            </div>
          )}
          {tab === 'updates' && (
            <div className="space-y-3 p-5">
              {v?.isHost && <PostUpdate slug={g.slug} onPosted={load} />}
              {data.updates.length ? data.updates.map((u) => <article key={u.id} className="rounded-2xl bg-ds-surface-sunken p-3 text-sm"><p className="whitespace-pre-line">{u.body}</p><p className="mt-1 text-xs text-ds-ink-muted">{new Date(u.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p></article>) : <p className="text-sm text-ds-ink-muted">No updates from the host yet.</p>}
            </div>
          )}
        </div>

        {v?.isHost && <HostTools data={data} onChange={load} />}
      </div>

      {/* "You're Going!" confirmation */}
      {confirm && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 md:items-center" onClick={() => setConfirm(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="going-title" onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-3xl bg-ds-surface-raised p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-center text-ds-ink md:rounded-3xl">
            <button type="button" aria-label="Close" onClick={() => setConfirm(false)} className="float-right inline-flex h-10 w-10 items-center justify-center rounded-full hover:bg-ds-line">✕</button>
            <span aria-hidden className="mx-auto mt-2 flex h-16 w-16 items-center justify-center rounded-2xl bg-ds-success-soft text-3xl">📅</span>
            <h2 id="going-title" className="mt-3 text-2xl font-extrabold">You’re Going!</h2>
            <p className="mt-1 text-sm text-ds-ink-muted">You’ve joined {g.title} · {fmtDate(g.startsAt)}</p>
            <div className="mt-3 flex justify-center -space-x-2">{data.guests.slice(0, 5).map((p) => <Avatar key={p.id} p={p} />)}{data.counts.going > 5 && <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ds-surface-sunken text-xs font-bold ring-2 ring-white">+{data.counts.going - 5}</span>}</div>
            <ul className="mt-5 divide-y divide-ds-line text-left text-sm">
              <li className="flex min-h-12 items-center justify-between"><span>🔔 Get event updates</span><NotifyToggle slug={g.slug} code={code} initial={v?.notify ?? true} /></li>
              <li><a href={icsFor(g)} download={`${g.slug}.ics`} className="flex min-h-12 items-center justify-between"><span>📆 Add to my calendar</span><span aria-hidden>›</span></a></li>
              <li><button type="button" onClick={() => void share()} className="flex min-h-12 w-full items-center justify-between"><span>⤴ Share with friends</span><span aria-hidden>›</span></button></li>
            </ul>
            <button type="button" onClick={() => setConfirm(false)} className={`${PRIMARY} mt-4 w-full`}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function NotifyToggle({ slug, code, initial }: { slug: string; code?: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Get event updates" onClick={async () => { const next = !on; setOn(next); await api.post(`/community/xp/gatherings/${slug}/rsvp`, { status: 'GOING', notify: next, code }).catch(() => setOn(!next)); }} className={`relative h-7 w-12 rounded-full transition ${on ? 'bg-ds-success' : 'bg-ds-surface-sunken'}`}>
      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-ds-surface-raised shadow transition ${on ? 'left-[1.4rem]' : 'left-0.5'}`} />
    </button>
  );
}

function ReportLinks({ slug }: { slug: string }) {
  const [sent, setSent] = useState('');
  const report = async (about: 'LISTING' | 'HOST') => {
    const reason = (await askText(about === 'HOST' ? 'Why are you reporting the host?' : 'What is wrong with this listing?'));
    if (!reason || reason.trim().length < 3) return;
    await api.post(`/community/xp/gatherings/${slug}/report`, { about, reason: reason.trim().slice(0, 120) }).then(() => setSent('Thank you. Moderators will review it.')).catch(() => setSent('Could not send the report.'));
  };
  return (
    <p className="text-xs text-ds-ink-muted">
      {sent || (<><button type="button" onClick={() => void report('LISTING')} className="min-h-9 underline">Report listing</button> · <button type="button" onClick={() => void report('HOST')} className="min-h-9 underline">Report host</button></>)}
    </p>
  );
}

function PostUpdate({ slug, onPosted }: { slug: string; onPosted: () => Promise<void> }) {
  const [body, setBody] = useState('');
  return (
    <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (body.trim().length < 2) return; await api.post(`/community/xp/gatherings/${slug}/updates`, { body }); setBody(''); await onPosted(); }}>
      <input value={body} onChange={(e) => setBody(e.target.value)} maxLength={1000} placeholder="Post an update to guests" aria-label="Update" className="h-11 min-w-0 flex-1 rounded-full bg-ds-surface-sunken px-4 text-sm outline-none" />
      <button className="min-h-11 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink">Post</button>
    </form>
  );
}

function HostGuests({ slug, onChange }: { slug: string; onChange: () => Promise<void> }) {
  const [rows, setRows] = useState<{ userId: string; name: string; username: string | null; status: string }[]>([]);
  const load = useCallback(() => api.get<{ items: typeof rows }>(`/community/xp/gatherings/${slug}/guests`).then((r) => setRows(r.items)).catch(() => undefined), [slug]);
  useEffect(() => { void load(); }, [load]);
  const waiting = rows.filter((r) => r.status === 'REQUESTED' || r.status === 'WAITLIST');
  if (!waiting.length) return null;
  return (
    <div className="mt-5 rounded-2xl bg-ds-primary-soft p-4">
      <h3 className="font-bold">Waiting for you</h3>
      <ul className="mt-2 space-y-2">
        {waiting.map((r) => (
          <li key={r.userId} className="flex items-center justify-between gap-2 text-sm">
            <span>{r.username ? `@${r.username}` : r.name} <span className="text-xs text-ds-ink-muted">{r.status === 'WAITLIST' ? 'waiting list' : 'asked to come'}</span></span>
            <span className="flex gap-1">
              <button type="button" onClick={async () => { await api.post(`/community/xp/gatherings/${slug}/guests/${r.userId}`, { approve: true }).catch(() => undefined); await load(); await onChange(); }} className="min-h-9 rounded-full bg-ds-success px-3 text-xs font-bold text-ds-surface">Approve</button>
              <button type="button" onClick={async () => { await api.post(`/community/xp/gatherings/${slug}/guests/${r.userId}`, { approve: false }).catch(() => undefined); await load(); }} className="min-h-9 rounded-full border px-3 text-xs font-bold">Decline</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HostTools({ data, onChange }: { data: Gathering; onChange: () => Promise<void> }) {
  const g = data.gathering;
  const [copied, setCopied] = useState(false);
  const patch = async (body: Record<string, unknown>) => { await api.patch(`/community/xp/gatherings/${g.slug}`, body).catch(() => undefined); await onChange(); };
  const link = typeof window === 'undefined' ? '' : `${window.location.origin}/experiences/nightlife/${g.slug}${g.visibility !== 'PUBLIC' && g.shareCode ? `?code=${g.shareCode}` : ''}`;
  return (
    <section className="mt-4 space-y-3 rounded-3xl bg-ds-surface-raised p-5 text-ds-ink">
      <h2 className="font-extrabold">You’re the host</h2>
      {g.visibility !== 'PUBLIC' && (
        <div className="rounded-2xl bg-ds-surface-sunken p-3 text-sm">
          <p className="font-semibold">{g.visibility === 'PRIVATE' ? 'Invitation link (you approve guests)' : 'Shareable link'}</p>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true); }} className="mt-1 break-all text-left text-ds-primary-strong underline">{copied ? 'Copied!' : link}</button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void patch({ chatEnabled: !g.chatEnabled })} className={SECONDARY}>{g.chatEnabled ? 'Turn chat off' : 'Turn chat on'}</button>
        {g.status === 'PUBLISHED' && <button type="button" onClick={async () => { if ((await askConfirm('Cancel this experience? Guests will be told.'))) void patch({ status: 'CANCELLED' }); }} className="inline-flex min-h-11 items-center rounded-full border border-ds-danger px-5 text-sm font-bold text-ds-danger">Cancel experience</button>}
        {g.status === 'CANCELLED' && <button type="button" onClick={() => void patch({ status: 'PUBLISHED' })} className={SECONDARY}>Restore</button>}
      </div>
    </section>
  );
}
