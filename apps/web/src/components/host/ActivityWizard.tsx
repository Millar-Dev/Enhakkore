'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { localToUtc } from '@enhakkore/shared';
import { CropUpload } from '@/components/uploads/CropUpload';
import { SearchSelect, searchWorldCities } from '@/components/ui/SearchSelect';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';

interface Country { id: string; code: string; name: string; slug: string; timezone: string }
interface Category { id: string; name: string; kind: string; group?: string | null }
interface ManagedGroup { id: string; name: string; kind: string }

const STEPS = ['Details', 'Schedule', 'Settings', 'Publish'];
const DAYS = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm font-semibold text-ink-soft">
      {label}
      {children}
      {hint && <span className="text-xs font-normal text-ink-muted">{hint}</span>}
      {error && <span className="text-xs font-semibold text-danger">{error}</span>}
    </label>
  );
}

/**
 * Create an activity (or an event) in four steps. The result is one Activity
 * record with its sessions: Discover, the activity page, the organiser's
 * dashboard, participants' Account Centres and the admin dashboard all read it.
 */
export function ActivityWizard({ kind = 'ACTIVITY' }: { kind?: 'ACTIVITY' | 'EVENT' }) {
  const { status, user } = useSession();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<{ id: string; name: string; timezone: string | null }[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [groups, setGroups] = useState<ManagedGroup[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    title: '', summary: '', description: '', categoryId: '', communityId: '', mode: 'IN_PERSON' as 'IN_PERSON' | 'ONLINE',
    countryId: '', cityId: '', meetingPoint: '', onlineDetails: '',
    scheduleType: 'ONE_TIME' as 'ONE_TIME' | 'RECURRING' | 'ONGOING', startDate: '', startTime: '06:30', durationMinutes: 90, endDate: '',
    repeatEvery: 'WEEKLY' as 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'CUSTOM', repeatDays: [6] as number[], customDates: [] as string[], customDraft: '',
    capacity: '', registrationDeadline: '', level: 'ALL', equipment: '', rules: '', cancellationTerms: '', ageRestriction: '',
    organiserPhone: '', coverImage: null as string | null, paid: false, verification: 'NONE' as 'NONE' | 'QR' | 'MANUAL', chatEnabled: true, joinMode: 'INSTANT' as 'INSTANT' | 'APPROVAL', acceptedRules: false,
  });
  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => setF((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    api.get<Country[]>('/public/countries').then((rows) => {
      setCountries(rows);
      const tz = rows.find((row) => row.code === 'TZ');
      if (tz) setF((current) => (current.countryId ? current : { ...current, countryId: tz.id }));
    }).catch(() => undefined);
    api.get<{ categories: Category[] }>('/public/catalogue').then((data) => setCategories(data.categories.filter((c) => c.kind === kind || (kind === 'ACTIVITY' && c.kind === 'ACTIVITY')))).catch(() => undefined);
    api.get<{ groups: { id: string; name: string; kind: string }[] }>('/host/overview').then((data) => setGroups(data.groups)).catch(() => undefined);
  }, [kind]);
  useEffect(() => {
    if (user?.phone) setF((current) => (current.organiserPhone ? current : { ...current, organiserPhone: user.phone ?? '' }));
  }, [user?.phone]);
  const country = countries.find((row) => row.id === f.countryId);
  useEffect(() => {
    if (!country) return setCities([]);
    api.get<{ cities: { id: string; name: string; timezone: string | null }[] }>(`/public/countries/${country.slug}`).then((data) => {
      setCities(data.cities);
      const dar = data.cities.find((c) => c.name === 'Dar es Salaam');
      if (dar) setF((current) => (current.cityId ? current : { ...current, cityId: dar.id }));
    }).catch(() => setCities([]));
  }, [country]);
  const zone = cities.find((c) => c.id === f.cityId)?.timezone || country?.timezone || 'Africa/Dar_es_Salaam';
  const utc = (local: string) => localToUtc(local, zone)?.toISOString() ?? '';
  const startIso = f.startDate && f.startTime ? utc(`${f.startDate}T${f.startTime}`) : '';

  // A preview of the dates a recurring schedule will create (same rules as the server).
  const preview = useMemo(() => {
    if (f.scheduleType !== 'RECURRING' || !f.startDate) return [];
    if (f.repeatEvery === 'CUSTOM') return [...f.customDates].sort().slice(0, 8);
    const out: string[] = [];
    const first = new Date(`${f.startDate}T12:00:00Z`);
    const until = f.endDate ? new Date(`${f.endDate}T23:59:59Z`) : new Date(first.getTime() + 183 * 86_400_000);
    const weekStart = first.getTime() - first.getUTCDay() * 86_400_000;
    for (let t = first.getTime(); t <= until.getTime() && out.length < 8; t += 86_400_000) {
      const d = new Date(t);
      if (f.repeatEvery === 'MONTHLY') {
        if (d.getUTCDate() === first.getUTCDate()) out.push(d.toISOString().slice(0, 10));
        continue;
      }
      const week = Math.floor((t - weekStart) / (7 * 86_400_000));
      if (f.repeatDays.includes(d.getUTCDay()) && week % (f.repeatEvery === 'FORTNIGHTLY' ? 2 : 1) === 0) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }, [f.scheduleType, f.repeatEvery, f.repeatDays, f.startDate, f.endDate, f.customDates]);

  function check(target: number) {
    const e: Record<string, string> = {};
    if (target >= 1) {
      if (f.title.trim().length < 4) e.title = 'Give it a title (at least 4 characters).';
      if (f.description.trim().length < 20) e.description = 'Describe it in a few sentences.';
      if (!f.categoryId) e.categoryId = 'Choose a category.';
      if (!f.countryId) e.countryId = 'Choose a country.';
      if (f.mode === 'IN_PERSON' && !f.meetingPoint.trim()) e.meetingPoint = 'Give a public meeting place (never a home address).';
    }
    if (target >= 2) {
      if (!f.startDate) e.startDate = f.scheduleType === 'RECURRING' ? 'Choose the first date.' : 'Choose the date.';
      if (f.scheduleType === 'RECURRING' && (f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY') && !f.repeatDays.length) e.repeatDays = 'Choose at least one day.';
      if (f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM' && !f.customDates.length) e.customDates = 'Add at least one date.';
      if (f.scheduleType === 'RECURRING' && f.repeatEvery !== 'CUSTOM' && f.startDate && preview.length === 0) e.repeatDays = 'No dates match these days before the end date.';
      if (startIso && new Date(startIso).getTime() < Date.now()) e.startDate = 'Choose a date in the future.';
    }
    if (target >= 3) {
      if (f.organiserPhone.trim().length < 7) e.organiserPhone = 'A phone or WhatsApp number for the Enhakkore team (never shown publicly).';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit(publish: boolean) {
    if (!check(3)) return;
    if (publish && !f.acceptedRules) return setErrors({ acceptedRules: 'Please accept the activity rules.' });
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ id: string; slug: string; status: string; message: string }>('/host/activities', {
        title: f.title, summary: f.summary, description: f.description, categoryId: f.categoryId, communityId: f.communityId, mode: f.mode,
        countryId: f.countryId, cityId: f.cityId.startsWith('geo:') ? '' : f.cityId, meetingPoint: f.meetingPoint, onlineDetails: f.onlineDetails,
        scheduleType: f.scheduleType, startsAt: startIso,
        endsAt: f.scheduleType === 'ONGOING' && f.endDate ? utc(`${f.endDate}T23:59`) : '',
        repeatEvery: f.scheduleType === 'RECURRING' ? f.repeatEvery : undefined,
        repeatDays: f.scheduleType === 'RECURRING' ? f.repeatDays : undefined,
        repeatUntil: f.scheduleType === 'RECURRING' && f.endDate ? utc(`${f.endDate}T23:59`) : '',
        customDates: f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM' ? f.customDates.map((d) => utc(`${d}T${f.startTime}`)) : undefined,
        durationMinutes: Number(f.durationMinutes) || 90,
        capacity: f.capacity ? Number(f.capacity) : null,
        registrationDeadline: f.registrationDeadline ? utc(f.registrationDeadline) : '',
        level: f.level, equipment: f.equipment, rules: f.rules, cancellationTerms: f.cancellationTerms, ageRestriction: f.ageRestriction,
        organiserPhone: f.organiserPhone, coverImage: f.coverImage ?? '', paid: f.paid, verification: f.verification, chatEnabled: f.chatEnabled, joinMode: f.joinMode,
        publish, acceptedRules: true,
      });
      router.push(`/account/host/activities/${result.id}?created=${result.status}`);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setErrors(caught.fields ?? {});
        setError(Object.values(caught.fields ?? {})[0] ?? caught.message);
      } else setError('Could not save. Check your connection and try again.');
      setBusy(false);
    }
  }

  if (status === 'loading') return <p className="text-sm text-ink-muted">Loading…</p>;
  if (status !== 'authenticated') {
    return <p className="rounded-2xl border border-line bg-ds-surface-raised p-5 text-sm"><Link href={`/signin?next=/account/host/new/activity${kind === 'EVENT' ? '?kind=event' : ''}`} className="font-semibold text-acacia-700 underline">Sign in</Link> to host.</p>;
  }

  const chip = (active: boolean) => `min-h-10 rounded-full px-3.5 text-sm font-semibold ${active ? 'bg-ds-primary text-ds-primary-ink' : 'border border-line bg-ds-surface-raised text-ink-soft'}`;
  const noun = kind === 'EVENT' ? 'event' : 'activity';

  return (
    <div className="mx-auto max-w-2xl">
      <ol className="mb-6 grid grid-cols-4 gap-1" aria-label="Steps">
        {STEPS.map((label, index) => (
          <li key={label} className="text-center">
            <button type="button" onClick={() => index < step && setStep(index)} disabled={index > step} className="mx-auto flex flex-col items-center gap-1 disabled:cursor-default">
              <span className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold ${index < step ? 'bg-ds-success text-ds-surface' : index === step ? 'bg-ds-primary text-ds-primary-ink ring-4 ring-ds-primary/30' : 'bg-ds-surface-sunken text-ink-muted'}`}>{index < step ? '✓' : index + 1}</span>
              <span className={`text-xs ${index === step ? 'font-bold text-ink' : 'text-ink-muted'}`}>{label}</span>
            </button>
          </li>
        ))}
      </ol>

      <div className="grid gap-4 rounded-2xl border border-line bg-ds-surface-raised p-4 md:p-6">
        {step === 0 && (
          <>
            <CropUpload label="Cover photo (optional)" kind="AVATAR" aspect={2} outputWidth={1400} value={f.coverImage} onChange={(url) => set('coverImage', url)} />
            <Field label={`${kind === 'EVENT' ? 'Event' : 'Activity'} title *`} error={errors.title}><input value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={160} className="field" placeholder={kind === 'EVENT' ? 'Sunset Acoustic Evening' : 'Saturday Beach Jog'} /></Field>
            <Field label="One-line summary (optional)"><input value={f.summary} onChange={(e) => set('summary', e.target.value)} maxLength={300} className="field" placeholder="A community jog for all fitness levels." /></Field>
            <Field label="Description *" error={errors.description}><textarea value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={8000} rows={4} className="field" placeholder="What happens, who it is for, what to bring." /></Field>
            <Field label="Category *" error={errors.categoryId}>
              <Select value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)} className="field">
                <option value="">Choose…</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.group ? `${c.group} — ` : ''}{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Link to a community or group (optional)" hint="Linking shows it on that group’s page. It never signs anyone up: members still register themselves.">
              <Select value={f.communityId} onChange={(e) => set('communityId', e.target.value)} className="field">
                <option value="">None</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </Field>
            <div className="flex gap-2">{(['IN_PERSON', 'ONLINE'] as const).map((m) => <button key={m} type="button" className={chip(f.mode === m)} onClick={() => set('mode', m)}>{m === 'ONLINE' ? 'Online' : 'In person'}</button>)}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Country *" error={errors.countryId}><SearchSelect ariaLabel="Country" placeholder="Type a country…" value={f.countryId} options={countries.map((c) => ({ value: c.id, label: c.name }))} onChange={(next) => setF((cur) => ({ ...cur, countryId: next, cityId: '' }))} /></Field>
              <Field label="City">
                <SearchSelect
                  ariaLabel="City"
                  placeholder="Type a city…"
                  value={f.cityId}
                  emptyLabel="No particular city"
                  options={cities.map((c) => ({ value: c.id, label: c.name }))}
                  remote={country ? (q) => searchWorldCities((path) => api.get(path), country.code, q) : undefined}
                  onChange={async (next) => {
                    if (!next.startsWith('geo:')) return set('cityId', next);
                    try {
                      const city = await api.post<{ id: string; name: string; timezone: string | null }>('/community/geo/city', { country: country?.code, geonameId: Number(next.slice(4)) });
                      setCities((cur) => [...cur.filter((c) => c.id !== city.id), city]);
                      set('cityId', city.id);
                    } catch {
                      setError('Could not add that city. Choose another, or leave it empty.');
                    }
                  }}
                />
              </Field>
            </div>
            {f.mode === 'IN_PERSON' ? (
              <Field label="Public meeting place *" error={errors.meetingPoint} hint="A public place such as a beach entrance, park gate or café. Never a home address."><input value={f.meetingPoint} onChange={(e) => set('meetingPoint', e.target.value)} maxLength={200} className="field" placeholder="Coco Beach, by the main entrance" /></Field>
            ) : (
              <Field label="Online link or instructions" hint="Shown only to registered participants."><input value={f.onlineDetails} onChange={(e) => set('onlineDetails', e.target.value)} maxLength={500} className="field" /></Field>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-semibold text-ink-soft">{kind === 'EVENT' ? 'Event' : 'Activity'} type</legend>
              {([
                ['ONE_TIME', 'One-time', 'Happens once on a specific date.'],
                ['RECURRING', 'Recurring', 'Repeats on selected days; each date has its own registration and attendance.'],
                ['ONGOING', 'Ongoing', 'Continuous until you end or pause it.'],
              ] as const).map(([value, label, help]) => (
                <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${f.scheduleType === value ? 'border-ds-primary bg-ds-primary-soft' : 'border-line'}`}>
                  <input type="radio" name="scheduleType" checked={f.scheduleType === value} onChange={() => set('scheduleType', value)} className="mt-1" />
                  <span><strong>{label}</strong><span className="block text-ink-muted">{help}</span></span>
                </label>
              ))}
            </fieldset>
            {f.scheduleType === 'RECURRING' && (
              <>
                <div className="flex flex-wrap gap-2">{(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM'] as const).map((v) => <button key={v} type="button" className={chip(f.repeatEvery === v)} onClick={() => set('repeatEvery', v)}>{{ WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', MONTHLY: 'Monthly', CUSTOM: 'Custom dates' }[v]}</button>)}</div>
                {(f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY') && (
                  <Field label="Repeat on" error={errors.repeatDays}>
                    <div className="flex flex-wrap gap-2">
                      {DAYS.map(([label, day]) => (
                        <button key={label} type="button" aria-pressed={f.repeatDays.includes(day)} className={chip(f.repeatDays.includes(day))} onClick={() => set('repeatDays', f.repeatDays.includes(day) ? f.repeatDays.filter((d) => d !== day) : [...f.repeatDays, day])}>{label}</button>
                      ))}
                    </div>
                  </Field>
                )}
              </>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={f.scheduleType === 'RECURRING' ? 'Start date *' : f.scheduleType === 'ONGOING' ? 'Starts on *' : 'Date *'} error={errors.startDate}><input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} className="field" /></Field>
              <Field label="Time"><input type="time" value={f.startTime} onChange={(e) => set('startTime', e.target.value)} className="field" /></Field>
              {f.scheduleType !== 'ONGOING' && <Field label="Duration (minutes)"><input type="number" min={10} max={1440} value={f.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value))} className="field" /></Field>}
              {f.scheduleType !== 'ONE_TIME' && f.repeatEvery !== 'CUSTOM' && <Field label="End date (optional)" hint={f.scheduleType === 'RECURRING' ? 'Dates are created up to six months ahead; you can add more later.' : 'Leave empty to run until you end it.'}><input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} className="field" /></Field>}
            </div>
            {f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM' && (
              <Field label="Dates" error={errors.customDates}>
                <div className="flex gap-2"><input type="date" value={f.customDraft} onChange={(e) => set('customDraft', e.target.value)} className="field" /><button type="button" className="h-11 shrink-0 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink" onClick={() => f.customDraft && !f.customDates.includes(f.customDraft) && setF((cur) => ({ ...cur, customDates: [...cur.customDates, cur.customDraft].sort(), customDraft: '', startDate: cur.startDate || cur.customDraft }))}>Add</button></div>
                <div className="mt-2 flex flex-wrap gap-2">{f.customDates.map((d) => <button key={d} type="button" onClick={() => set('customDates', f.customDates.filter((x) => x !== d))} className="min-h-9 rounded-full bg-ds-surface-sunken px-3 text-xs" aria-label={`Remove ${d}`}>{d} ✕</button>)}</div>
              </Field>
            )}
            {preview.length > 0 && <p className="rounded-xl bg-ds-surface-sunken p-3 text-xs text-ink-soft">First dates: {preview.map((d) => `${DAY_NAMES[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${d.slice(8)}/${d.slice(5, 7)}`).join(' · ')}{preview.length === 8 ? ' …' : ''}</p>}
            <Field label="Registration closes (optional)"><input type="datetime-local" value={f.registrationDeadline} onChange={(e) => set('registrationDeadline', e.target.value)} className="field" /></Field>
          </>
        )}

        {step === 2 && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Capacity (optional)" hint="Leave empty for no limit. Above 50, the team checks it before it goes live."><input type="number" min={1} max={100000} value={f.capacity} onChange={(e) => set('capacity', e.target.value)} className="field" placeholder="40" /></Field>
              <Field label="Level"><Select value={f.level} onChange={(e) => set('level', e.target.value)} className="field"><option value="ALL">All levels</option><option value="BEGINNER">Beginner</option><option value="INTERMEDIATE">Intermediate</option><option value="ADVANCED">Advanced</option></Select></Field>
              <Field label="Age restriction (optional)"><input value={f.ageRestriction} onChange={(e) => set('ageRestriction', e.target.value)} maxLength={60} className="field" placeholder="18+" /></Field>
              <Field label="What to bring (optional)"><input value={f.equipment} onChange={(e) => set('equipment', e.target.value)} maxLength={1000} className="field" placeholder="Water, running shoes" /></Field>
            </div>
            <Field label="Entry check">
              <div className="flex flex-wrap gap-2">{(['NONE', 'QR', 'MANUAL'] as const).map((v) => <button key={v} type="button" className={chip(f.verification === v)} onClick={() => set('verification', v)}>{{ NONE: 'No pass needed', QR: 'QR pass', MANUAL: 'Check by name' }[v]}</button>)}</div>
              <span className="text-xs font-normal text-ink-muted">With a QR pass, each approved participant gets a pass in My Passes, and you scan it at the start with Check-in scanner.</span>
            </Field>
            <Field label="When someone taps Join">
              <div className="flex flex-wrap gap-2">{(['INSTANT', 'APPROVAL'] as const).map((v) => <button key={v} type="button" aria-pressed={f.joinMode === v} className={chip(f.joinMode === v)} onClick={() => set('joinMode', v)}>{{ INSTANT: 'Accept automatically', APPROVAL: 'I approve each person' }[v]}</button>)}</div>
              <span className="text-xs font-normal text-ink-muted">{f.joinMode === 'INSTANT' ? 'People are in at once and go straight to the group chat — nobody waits.' : 'Each person sends a request; you accept them in Host & Organise.'}</span>
            </Field>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={f.chatEnabled} onChange={(e) => set('chatEnabled', e.target.checked)} className="h-5 w-5" /> Group chat for registered participants</label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={f.paid} onChange={(e) => set('paid', e.target.checked)} className="h-5 w-5" /> There is a cost to take part (the team checks paid activities before they go live; Enhakkore does not collect the money)</label>
            <Field label="Rules (optional)"><textarea value={f.rules} onChange={(e) => set('rules', e.target.value)} maxLength={3000} rows={2} className="field" placeholder="Be on time. Respect other participants." /></Field>
            <Field label="Cancellation terms (optional)"><textarea value={f.cancellationTerms} onChange={(e) => set('cancellationTerms', e.target.value)} maxLength={2000} rows={2} className="field" /></Field>
            <Field label="Your phone or WhatsApp *" error={errors.organiserPhone} hint="Only the Enhakkore team sees it — never participants."><input type="tel" value={f.organiserPhone} onChange={(e) => set('organiserPhone', e.target.value)} maxLength={30} className="field" /></Field>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="text-lg font-bold">Check and publish</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {[
                ['Title', f.title],
                ['Category', categories.find((c) => c.id === f.categoryId)?.name ?? ''],
                ['Where', f.mode === 'ONLINE' ? 'Online' : [f.meetingPoint, cities.find((c) => c.id === f.cityId)?.name].filter(Boolean).join(', ')],
                ['When', f.scheduleType === 'ONE_TIME' ? `${f.startDate} ${f.startTime}` : f.scheduleType === 'ONGOING' ? `Ongoing from ${f.startDate}` : `${{ WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', MONTHLY: 'Monthly', CUSTOM: 'Selected dates' }[f.repeatEvery]}${f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY' ? ` on ${f.repeatDays.map((d) => DAY_NAMES[d]).join(', ')}` : ''} at ${f.startTime}`],
                ['Capacity', f.capacity || 'No limit'],
                ['Entry', { NONE: 'No pass', QR: 'QR pass', MANUAL: 'Checked by name' }[f.verification]],
              ].map(([k, v]) => <div key={k} className="rounded-xl bg-ds-surface-sunken p-3"><dt className="text-xs text-ink-muted">{k}</dt><dd className="font-semibold">{v || '—'}</dd></div>)}
            </dl>
            <p className="rounded-xl bg-ds-primary-soft p-3 text-xs text-ink-soft">{f.paid || Number(f.capacity) > 50 ? `Because it is ${f.paid ? 'paid' : 'large'}, the Enhakkore team checks it before it goes live.` : `Publishing makes it visible in Discover straight away. The Enhakkore team is told and looks into anything reported.`} Registering for it never makes anyone a member of a community or group.</p>
            <label className="flex items-start gap-3 text-sm"><input type="checkbox" checked={f.acceptedRules} onChange={(e) => set('acceptedRules', e.target.checked)} className="mt-0.5 h-5 w-5" /> <span>I will meet in a public place, keep participants safe, and follow the <Link href="/legal" className="underline">community rules</Link>.</span></label>
            {errors.acceptedRules && <p className="text-xs font-semibold text-danger">{errors.acceptedRules}</p>}
          </>
        )}

        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {step > 0 ? <button type="button" onClick={() => setStep(step - 1)} className="min-h-11 rounded-full border border-line px-5 text-sm font-semibold">Back</button> : <Link href="/account/host/new" className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm font-semibold">Cancel</Link>}
          <div className="flex flex-wrap gap-2">
            {step === 3 && <button type="button" disabled={busy} onClick={() => submit(false)} className="min-h-11 rounded-full border border-ds-primary px-5 text-sm font-bold text-acacia-700 disabled:opacity-50">Save draft</button>}
            {step < 3 ? (
              <button type="button" onClick={() => check(step + 1) && setStep(step + 1)} className="min-h-11 rounded-full bg-ds-primary px-6 text-sm font-bold text-ds-primary-ink">Next →</button>
            ) : (
              <button type="button" disabled={busy} onClick={() => submit(true)} className="min-h-11 rounded-full bg-ds-primary px-6 text-sm font-bold text-ds-primary-ink disabled:opacity-50">{busy ? 'Publishing…' : `Publish ${noun}`}</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
