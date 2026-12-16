'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { TZ_INSTITUTIONS } from '@enhakkore/shared';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { PRIMARY, SECONDARY } from './XpUI';
import { Select } from '@/components/ui/Select';

export const FIELD = 'h-12 w-full rounded-xl border border-ds-line bg-ds-surface-raised px-3 text-[0.9375rem] text-ds-ink outline-none focus:border-ds-ink';
export const AREA = 'w-full rounded-xl border border-ds-line bg-ds-surface-raised p-3 text-[0.9375rem] text-ds-ink outline-none focus:border-ds-ink';

export function L({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm font-semibold text-ds-ink">
      {label}
      {children}
      {hint && <span className="text-xs font-normal text-ds-ink-muted">{hint}</span>}
    </label>
  );
}

/** Up to `max` photos; tap one to make it the cover (the background of the page). */
export function PhotoPicker({ value, onChange, cover, onCover, max = 3 }: { value: string[]; onChange: (urls: string[]) => void; cover: number; onCover: (i: number) => void; max?: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div>
      <ul className={`grid gap-2 ${max === 1 ? 'grid-cols-1' : 'grid-cols-3'}`}>
        {value.map((url, i) => (
          <li key={url} className="relative">
            <button type="button" onClick={() => onCover(i)} aria-pressed={cover === i} aria-label={cover === i ? 'Cover photo' : 'Use as cover photo'} className={`block aspect-square w-full overflow-hidden rounded-xl ring-offset-2 ${cover === i ? 'ring-4 ring-ds-primary' : 'ring-1 ring-black/10'}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="h-full w-full object-cover" />
            </button>
            {cover === i && <span className="absolute left-1.5 top-1.5 rounded-full bg-ds-primary px-2 py-0.5 text-[0.65rem] font-bold text-ds-primary-ink">Cover</span>}
            <button type="button" aria-label="Remove photo" onClick={() => { const next = value.filter((_, j) => j !== i); onChange(next); if (cover >= next.length) onCover(Math.max(0, next.length - 1)); }} className="absolute right-1 top-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white">×</button>
          </li>
        ))}
        {value.length < max && (
          <li>
            <label className={`flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-ds-line text-sm font-semibold text-ds-ink ${busy ? 'opacity-60' : ''}`}>
              <span aria-hidden className="text-2xl">📷</span>{busy ? 'Uploading…' : 'Add photo'}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setBusy(true);
                setError('');
                try {
                  const up = await uploadFile('EXPERIENCE_PHOTO', file);
                  if (up.url) onChange([...value, up.url].slice(0, max));
                } catch (err) {
                  setError(err instanceof ApiError ? err.message : 'That photo could not be uploaded.');
                } finally {
                  setBusy(false);
                }
              }} />
            </label>
          </li>
        )}
      </ul>
      <p className="mt-1 text-xs text-ds-ink-muted">Up to {max} photo{max === 1 ? '' : 's'}. {max > 1 ? 'Tap a photo to make it the cover.' : ''}</p>
      {error && <p className="mt-1 text-sm text-ds-danger">{error}</p>}
    </div>
  );
}

function useSignedIn(next: string) {
  const { status } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (status === 'anonymous') router.replace(`/signin?next=${encodeURIComponent(next)}`);
  }, [status, next, router]);
  return status === 'authenticated';
}

/** Create a group inside a community. Any member with an Enhakkore account; they become its admin. */
export function NewGroupForm({ community }: { community: { slug: string; name: string; regions: string[]; course?: string | null } }) {
  const ok = useSignedIn(`/experiences/communities/${community.slug}/group/new`);
  const router = useRouter();
  const [form, setForm] = useState({ name: '', summary: '', region: '', joinMode: 'INSTANT', institution: '' });
  const [photos, setPhotos] = useState<string[]>([]);
  const [logo, setLogo] = useState<string[]>([]);
  const course = community.course ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!ok) return <p className="p-6 text-center text-sm text-ds-ink-muted">Checking your account…</p>;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      if (!photos[0]) return setError('Add a cover photo for the group.');
      if (!logo[0]) return setError('Add a logo for the group.');
      setBusy(true);
      setError('');
      try {
        const r = await api.post<{ href: string }>(`/community/xp/communities/${community.slug}/groups`, { ...form, city: form.region, coverImage: photos[0], logoUrl: logo[0] });
        router.push(r.href);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not create the group.');
        setBusy(false);
      }
    }}>
      <p className="rounded-2xl bg-ds-surface-sunken p-3 text-sm">Inside <strong>{community.name}</strong>. You will be the group’s admin; Enhakkore keeps final say over every group.</p>
      {course && (
        <L label="Your college" hint="Choose it from the list, or type its name if it is not there.">
          <input list="colleges" value={form.institution} onChange={(e) => {
            const institution = e.target.value;
            const hit = TZ_INSTITUTIONS.find((i) => i.name === institution);
            setForm((f) => ({ ...f, institution, name: !f.name && hit ? `${hit.short} ${course}` : f.name }));
          }} className={FIELD} placeholder="e.g. University of Dar es Salaam" />
          <datalist id="colleges">{TZ_INSTITUTIONS.map((i) => <option key={i.short} value={i.name}>{i.short}</option>)}</datalist>
        </L>
      )}
      <L label="Group name"><input required minLength={3} maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={FIELD} placeholder={course ? `e.g. UDSM ${course} Year 2` : 'e.g. Mbezi Sunday Football'} /></L>
      <L label="What is it for?"><textarea required minLength={10} maxLength={300} rows={3} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className={AREA} placeholder="Friendly games every Sunday for all levels." /></L>
      <L label="Area" hint="The state, region or city the group is for.">
        <input list="regions" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} className={FIELD} placeholder="e.g. Arusha" />
        <datalist id="regions">{community.regions.map((r) => <option key={r} value={r} />)}</datalist>
      </L>
      <L label="When someone taps Join"><Select value={form.joinMode} onChange={(e) => setForm({ ...form, joinMode: e.target.value })} className={FIELD}><option value="INSTANT">They join straight away</option><option value="APPROVAL">I approve each person</option></Select></L>
      <div className="grid grid-cols-2 gap-3">
        <div><p className="mb-1 text-sm font-semibold">Group logo</p><PhotoPicker value={logo} onChange={setLogo} cover={-1} onCover={() => undefined} max={1} /><p className="text-xs text-ds-ink-muted">A square picture or badge.</p></div>
        <div><p className="mb-1 text-sm font-semibold">Cover photo</p><PhotoPicker value={photos} onChange={setPhotos} cover={-1} onCover={() => undefined} max={1} /><p className="text-xs text-ds-ink-muted">Shown at the top of the group.</p></div>
      </div>
      {error && <p className="text-sm font-semibold text-ds-danger">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={PRIMARY}>{busy ? 'Creating…' : 'Create group'}</button><Link href={`/experiences/communities/${community.slug}`} className={SECONDARY}>Cancel</Link></div>
    </form>
  );
}

/** Create Activity — from inside a group. The sport, community, group, country and organiser are filled in. */
export function NewActivityForm({ group }: { group: { slug: string; name: string; parent: string | null; category: string | null; country: string | null; region: string | null } }) {
  const ok = useSignedIn(`/experiences/communities/${group.slug}/activity/new`);
  const router = useRouter();
  const { user } = useSession();
  const [form, setForm] = useState({ title: '', description: '', startsAt: '', endsAt: '', meetingPoint: '', route: '', capacity: '', requirements: '' });
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!ok) return <p className="p-6 text-center text-sm text-ds-ink-muted">Checking your account…</p>;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try {
        const r = await api.post<{ href: string }>(`/community/xp/groups/${group.slug}/activities`, {
          title: form.title, description: form.description, startsAt: new Date(form.startsAt).toISOString(), ...(form.endsAt ? { endsAt: new Date(form.endsAt).toISOString() } : {}),
          meetingPoint: form.meetingPoint, ...(form.route ? { route: form.route } : {}), ...(form.capacity ? { capacity: Number(form.capacity) } : {}), ...(form.requirements ? { requirements: form.requirements } : {}), photos,
        });
        router.push(r.href);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not create the activity.');
        setBusy(false);
      }
    }}>
      <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-ds-surface-sunken p-3 text-sm">
        <div><dt className="text-xs text-ds-ink-muted">Hosted by</dt><dd className="font-semibold">{group.name}</dd></div>
        <div><dt className="text-xs text-ds-ink-muted">Community</dt><dd className="font-semibold">{group.parent ?? '—'}</dd></div>
        <div><dt className="text-xs text-ds-ink-muted">Sport</dt><dd className="font-semibold">{group.category ?? '—'}</dd></div>
        <div><dt className="text-xs text-ds-ink-muted">Where</dt><dd className="font-semibold">{[group.region, group.country].filter(Boolean).join(', ') || '—'}</dd></div>
        <div className="col-span-2"><dt className="text-xs text-ds-ink-muted">Organiser</dt><dd className="font-semibold">{user?.name}</dd></div>
      </dl>
      <L label="Activity name"><input required minLength={4} maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={FIELD} placeholder="e.g. Saturday Morning Jog" /></L>
      <L label="Description"><textarea required minLength={10} maxLength={4000} rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={AREA} /></L>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Date & time"><input required type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} className={FIELD} /></L>
        <L label="Ends (optional)"><input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} className={FIELD} /></L>
      </div>
      <L label="Meeting point" hint="A public place. Never a home address."><input required minLength={3} maxLength={200} value={form.meetingPoint} onChange={(e) => setForm({ ...form, meetingPoint: e.target.value })} className={FIELD} placeholder="e.g. Arusha Clock Tower" /></L>
      <L label="Route or distance (optional)"><input maxLength={300} value={form.route} onChange={(e) => setForm({ ...form, route: e.target.value })} className={FIELD} placeholder="e.g. Clock Tower → Njiro (8 km)" /></L>
      <div className="grid gap-3 sm:grid-cols-2">
        <L label="Places (optional)"><input type="number" min={2} max={10000} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} className={FIELD} /></L>
        <L label="What to bring (optional)"><input maxLength={1000} value={form.requirements} onChange={(e) => setForm({ ...form, requirements: e.target.value })} className={FIELD} placeholder="Water, running shoes" /></L>
      </div>
      <div><p className="mb-1 text-sm font-semibold">Photos (optional)</p><PhotoPicker value={photos} onChange={setPhotos} cover={0} onCover={(i) => setPhotos((p) => [p[i]!, ...p.filter((_, j) => j !== i)])} /></div>
      <p className="text-xs text-ds-ink-muted">No separate chat is made: people coordinate in the group’s chat.</p>
      {error && <p className="text-sm font-semibold text-ds-danger">{error}</p>}
      <div className="flex gap-2"><button disabled={busy} className={PRIMARY}>{busy ? 'Publishing…' : 'Publish Activity'}</button><Link href={`/experiences/communities/${group.slug}`} className={SECONDARY}>Cancel</Link></div>
    </form>
  );
}

/** Request a Community: goes to the Enhakkore team; it never creates a community by itself. */
export function SuggestForm({ section, interest, worldwide, sections, countries }: { section?: string; interest?: string; worldwide?: boolean; sections: { key: string; label: string }[]; countries: { code: string; name: string }[] }) {
  const ok = useSignedIn('/experiences/suggest');
  const [form, setForm] = useState({ section: section && sections.some((s) => s.key === section) ? section : 'SPORTS', interest: interest ?? '', name: '', countryCode: worldwide || section === 'GAMING' ? 'WORLD' : 'TZ', reason: '', details: '' });
  const [done, setDone] = useState('');
  const [error, setError] = useState<{ message: string; slug?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!ok) return <p className="p-6 text-center text-sm text-ds-ink-muted">Checking your account…</p>;
  if (done) return <div className="rounded-2xl bg-ds-success-soft p-5"><p className="font-bold">Thank you!</p><p className="mt-1 text-sm">{done}</p><Link href="/experiences/communities" className={`${PRIMARY} mt-3`}>Back to communities</Link></div>;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      try {
        const r = await api.post<{ message: string }>('/community/xp/suggestions', { ...form, details: form.details || undefined });
        setDone(r.message);
      } catch (err) {
        setError(err instanceof ApiError ? { message: err.message, slug: err.code === 'community_exists' ? form.name : undefined } : { message: 'Could not send.' });
      } finally {
        setBusy(false);
      }
    }}>
      <L label="Category"><Select value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} className={FIELD}>{sections.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select></L>
      <L label={form.section === 'GAMING' ? 'Game' : 'Sport or interest'}><input required minLength={2} maxLength={80} value={form.interest} onChange={(e) => setForm({ ...form, interest: e.target.value })} className={FIELD} placeholder={form.section === 'GAMING' ? 'e.g. Rocket League' : 'e.g. Rugby, K-drama, Chess'} /></L>
      <L label="Community name"><input required minLength={3} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={FIELD} placeholder={form.section === 'GAMING' ? 'e.g. Rocket League Community' : 'e.g. Rugby Tanzania'} /></L>
      <L label="Where"><Select value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })} className={FIELD}><option value="WORLD">🌍 Worldwide</option>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</Select></L>
      <L label="Why should it exist?"><textarea required minLength={10} maxLength={1000} rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={AREA} /></L>
      <L label="Anything else (optional)"><textarea maxLength={2000} rows={2} value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} className={AREA} /></L>
      {error && <p className="text-sm font-semibold text-ds-danger">{error.message} {error.slug && <Link href={`/experiences/communities?q=${encodeURIComponent(error.slug)}&country=${form.countryCode}`} className="underline">Find it</Link>}</p>}
      <button disabled={busy} className={PRIMARY}>{busy ? 'Sending…' : 'Send request'}</button>
      <p className="text-xs text-ds-ink-muted">The team reviews every request and decides whether to create the community. You will get a notification either way.</p>
    </form>
  );
}

interface MyGroup { slug: string; name: string; href: string; category: string | null; section: string | null; country: string | null; role: string }

/** Create Experience: the right way to create each kind of thing. */
export function CreateChooser({ type }: { type?: string }) {
  const { status } = useSession();
  const [groups, setGroups] = useState<MyGroup[] | null>(null);
  useEffect(() => {
    if (status !== 'authenticated') return;
    void api.get<{ items: MyGroup[] }>('/community/xp/my-groups').then((r) => setGroups(r.items)).catch(() => setGroups([]));
  }, [status]);
  const options = [
    { key: 'nightlife', icon: '🍸', title: 'Social & Nightlife', body: 'House party, club night, rooftop, brunch, meetup. Published at once — no approval wait.', href: '/experiences/nightlife/new', tone: 'from-[#e3c891] to-[#b38a52]' },
    { key: 'activity', icon: '🏃', title: 'Activity', body: 'Runs, games, sessions. Created from inside one of your groups.', href: '#groups', tone: 'from-[#217a4d] to-[#1a6340]' },
    { key: 'event', icon: '📅', title: 'Event', body: 'Concerts, awards, conferences, festivals. Checked by the team before going live.', href: '/account/host/new/activity?kind=event', tone: 'from-[#e3c891] to-[#b38a52]' },
    { key: 'group', icon: '👥', title: 'Group', body: 'Start a group for your area inside any community.', href: '/experiences/communities', tone: 'from-[#e3c891] to-[#b38a52]' },
  ];
  return (
    <div className="space-y-6">
      <ul className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => (
          <li key={o.key}>
            <Link href={o.href} className={`flex h-full min-h-[7rem] gap-3 rounded-2xl bg-gradient-to-br ${o.tone} p-4 text-white ${type === o.key ? 'ring-4 ring-[#0b0e16]/30' : ''}`}>
              <span aria-hidden className="text-3xl">{o.icon}</span>
              <span><span className="block text-lg font-extrabold">{o.title}</span><span className="block text-sm text-white/90">{o.body}</span></span>
            </Link>
          </li>
        ))}
      </ul>
      <section id="groups" className="rounded-2xl bg-ds-surface-sunken p-4">
        <h2 className="text-lg font-extrabold">Create an activity from your group</h2>
        {status !== 'authenticated' ? (
          <p className="mt-1 text-sm"><Link href="/signin?next=/experiences/create?type=activity" className="font-semibold underline">Sign in</Link> to see your groups.</p>
        ) : groups === null ? <p className="mt-1 text-sm">Loading your groups…</p> : groups.length ? (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {groups.map((g) => (
              <li key={g.slug}><Link href={`/experiences/communities/${g.slug}/activity/new`} className="flex min-h-[3.5rem] items-center justify-between gap-2 rounded-xl bg-ds-surface-raised px-3 py-2 text-sm ring-1 ring-black/5"><span><span className="block font-bold">{g.name}</span><span className="text-xs text-ds-ink-muted">{[g.category, g.country].filter(Boolean).join(' · ')}</span></span><span aria-hidden>➕</span></Link></li>
            ))}
          </ul>
        ) : (
          <div className="mt-2 text-sm">
            <p>Activities belong to a group. Join a community, then a group for your area (or create one), and create the activity there.</p>
            <Link href="/experiences/sports/communities" className={`${PRIMARY} mt-3`}>Find a community</Link>
          </div>
        )}
      </section>
    </div>
  );
}

/** For a group's admins: change its cover photo and logo. */
export function GroupLookEditor({ slug, cover, logo, onSaved }: { slug: string; cover: string | null; logo: string | null; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [c, setC] = useState<string[]>(cover ? [cover] : []);
  const [l, setL] = useState<string[]>(logo ? [logo] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={SECONDARY}>🖼️ Cover & logo</button>;
  return (
    <div className="w-full rounded-2xl border border-ds-line bg-ds-surface-raised p-3">
      <div className="grid grid-cols-2 gap-3">
        <div><p className="mb-1 text-sm font-semibold">Logo</p><PhotoPicker value={l} onChange={setL} cover={-1} onCover={() => undefined} max={1} /></div>
        <div><p className="mb-1 text-sm font-semibold">Cover photo</p><PhotoPicker value={c} onChange={setC} cover={-1} onCover={() => undefined} max={1} /></div>
      </div>
      {error && <p className="mt-2 text-sm font-semibold text-ds-danger">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} className={PRIMARY} onClick={async () => {
          setBusy(true); setError('');
          try { await api.post(`/community/xp/communities/${slug}/look`, { ...(c[0] && c[0] !== cover ? { coverImage: c[0] } : {}), ...(l[0] && l[0] !== logo ? { logoUrl: l[0] } : {}) }); setOpen(false); onSaved(); }
          catch (err) { setError(err instanceof ApiError ? err.message : 'Could not save the pictures.'); }
          finally { setBusy(false); }
        }}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={() => setOpen(false)} className={SECONDARY}>Cancel</button>
      </div>
    </div>
  );
}
