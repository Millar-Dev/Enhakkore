'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CURRENCIES,
  formatMoney,
  hostDecision,
  localToUtc,
  missingDetails,
  toMinor,
  type HostContext,
  type HostField,
  type HostOption,
} from '@enhakkore/shared';
import { CropUpload } from '@/components/uploads/CropUpload';
import { ImageUpload } from '@/components/uploads/ImageUpload';
import { SearchSelect, searchWorldCities } from '@/components/ui/SearchSelect';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';

/* ==========================================================================
   Universal Hosting Builder
   --------------------------------------------------------------------------
   One builder for activities, events and trips. Choosing a kind only changes
   the questions and where the listing is published; the server decides
   whether it goes live at once or is checked first, and writes exactly one
   record (Activity, Event or Trip). Drafts save themselves as you type.
   ========================================================================== */

type Destination = 'ACTIVITY' | 'EVENT' | 'TRAVEL';
interface ConfigOption extends HostOption { categoryId: string | null; alwaysReviewed: boolean; fields: HostField[] }
interface Config {
  groups: { destination: Destination | 'OTHER'; label: string; blurb: string; icon: string }[];
  options: ConfigOption[];
  context: Omit<HostContext, 'organizerId'>;
  destinations: { id: string; name: string; country: string; region: string | null }[];
}
interface Draft { id: string; optionKey: string; destination: Destination; title: string; data: Partial<Form>; publishedId: string | null; updatedAt: string }
interface Country { id: string; code: string; name: string; slug: string; timezone: string; currency?: string }
interface City { id: string; name: string; timezone: string | null }
interface Published { type: Destination; id: string; slug: string; status: string; url: string; visibility: string; review: boolean; why: string | null; message: string }

const DAYS = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const EMPTY = {
  optionKey: '',
  destination: '' as Destination | '',
  title: '', summary: '', description: '', coverImage: null as string | null, gallery: [] as string[], videoUrl: '', tags: [] as string[], tagDraft: '',
  details: {} as Record<string, unknown>,
  scheduleType: 'ONE_TIME' as 'ONE_TIME' | 'MULTI_DAY' | 'RECURRING' | 'ONGOING',
  startDate: '', startTime: '09:00', endDate: '', endTime: '11:00', durationMinutes: 120,
  repeatEvery: 'WEEKLY' as 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'CUSTOM', repeatDays: [6] as number[], repeatUntil: '', customDates: [] as string[], customDraft: '',
  registrationDeadline: '',
  mode: 'IN_PERSON' as 'IN_PERSON' | 'ONLINE', countryId: '', region: '', cityId: '', venue: '', meetingPoint: '', directions: '', privateLocation: '', onlineDetails: '',
  paid: false, price: '', currency: 'TZS', paymentInstructions: '', capacity: '', minParticipants: '',
  joinMode: 'OPEN' as 'OPEN' | 'APPROVAL' | 'INVITE', waitlist: true, ageRestriction: '', eligibility: '', requirements: '', cancellationTerms: '',
  hostType: 'INDIVIDUAL' as 'INDIVIDUAL' | 'COMMUNITY' | 'CLUB' | 'ORGANISATION', communityId: '', displayName: '', organiserPhone: '', coHosts: [] as string[], coHostDraft: '',
  chatEnabled: false, attendeesVisible: true, verification: 'NONE' as 'NONE' | 'QR' | 'MANUAL',
  tripDestinationId: '', durationDays: '3', durationNights: '2', tripStyle: 'COMFORT' as 'BUDGET' | 'COMFORT' | 'LUXURY',
  departures: [] as { startDate: string; endDate: string; capacity: string }[],
  acceptedRules: false,
};
type Form = typeof EMPTY;

const SECTIONS = ['basics', 'media', 'when', 'where', 'join', 'details', 'host', 'extras'] as const;
type Section = (typeof SECTIONS)[number];
const SECTION_LABEL: Record<Section, [string, string]> = {
  basics: ['Basics', 'Title and what it is'],
  media: ['Photos & video', 'A cover makes it stand out'],
  when: ['Date & time', 'Once, several days or repeating'],
  where: ['Location', 'Country, city and meeting point'],
  join: ['Participation', 'Price, places and who can join'],
  details: ['Details', 'Questions for this kind of listing'],
  host: ['Host', 'Who runs it'],
  extras: ['Extra options', 'Chat, attendee list and check-in'],
};

const chip = (on: boolean) =>
  `min-h-10 rounded-full px-3.5 text-[0.82rem] font-semibold transition active:scale-[0.97] ${on ? 'bg-[#0b1f3a] text-[#f5e7c4] shadow-[0_6px_16px_-10px_rgba(11,31,58,0.9)]' : 'border border-[#e3dccb] bg-white text-[#3b4658] hover:border-[#c9a24a]'}`;
const field = 'h-11 w-full rounded-xl border border-[#e3dccb] bg-white px-3 text-[0.92rem] text-[#0b1f3a] outline-none transition placeholder:text-[#9aa1ad] focus:border-[#c9a24a] focus:ring-2 focus:ring-[#c9a24a]/25';
const area = `${field} h-auto min-h-[6rem] py-2.5`;

function Label({ text, hint, error, children, req }: { text: string; hint?: string; error?: string; children: React.ReactNode; req?: boolean }) {
  return (
    <label className="grid gap-1 text-[0.8rem] font-semibold text-[#3b4658]">
      <span>{text}{req && <span className="text-[#b8862b]"> *</span>}</span>
      {children}
      {hint && <span className="text-[0.74rem] font-normal text-[#6b7383]">{hint}</span>}
      {error && <span className="text-[0.74rem] font-semibold text-[#be123c]">{error}</span>}
    </label>
  );
}

const when = (iso: string | null, zone: string) => (iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone }) : '');

export function HostBuilder() {
  const { status, user } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [config, setConfig] = useState<Config | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [f, setF] = useState<Form>(EMPTY);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [open, setOpen] = useState<Section | null>('basics');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [group, setGroup] = useState<Destination | 'OTHER' | null>(() => {
    const g = params.get('group');
    return g === 'ACTIVITY' || g === 'EVENT' || g === 'TRAVEL' || g === 'OTHER' ? g : null;
  });
  const dirty = useRef(false);

  const set = useCallback(<K extends keyof Form>(key: K, value: Form[K]) => {
    dirty.current = true;
    setF((cur) => ({ ...cur, [key]: value }));
  }, []);

  /* ---------------------------- Load everything ---------------------------- */
  useEffect(() => {
    if (status !== 'authenticated') return;
    api.get<Config>('/host/builder/config').then(setConfig).catch(() => setLoadError('The builder could not load. Check your connection and try again.'));
    api.get<{ items: Draft[] }>('/host/builder/drafts').then((r) => setDrafts(r.items.filter((d) => !d.publishedId))).catch(() => undefined);
    api.get<Country[]>('/public/countries').then(setCountries).catch(() => undefined);
  }, [status]);

  // Start from ?kind=running or resume ?draft=…
  useEffect(() => {
    const kind = params.get('kind');
    if (kind && config && !f.optionKey && config.options.some((o) => o.key === kind)) choose(kind);
    const resume = params.get('draft');
    if (resume && !draftId && drafts.length) {
      const d = drafts.find((x) => x.id === resume);
      if (d) loadDraft(d);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, drafts]);

  useEffect(() => {
    if (user?.phone) setF((cur) => (cur.organiserPhone ? cur : { ...cur, organiserPhone: user.phone ?? '' }));
  }, [user?.phone]);

  // Default country: the member's own, otherwise the first in the list (never assumed).
  useEffect(() => {
    if (f.countryId || !countries.length) return;
    const mine = user?.country ? countries.find((c) => c.name === user.country || c.code === user.country) : null;
    if (mine) setF((cur) => ({ ...cur, countryId: mine.id, currency: mine.currency || cur.currency }));
  }, [countries, user?.country, f.countryId]);

  const country = countries.find((c) => c.id === f.countryId);
  useEffect(() => {
    if (!country) return setCities([]);
    api.get<{ cities: City[] }>(`/public/countries/${country.slug}`).then((d) => setCities(d.cities)).catch(() => setCities([]));
  }, [country]);

  const option = useMemo(() => config?.options.find((o) => o.key === f.optionKey) ?? null, [config, f.optionKey]);
  const destination: Destination | null = option ? (option.key.startsWith('other') && f.destination ? (f.destination as Destination) : option.destination) : null;
  const isTrip = destination === 'TRAVEL';
  const isEvent = destination === 'EVENT';
  const zone = cities.find((c) => c.id === f.cityId)?.timezone || country?.timezone || 'UTC';
  const utc = useCallback((local: string) => localToUtc(local, zone)?.toISOString() ?? '', [zone]);

  /* -------------------------------- Drafts -------------------------------- */
  function choose(key: string) {
    const opt = config?.options.find((o) => o.key === key);
    if (!opt) return;
    dirty.current = true;
    setF((cur) => ({ ...cur, optionKey: key, destination: opt.destination, details: {}, scheduleType: opt.destination === 'EVENT' && cur.scheduleType === 'RECURRING' ? 'ONE_TIME' : cur.scheduleType }));
    setOpen('basics');
    setPublished(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function loadDraft(d: Draft) {
    setF({ ...EMPTY, ...(d.data as Partial<Form>), optionKey: d.optionKey, destination: d.destination });
    setDraftId(d.id);
    setSaved('saved');
    setOpen('basics');
  }
  async function discardDraft(id: string) {
    await api.delete(`/host/builder/drafts/${id}`).catch(() => undefined);
    setDrafts((cur) => cur.filter((d) => d.id !== id));
  }

  // Autosave 1.5 s after the last change.
  useEffect(() => {
    if (!f.optionKey || !dirty.current || published) return;
    const t = setTimeout(async () => {
      dirty.current = false;
      setSaved('saving');
      const { acceptedRules: _a, ...data } = f;
      const body = { optionKey: f.optionKey, destination: destination ?? 'ACTIVITY', title: f.title, data };
      try {
        if (draftId) await api.put(`/host/builder/drafts/${draftId}`, body);
        else {
          const made = await api.post<{ id: string }>('/host/builder/drafts', body);
          setDraftId(made.id);
        }
        setSaved('saved');
      } catch {
        setSaved('error');
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [f, draftId, destination, published]);

  /* ----------------------------- Live decision ----------------------------- */
  const priceMinor = f.paid && Number(f.price) > 0 ? toMinor(Number(f.price), f.currency) : 0;
  const decision = useMemo(() => {
    if (!option || !config || !destination) return null;
    const effective = { ...option, destination };
    const d = hostDecision(effective, config.context as HostContext, { paid: priceMinor > 0, capacity: f.capacity ? Number(f.capacity) : null });
    if (d.allowed && !d.review && option.alwaysReviewed) return { ...d, review: true, why: 'This kind of listing is checked by the team before it goes live.' };
    return d;
  }, [option, config, destination, priceMinor, f.capacity]);

  /* ------------------------------ Completion ------------------------------ */
  const startIso = f.startDate ? utc(`${f.startDate}T${f.startTime || '09:00'}`) : '';
  const endIso = f.scheduleType === 'MULTI_DAY' ? (f.endDate ? utc(`${f.endDate}T${f.endTime || '18:00'}`) : '') : f.scheduleType === 'ONE_TIME' && f.startDate && f.endTime ? utc(`${f.startDate}T${f.endTime}`) : '';
  const missing = option ? missingDetails(option.fields, f.details) : [];
  const done: Record<Section, boolean> = {
    basics: f.title.trim().length >= 4 && f.description.trim().length >= 20,
    media: !!f.coverImage,
    when: isTrip ? f.departures.length > 0 : !!f.startDate && (f.scheduleType !== 'MULTI_DAY' || !!f.endDate) && (f.scheduleType !== 'RECURRING' || f.repeatEvery !== 'CUSTOM' || f.customDates.length > 0),
    where: !!f.countryId && (f.mode === 'ONLINE' ? !!f.onlineDetails.trim() : !!(f.venue.trim() || f.meetingPoint.trim() || f.privateLocation.trim())),
    join: !f.paid || (Number(f.price) > 0 && (isTrip || !!f.paymentInstructions.trim())),
    details: missing.length === 0 && (!isTrip || !!f.tripDestinationId),
    host: f.organiserPhone.trim().length >= 7,
    extras: true,
  };
  const required: Section[] = ['basics', 'when', 'where', 'join', 'details', 'host', ...(isTrip ? (['media'] as Section[]) : [])];
  const progress = Math.round((required.filter((s) => done[s]).length / required.length) * 100);

  // A preview of the dates a recurring schedule will create (same rules as the server).
  const sessionPreview = useMemo(() => {
    if (f.scheduleType !== 'RECURRING' || !f.startDate) return [];
    if (f.repeatEvery === 'CUSTOM') return [...f.customDates].sort().slice(0, 8);
    const out: string[] = [];
    const first = new Date(`${f.startDate}T12:00:00Z`);
    const until = f.repeatUntil ? new Date(`${f.repeatUntil}T23:59:59Z`) : new Date(first.getTime() + 183 * 86_400_000);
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
  }, [f.scheduleType, f.repeatEvery, f.repeatDays, f.startDate, f.repeatUntil, f.customDates]);

  /* -------------------------------- Publish -------------------------------- */
  async function publish() {
    setErrors({});
    setError(null);
    const firstOpen = required.find((s) => !done[s]);
    if (firstOpen) {
      setOpen(firstOpen);
      setError(`Finish “${SECTION_LABEL[firstOpen][0]}” first.`);
      return;
    }
    if (!f.acceptedRules) return setErrors({ acceptedRules: 'Please accept the hosting rules.' });
    if (decision && !decision.allowed) return setError(decision.reason);
    setBusy(true);
    try {
      const firstDeparture = f.departures[0];
      const result = await api.post<Published>('/host/builder/publish', {
        draftId: draftId ?? undefined,
        optionKey: f.optionKey,
        destination: option?.key.startsWith('other') ? destination : undefined,
        title: f.title, summary: f.summary, description: f.description,
        coverImage: f.coverImage ?? '', gallery: f.gallery, videoUrl: f.videoUrl, tags: f.tags, details: f.details,
        schedule: {
          type: isTrip ? 'MULTI_DAY' : f.scheduleType,
          startsAt: isTrip && firstDeparture ? utc(`${firstDeparture.startDate}T09:00`) : startIso,
          endsAt: isTrip && firstDeparture ? utc(`${firstDeparture.endDate}T18:00`) : f.scheduleType === 'ONGOING' && f.endDate ? utc(`${f.endDate}T23:59`) : endIso,
          timezone: zone,
          repeatEvery: f.scheduleType === 'RECURRING' ? f.repeatEvery : undefined,
          repeatDays: f.scheduleType === 'RECURRING' ? f.repeatDays : undefined,
          repeatUntil: f.scheduleType === 'RECURRING' && f.repeatUntil ? utc(`${f.repeatUntil}T23:59`) : '',
          customDates: f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM' ? f.customDates.map((d) => utc(`${d}T${f.startTime}`)) : undefined,
          durationMinutes: Math.max(10, Math.min(1440, Number(f.durationMinutes) || 120)),
          registrationDeadline: f.registrationDeadline ? utc(f.registrationDeadline) : '',
        },
        location: {
          mode: f.mode, countryId: f.countryId, region: f.region, cityId: f.cityId.startsWith('geo:') ? '' : f.cityId,
          venue: f.venue, meetingPoint: f.meetingPoint, directions: f.directions, privateLocation: f.privateLocation, onlineDetails: f.onlineDetails,
        },
        participation: {
          price: priceMinor, currency: f.currency, paymentInstructions: f.paymentInstructions,
          capacity: f.capacity ? Number(f.capacity) : null, minParticipants: f.minParticipants ? Number(f.minParticipants) : null,
          joinMode: f.joinMode, waitlist: f.waitlist, ageRestriction: option?.adultsOnly ? '18+' : f.ageRestriction,
          eligibility: f.eligibility, requirements: f.requirements, cancellationTerms: f.cancellationTerms,
        },
        host: { hostType: f.hostType, communityId: f.communityId, displayName: f.displayName, organiserPhone: f.organiserPhone, coHostUsernames: f.coHosts },
        settings: { chatEnabled: f.chatEnabled, attendeesVisible: f.attendeesVisible, verification: f.verification },
        trip: isTrip
          ? {
              destinationId: f.tripDestinationId, durationDays: Number(f.durationDays) || 1, durationNights: Number(f.durationNights) || 0, style: f.tripStyle,
              departures: f.departures.map((d) => ({ startDate: utc(`${d.startDate}T09:00`), endDate: utc(`${d.endDate}T18:00`), capacity: Number(d.capacity) || 12 })),
            }
          : undefined,
        acceptedRules: true,
      });
      setPublished(result);
      setDrafts((cur) => cur.filter((d) => d.id !== draftId));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (caught) {
      if (caught instanceof ApiError) {
        setErrors(caught.fields ?? {});
        setError(Object.values(caught.fields ?? {})[0] ?? caught.message);
      } else setError('Could not publish. Check your connection and try again — your draft is saved.');
    } finally {
      setBusy(false);
    }
  }

  /* -------------------------------- Screens -------------------------------- */
  if (status === 'loading') return <Shell><p className="p-6 text-sm text-[#6b7383]">Loading…</p></Shell>;
  if (status !== 'authenticated') {
    return (
      <Shell>
        <div className="mx-auto max-w-md rounded-3xl bg-white p-6 text-center shadow-[0_20px_50px_-30px_rgba(11,31,58,0.5)]">
          <p className="text-3xl" aria-hidden>✨</p>
          <h1 className="mt-2 text-xl font-bold text-[#0b1f3a]">Host on Enhakkore</h1>
          <p className="mt-1 text-sm text-[#5b6577]">Sign in to create activities, events and trips.</p>
          <Link href="/signin?next=/host" className="mt-4 inline-flex h-11 items-center rounded-full bg-[#0b1f3a] px-6 text-sm font-bold text-[#f5e7c4]">Sign in</Link>
        </div>
      </Shell>
    );
  }
  if (loadError) return <Shell><p className="rounded-2xl bg-white p-5 text-sm text-[#be123c]">{loadError}</p></Shell>;
  if (!config) return <Shell><PickerSkeleton /></Shell>;

  if (published) return <Shell><Done result={published} title={f.title} onAnother={() => { setF(EMPTY); setDraftId(null); setPublished(null); dirty.current = false; router.replace('/host'); }} /></Shell>;

  /* --------------------------- Step 1: what kind --------------------------- */
  if (!option) {
    const groups = config.groups;
    const shown = group ? config.options.filter((o) => (group === 'OTHER' ? o.key.startsWith('other') : o.destination === group && !o.key.startsWith('other'))) : [];
    return (
      <Shell>
        <div className="overflow-hidden rounded-[1.75rem] bg-[#0b1f3a] p-6 text-white md:p-8">
          <p className="text-[0.72rem] font-bold uppercase tracking-[0.18em] text-[#c9a24a]">Create & host</p>
          <h1 className="mt-1 text-2xl font-bold leading-tight md:text-3xl">What would you like to host?</h1>
          <p className="mt-1 max-w-lg text-sm text-white/70">Pick a kind and the builder shows only the questions that matter. It is published where people look for it.</p>
        </div>

        {drafts.length > 0 && (
          <section className="mt-5">
            <h2 className="text-[0.72rem] font-bold uppercase tracking-wider text-[#6b7383]">Continue a draft</h2>
            <ul className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
              {drafts.slice(0, 8).map((d) => {
                const o = config.options.find((x) => x.key === d.optionKey);
                return (
                  <li key={d.id} className="w-60 shrink-0 rounded-2xl border border-[#e8e1cf] bg-white p-3">
                    <button type="button" onClick={() => loadDraft(d)} className="block w-full text-left">
                      <span className="text-lg" aria-hidden>{o?.icon ?? '📝'}</span>
                      <span className="mt-1 block truncate font-bold text-[#0b1f3a]">{d.title || `Untitled ${o?.label.toLowerCase() ?? 'listing'}`}</span>
                      <span className="block text-[0.72rem] text-[#6b7383]">{o?.label} · saved {new Date(d.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                    </button>
                    <button type="button" onClick={() => void discardDraft(d.id)} className="mt-2 text-[0.72rem] font-semibold text-[#be123c]">Discard</button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
          {groups.map((g) => (
            <button key={g.destination} type="button" aria-expanded={group === g.destination} onClick={() => setGroup(group === g.destination ? null : g.destination)} data-testid={`host-group-${g.destination}`}
              className={`flex items-start gap-3 rounded-2xl border bg-white p-4 text-left transition ${group === g.destination ? 'border-[#c9a24a] shadow-[0_14px_30px_-20px_rgba(201,162,74,0.9)]' : 'border-[#e8e1cf] hover:border-[#c9a24a]'}`}>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#fbf5e6] text-xl" aria-hidden>{g.icon}</span>
              <span className="min-w-0"><span className="block font-bold text-[#0b1f3a]">{g.label}</span><span className="block text-[0.8rem] text-[#5b6577]">{g.blurb}</span></span>
            </button>
          ))}
        </div>

        {group && (
          <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid="host-options">
            {shown.map((o) => {
              const d = hostDecision(o, config.context as HostContext, { paid: false, capacity: null });
              return (
                <li key={o.key}>
                  <button type="button" onClick={() => choose(o.key)} data-testid={`host-option-${o.key}`}
                    className="group flex h-full w-full flex-col rounded-2xl border border-[#e8e1cf] bg-white p-3 text-left transition hover:-translate-y-0.5 hover:border-[#c9a24a] hover:shadow-[0_16px_30px_-22px_rgba(11,31,58,0.6)]">
                    <span className="text-2xl transition group-hover:scale-110" aria-hidden>{o.icon}</span>
                    <span className="mt-1.5 font-bold leading-tight text-[#0b1f3a]">{o.label}</span>
                    <span className="mt-0.5 line-clamp-2 text-[0.74rem] text-[#5b6577]">{o.blurb}</span>
                    <span className="mt-auto pt-2">
                      {!d.allowed ? <Tag tone="muted">Needs approval to host</Tag> : d.review || o.alwaysReviewed ? <Tag tone="gold">Checked before listing</Tag> : <Tag tone="green">Goes live at once</Tag>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-6 text-center text-[0.78rem] text-[#6b7383]">Voting campaigns are run by the Enhakkore team. <Link href="/account/host" className="font-semibold text-[#b8862b] underline">Manage what you host</Link></p>
      </Shell>
    );
  }

  /* ------------------------------ Step 2: build ----------------------------- */
  const sections = SECTIONS.filter((s) => !(isTrip && s === 'extras') && !(s === 'details' && !option.fields.length && !isTrip));
  const preview = (
    <Preview f={f} option={option} destination={destination!} country={country} city={cities.find((c) => c.id === f.cityId)} startIso={startIso} zone={zone} priceMinor={priceMinor} sessions={sessionPreview.length} review={!!decision?.allowed && !!decision.review} />
  );

  return (
    <Shell wide>
      {/* Top bar: kind, save state, progress */}
      <div className="sticky top-0 z-20 -mx-4 mb-4 border-b border-[#ece5d3] bg-[#fbf8f1]/95 px-4 py-2.5 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <button type="button" onClick={() => { setF((cur) => ({ ...cur, optionKey: '' })); setGroup(option.destination); }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[#e3dccb] bg-white text-[#0b1f3a]" aria-label="Change what you are hosting">‹</button>
          <span className="text-xl" aria-hidden>{option.icon}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[0.92rem] font-bold text-[#0b1f3a]">{f.title || `New ${option.label.toLowerCase()}`}</p>
            <p className="text-[0.7rem] text-[#6b7383]" aria-live="polite">{{ idle: 'Draft not saved yet', saving: 'Saving…', saved: 'Draft saved', error: 'Not saved — check your connection' }[saved]} · {progress}% ready</p>
          </div>
          <button type="button" onClick={() => setPreviewOpen(true)} className="h-9 rounded-full border border-[#0b1f3a] px-3.5 text-[0.8rem] font-bold text-[#0b1f3a] lg:hidden">Preview</button>
        </div>
        <div className="mx-auto mt-2 h-1 max-w-6xl overflow-hidden rounded-full bg-[#ece5d3]"><div className="h-full rounded-full bg-gradient-to-r from-[#c9a24a] to-[#e4c77f] transition-all duration-500" style={{ width: `${progress}%` }} /></div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid content-start gap-2.5">
          {option.key.startsWith('other') && (
            <div className="rounded-2xl border border-[#e8e1cf] bg-white p-4">
              <p className="text-[0.8rem] font-semibold text-[#3b4658]">Where should it appear?</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {([['ACTIVITY', 'Explore › Activities'], ['EVENT', 'Explore › Events'], ...(config.context.verifiedOrganizer ? [['TRAVEL', 'Travel']] : [])] as [Destination, string][]).map(([d, label]) => (
                  <button key={d} type="button" className={chip(destination === d)} onClick={() => set('destination', d)}>{label}</button>
                ))}
              </div>
            </div>
          )}

          {decision && !decision.allowed && (
            <div className="rounded-2xl border border-[#f1c9cf] bg-[#fff5f6] p-4 text-sm text-[#7a1b2a]">
              <p className="font-bold">You can’t publish this yet</p>
              <p className="mt-0.5">{decision.reason}</p>
              {decision.apply && <Link href="/experiences/host" className="mt-2 inline-flex h-9 items-center rounded-full bg-[#0b1f3a] px-4 text-[0.8rem] font-bold text-[#f5e7c4]">Apply as {decision.apply === 'TRAVEL' ? 'a travel organiser' : 'an organiser'}</Link>}
            </div>
          )}

          {sections.map((s, index) => (
            <Accordion key={s} id={s} index={index + 1} title={SECTION_LABEL[s][0]} subtitle={SECTION_LABEL[s][1]} done={done[s]} optional={!required.includes(s)} open={open === s} onToggle={() => setOpen(open === s ? null : s)}>
              {s === 'basics' && (
                <>
                  <Label text="Title" req error={errors.title}><input value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={160} className={field} placeholder={isTrip ? 'Three days in the Usambara mountains' : isEvent ? 'Founders Breakfast: Building in Africa' : 'Saturday sunrise run'} /></Label>
                  <Label text="One-line summary" hint="Shown on cards and share previews."><input value={f.summary} onChange={(e) => set('summary', e.target.value)} maxLength={300} className={field} placeholder="What it is in one sentence" /></Label>
                  <Label text="Description" req error={errors.description} hint={`${f.description.trim().length} characters${isTrip ? ' · at least 80 for trips' : ''}`}><textarea value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={8000} rows={5} className={area} placeholder="What happens, who it is for, what to expect." /></Label>
                  <Label text="Tags" hint="Up to 10 — help people find it.">
                    <div className="flex gap-2">
                      <input value={f.tagDraft} onChange={(e) => set('tagDraft', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }} maxLength={40} className={field} placeholder="e.g. beginners" />
                      <button type="button" onClick={addTag} className="h-11 shrink-0 rounded-xl bg-[#0b1f3a] px-4 text-sm font-bold text-[#f5e7c4]">Add</button>
                    </div>
                    {f.tags.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{f.tags.map((t) => <button key={t} type="button" onClick={() => set('tags', f.tags.filter((x) => x !== t))} className="rounded-full bg-[#fbf5e6] px-2.5 py-1 text-[0.74rem] font-semibold text-[#7a5a14]">#{t} ✕</button>)}</div>}
                  </Label>
                </>
              )}

              {s === 'media' && (
                <>
                  <CropUpload label={isTrip ? 'Cover photo *' : 'Cover photo'} kind="TRIP_IMAGE" aspect={16 / 9} outputWidth={1600} value={f.coverImage} onChange={(url) => set('coverImage', url)} />
                  <ImageUpload label="More photos" hint="Up to 8. Drag to add several at once." value={f.gallery} onChange={(urls) => set('gallery', urls)} max={8} kind="TRIP_IMAGE" />
                  <Label text="Video link" hint="YouTube, Vimeo or another public link."><input type="url" value={f.videoUrl} onChange={(e) => set('videoUrl', e.target.value)} className={field} placeholder="https://" /></Label>
                </>
              )}

              {s === 'when' && (isTrip ? (
                <TripDates f={f} set={set} />
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    {([['ONE_TIME', 'One time'], ['MULTI_DAY', 'Several days'], ...(isEvent ? [] : [['RECURRING', 'Repeats'], ['ONGOING', 'Ongoing']])] as [Form['scheduleType'], string][]).map(([v, label]) => (
                      <button key={v} type="button" className={chip(f.scheduleType === v)} onClick={() => set('scheduleType', v)}>{label}</button>
                    ))}
                  </div>
                  {f.scheduleType === 'RECURRING' && (
                    <div className="grid gap-3 rounded-xl bg-[#fbf8f1] p-3">
                      <div className="flex flex-wrap gap-2">{(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM'] as const).map((v) => <button key={v} type="button" className={chip(f.repeatEvery === v)} onClick={() => set('repeatEvery', v)}>{{ WEEKLY: 'Weekly', FORTNIGHTLY: 'Every 2 weeks', MONTHLY: 'Monthly', CUSTOM: 'Pick dates' }[v]}</button>)}</div>
                      {(f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY') && (
                        <div className="flex flex-wrap gap-1.5" aria-label="Repeat on">
                          {DAYS.map(([label, day]) => <button key={label} type="button" aria-pressed={f.repeatDays.includes(day)} className={`h-10 w-12 rounded-xl text-[0.8rem] font-bold ${f.repeatDays.includes(day) ? 'bg-[#c9a24a] text-[#0b1f3a]' : 'border border-[#e3dccb] bg-white text-[#3b4658]'}`} onClick={() => set('repeatDays', f.repeatDays.includes(day) ? f.repeatDays.filter((d) => d !== day) : [...f.repeatDays, day])}>{label}</button>)}
                        </div>
                      )}
                      {f.repeatEvery === 'CUSTOM' && (
                        <div>
                          <div className="flex gap-2"><input type="date" value={f.customDraft} onChange={(e) => set('customDraft', e.target.value)} className={field} /><button type="button" className="h-11 shrink-0 rounded-xl bg-[#0b1f3a] px-4 text-sm font-bold text-[#f5e7c4]" onClick={() => f.customDraft && !f.customDates.includes(f.customDraft) && setF((cur) => ({ ...cur, customDates: [...cur.customDates, cur.customDraft].sort(), customDraft: '', startDate: cur.startDate || cur.customDraft }))}>Add</button></div>
                          <div className="mt-2 flex flex-wrap gap-1.5">{f.customDates.map((d) => <button key={d} type="button" onClick={() => set('customDates', f.customDates.filter((x) => x !== d))} className="rounded-full bg-white px-2.5 py-1 text-[0.74rem] font-semibold">{d} ✕</button>)}</div>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Label text={f.scheduleType === 'RECURRING' ? 'First date' : f.scheduleType === 'MULTI_DAY' ? 'First day' : 'Date'} req error={errors['schedule.startsAt']}><input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} className={field} /></Label>
                    <Label text="Starts at"><input type="time" value={f.startTime} onChange={(e) => set('startTime', e.target.value)} className={field} /></Label>
                    {f.scheduleType === 'ONE_TIME' && <Label text="Ends at"><input type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} className={field} /></Label>}
                    {f.scheduleType === 'MULTI_DAY' && <><Label text="Last day" req error={errors['schedule.endsAt']}><input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} className={field} /></Label><Label text="Ends at"><input type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} className={field} /></Label></>}
                    {f.scheduleType === 'RECURRING' && <><Label text="Each session lasts" hint="Minutes"><input type="number" min={10} max={1440} value={f.durationMinutes} onChange={(e) => set('durationMinutes', Number(e.target.value))} className={field} /></Label>{f.repeatEvery !== 'CUSTOM' && <Label text="Repeat until" hint="Sessions are created up to six months ahead."><input type="date" value={f.repeatUntil} min={f.startDate} onChange={(e) => set('repeatUntil', e.target.value)} className={field} /></Label>}</>}
                    {f.scheduleType === 'ONGOING' && <Label text="Ends on" hint="Leave empty to run until you end it."><input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} className={field} /></Label>}
                  </div>
                  {sessionPreview.length > 0 && (
                    <div className="rounded-xl bg-[#fbf5e6] p-3">
                      <p className="text-[0.74rem] font-bold text-[#7a5a14]">One listing · each date has its own registration</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">{sessionPreview.map((d) => <span key={d} className="rounded-lg bg-white px-2 py-1 text-[0.72rem] font-semibold text-[#0b1f3a]">{DAY_NAMES[new Date(`${d}T12:00:00Z`).getUTCDay()]} {d.slice(8)}/{d.slice(5, 7)}</span>)}{sessionPreview.length === 8 && <span className="px-1 text-[0.72rem] text-[#7a5a14]">…</span>}</div>
                    </div>
                  )}
                  <Label text="Registration closes" hint="Optional."><input type="datetime-local" value={f.registrationDeadline} onChange={(e) => set('registrationDeadline', e.target.value)} className={field} /></Label>
                  <p className="text-[0.72rem] text-[#6b7383]">Times are in {zone.replace(/_/g, ' ')} (the city’s time zone).</p>
                </>
              ))}

              {s === 'where' && (
                <>
                  {!isTrip && <div className="flex gap-2">{(['IN_PERSON', 'ONLINE'] as const).map((m) => <button key={m} type="button" className={chip(f.mode === m)} onClick={() => set('mode', m)}>{m === 'ONLINE' ? '💻 Online' : '📍 In person'}</button>)}</div>}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Label text="Country" req error={errors['location.countryId']}><SearchSelect ariaLabel="Country" placeholder="Type a country…" value={f.countryId} options={countries.map((c) => ({ value: c.id, label: c.name }))} onChange={(next) => { const c = countries.find((x) => x.id === next); dirty.current = true; setF((cur) => ({ ...cur, countryId: next, cityId: '', region: '', currency: c?.currency || cur.currency })); }} /></Label>
                    <Label text="Region / state"><input value={f.region} onChange={(e) => set('region', e.target.value)} maxLength={120} className={field} placeholder="Optional" /></Label>
                    <Label text="City">
                      <SearchSelect ariaLabel="City" placeholder="Type a city…" value={f.cityId} emptyLabel="No particular city" options={cities.map((c) => ({ value: c.id, label: c.name }))}
                        remote={country ? (q) => searchWorldCities((path) => api.get(path), country.code, q) : undefined}
                        onChange={async (next) => {
                          if (!next.startsWith('geo:')) return set('cityId', next);
                          try {
                            const city = await api.post<City>('/community/geo/city', { country: country?.code, geonameId: Number(next.slice(4)) });
                            setCities((cur) => [...cur.filter((c) => c.id !== city.id), city]);
                            set('cityId', city.id);
                          } catch { setError('Could not add that city. Choose another, or leave it empty.'); }
                        }} />
                    </Label>
                    {f.mode === 'IN_PERSON' && <Label text="Venue" hint="A public venue name."><input value={f.venue} onChange={(e) => set('venue', e.target.value)} maxLength={200} className={field} placeholder="e.g. National Stadium" /></Label>}
                  </div>
                  {f.mode === 'IN_PERSON' ? (
                    <>
                      <Label text="Public meeting point" error={errors['location.meetingPoint']} hint="Shown to everyone. Never a home address."><input value={f.meetingPoint} onChange={(e) => set('meetingPoint', e.target.value)} maxLength={200} className={field} placeholder="e.g. Main gate, by the flags" /></Label>
                      <Label text="Directions" hint="Optional. How to find it."><textarea value={f.directions} onChange={(e) => set('directions', e.target.value)} maxLength={1000} rows={2} className={area} /></Label>
                      <div className="rounded-xl border border-dashed border-[#d9cfb5] bg-[#fdfbf6] p-3">
                        <Label text="🔒 Private location" hint="Only people whose place is confirmed see this. Leave the public point general."><input value={f.privateLocation} onChange={(e) => set('privateLocation', e.target.value)} maxLength={300} className={field} placeholder="Exact address or room" /></Label>
                      </div>
                    </>
                  ) : (
                    <Label text="Online link or instructions" req error={errors['location.onlineDetails']} hint="Shared only with confirmed participants."><input value={f.onlineDetails} onChange={(e) => set('onlineDetails', e.target.value)} maxLength={500} className={field} placeholder="Meeting link or platform" /></Label>
                  )}
                </>
              )}

              {s === 'join' && (
                <>
                  <div className="flex gap-2">
                    <button type="button" className={chip(!f.paid)} onClick={() => set('paid', false)}>Free</button>
                    <button type="button" className={chip(f.paid)} onClick={() => set('paid', true)}>Paid</button>
                  </div>
                  {f.paid && (
                    <div className="grid gap-3 rounded-xl bg-[#fbf8f1] p-3">
                      <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
                        <Label text="Currency"><select value={f.currency} onChange={(e) => set('currency', e.target.value)} className={field}>{Object.keys(CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}</select></Label>
                        <Label text={isTrip ? 'Price per person' : 'Price'} req><input type="number" inputMode="decimal" min={0} value={f.price} onChange={(e) => set('price', e.target.value)} className={field} placeholder="0" /></Label>
                      </div>
                      {!isTrip && <Label text="How people pay" req hint="Places are confirmed only after the payment is checked. Enhakkore does not collect the money."><textarea value={f.paymentInstructions} onChange={(e) => set('paymentInstructions', e.target.value)} maxLength={1000} rows={2} className={area} placeholder="e.g. Mobile money to the organiser’s business number; send the reference" /></Label>}
                    </div>
                  )}
                  {!isTrip && (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <Label text="Maximum people" hint="Empty = no limit."><input type="number" min={1} value={f.capacity} onChange={(e) => set('capacity', e.target.value)} className={field} /></Label>
                        <Label text="Minimum to run" hint="Optional."><input type="number" min={1} value={f.minParticipants} onChange={(e) => set('minParticipants', e.target.value)} className={field} /></Label>
                      </div>
                      <div>
                        <p className="mb-1.5 text-[0.8rem] font-semibold text-[#3b4658]">Who can join</p>
                        <div className="grid gap-2 sm:grid-cols-3">
                          {([['OPEN', 'Anyone', 'In at once'], ['APPROVAL', 'By request', 'You accept each person'], ['INVITE', 'Invite only', 'Private link, hidden from Explore']] as const).map(([v, t, d]) => (
                            <button key={v} type="button" onClick={() => set('joinMode', v)} className={`rounded-xl border p-3 text-left ${f.joinMode === v ? 'border-[#c9a24a] bg-[#fbf5e6]' : 'border-[#e3dccb] bg-white'}`}><span className="block text-[0.85rem] font-bold text-[#0b1f3a]">{t}</span><span className="block text-[0.72rem] text-[#6b7383]">{d}</span></button>
                          ))}
                        </div>
                      </div>
                      <Toggle on={f.waitlist} onChange={(v) => set('waitlist', v)} label="Waitlist when full" />
                    </>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {option.adultsOnly ? <p className="rounded-xl bg-[#fbf5e6] p-3 text-[0.78rem] font-semibold text-[#7a5a14] sm:col-span-2">18+ only — marked on the listing automatically.</p> : <Label text="Age restriction"><input value={f.ageRestriction} onChange={(e) => set('ageRestriction', e.target.value)} maxLength={60} className={field} placeholder="e.g. 16+" /></Label>}
                    <Label text="Who it’s for"><input value={f.eligibility} onChange={(e) => set('eligibility', e.target.value)} maxLength={500} className={field} placeholder="e.g. Women founders, all levels" /></Label>
                  </div>
                  <Label text="Requirements"><textarea value={f.requirements} onChange={(e) => set('requirements', e.target.value)} maxLength={1000} rows={2} className={area} placeholder="What to bring or prepare" /></Label>
                  <Label text="Cancellation terms"><textarea value={f.cancellationTerms} onChange={(e) => set('cancellationTerms', e.target.value)} maxLength={2000} rows={2} className={area} /></Label>
                </>
              )}

              {s === 'details' && (
                <>
                  {isTrip && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Label text="Destination" req><SearchSelect ariaLabel="Destination" placeholder="Choose a destination…" value={f.tripDestinationId} options={config.destinations.map((d) => ({ value: d.id, label: `${d.name}${d.region ? `, ${d.region}` : ''}` }))} onChange={(v) => set('tripDestinationId', v)} /></Label>
                      <Label text="Style"><select value={f.tripStyle} onChange={(e) => set('tripStyle', e.target.value as Form['tripStyle'])} className={field}><option value="BUDGET">Budget</option><option value="COMFORT">Comfort</option><option value="LUXURY">Luxury</option></select></Label>
                      <Label text="Days"><input type="number" min={1} max={60} value={f.durationDays} onChange={(e) => set('durationDays', e.target.value)} className={field} /></Label>
                      <Label text="Nights"><input type="number" min={0} max={60} value={f.durationNights} onChange={(e) => set('durationNights', e.target.value)} className={field} /></Label>
                    </div>
                  )}
                  {option.fields.map((fd) => <DetailField key={fd.key} field={fd} value={f.details[fd.key]} missing={missing.some((m) => m.key === fd.key)} onChange={(v) => set('details', { ...f.details, [fd.key]: v })} />)}
                </>
              )}

              {s === 'host' && (
                <>
                  <div className="flex flex-wrap gap-2">{(['INDIVIDUAL', 'COMMUNITY', 'CLUB', 'ORGANISATION'] as const).map((v) => <button key={v} type="button" className={chip(f.hostType === v)} onClick={() => set('hostType', v)}>{{ INDIVIDUAL: 'Me', COMMUNITY: 'A community', CLUB: 'A club', ORGANISATION: 'An organisation' }[v]}</button>)}</div>
                  {f.hostType !== 'INDIVIDUAL' && <Label text="Display name" hint="How the host appears on the listing."><input value={f.displayName} onChange={(e) => set('displayName', e.target.value)} maxLength={120} className={field} /></Label>}
                  <Label text="Your phone or WhatsApp" req error={errors['host.organiserPhone']} hint="Only the Enhakkore team sees it — never participants."><input type="tel" value={f.organiserPhone} onChange={(e) => set('organiserPhone', e.target.value)} maxLength={30} className={field} /></Label>
                  {!isTrip && (
                    <Label text="Co-hosts" hint="Up to 5 members, by username." error={errors['host.coHostUsernames']}>
                      <div className="flex gap-2">
                        <input value={f.coHostDraft} onChange={(e) => set('coHostDraft', e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCoHost(); } }} className={field} placeholder="@username" />
                        <button type="button" onClick={addCoHost} className="h-11 shrink-0 rounded-xl bg-[#0b1f3a] px-4 text-sm font-bold text-[#f5e7c4]">Add</button>
                      </div>
                      {f.coHosts.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{f.coHosts.map((u) => <button key={u} type="button" onClick={() => set('coHosts', f.coHosts.filter((x) => x !== u))} className="rounded-full bg-[#eef1f6] px-2.5 py-1 text-[0.74rem] font-semibold text-[#0b1f3a]">@{u} ✕</button>)}</div>}
                    </Label>
                  )}
                </>
              )}

              {s === 'extras' && (
                <>
                  <Toggle on={f.chatEnabled} onChange={(v) => set('chatEnabled', v)} label="Group chat for confirmed participants" hint="Off by default — turn it on only if you want one." />
                  <Toggle on={f.attendeesVisible} onChange={(v) => set('attendeesVisible', v)} label="Show who is going" hint="Participants can still hide themselves." />
                  <div>
                    <p className="mb-1.5 text-[0.8rem] font-semibold text-[#3b4658]">Check-in</p>
                    <div className="flex flex-wrap gap-2">{(['NONE', 'QR', 'MANUAL'] as const).map((v) => <button key={v} type="button" className={chip(f.verification === v)} onClick={() => set('verification', v)}>{{ NONE: 'None', QR: 'QR pass', MANUAL: 'By name' }[v]}</button>)}</div>
                  </div>
                </>
              )}
            </Accordion>
          ))}

          {/* Publish */}
          <div className="mt-2 rounded-2xl bg-[#0b1f3a] p-4 text-white md:p-5">
            <p className="text-[0.72rem] font-bold uppercase tracking-[0.16em] text-[#c9a24a]">Preview & publish</p>
            <p className="mt-1 text-sm text-white/80">
              {decision && !decision.allowed ? decision.reason
                : decision?.review ? `${decision.why ?? 'The team checks it first.'} You’ll be notified when it is live.`
                : f.joinMode === 'INVITE' ? 'Goes live privately — only people with the link can see it.'
                : `Goes live at once in ${isTrip ? 'Travel' : isEvent ? 'Explore › Events' : 'Explore › Activities'}.`}
            </p>
            <label className="mt-3 flex items-start gap-3 text-[0.82rem] text-white/90">
              <input type="checkbox" checked={f.acceptedRules} onChange={(e) => set('acceptedRules', e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#c9a24a]" />
              <span>I’ll keep participants safe, use a public meeting point, and follow the <Link href="/legal" className="underline">community rules</Link>.</span>
            </label>
            {errors.acceptedRules && <p className="mt-1 text-[0.74rem] font-semibold text-[#ffb4c0]">{errors.acceptedRules}</p>}
            {error && <p role="alert" className="mt-3 rounded-xl bg-white/10 p-3 text-[0.82rem] text-[#ffd5dc]">{error}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy || (!!decision && !decision.allowed)} onClick={() => void publish()} data-testid="host-publish" className="h-12 flex-1 rounded-full bg-gradient-to-r from-[#c9a24a] to-[#e4c77f] px-6 text-[0.95rem] font-bold text-[#0b1f3a] shadow-[0_12px_28px_-14px_rgba(201,162,74,0.9)] transition active:scale-[0.98] disabled:opacity-50">
                {busy ? 'Publishing…' : decision?.allowed && decision.review ? 'Send for review' : 'Publish'}
              </button>
              <button type="button" onClick={() => setPreviewOpen(true)} className="h-12 rounded-full border border-white/30 px-5 text-sm font-bold lg:hidden">Preview</button>
            </div>
          </div>
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <p className="mb-2 text-center text-[0.7rem] font-bold uppercase tracking-wider text-[#6b7383]">Live preview</p>
            {preview}
          </div>
        </aside>
      </div>

      {previewOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0b1f3a]/60 backdrop-blur-sm lg:hidden" role="dialog" aria-modal="true" aria-label="Preview" onClick={() => setPreviewOpen(false)}>
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[1.75rem] bg-[#fbf8f1] p-4 pb-8" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#d9cfb5]" />
            {preview}
            <button type="button" onClick={() => setPreviewOpen(false)} className="mt-4 h-11 w-full rounded-full bg-[#0b1f3a] text-sm font-bold text-[#f5e7c4]">Keep editing</button>
          </div>
        </div>
      )}
    </Shell>
  );

  function addTag() {
    const t = f.tagDraft.trim().replace(/^#/, '');
    if (!t || f.tags.includes(t) || f.tags.length >= 10) return set('tagDraft', '');
    dirty.current = true;
    setF((cur) => ({ ...cur, tags: [...cur.tags, t], tagDraft: '' }));
  }
  function addCoHost() {
    const u = f.coHostDraft.trim().replace(/^@/, '').toLowerCase();
    if (!u || f.coHosts.includes(u) || f.coHosts.length >= 5) return set('coHostDraft', '');
    dirty.current = true;
    setF((cur) => ({ ...cur, coHosts: [...cur.coHosts, u], coHostDraft: '' }));
  }
}

/* ============================== Pieces ============================== */

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return <div className={`min-h-[70vh] bg-[#fbf8f1] px-4 pb-16 pt-4 ${wide ? '' : ''}`}><div className={wide ? '' : 'mx-auto max-w-3xl'}>{children}</div></div>;
}

function Tag({ tone, children }: { tone: 'green' | 'gold' | 'muted'; children: React.ReactNode }) {
  const cls = { green: 'bg-[#e8f6ee] text-[#16794a]', gold: 'bg-[#fbf1d9] text-[#7a5a14]', muted: 'bg-[#f0f1f4] text-[#5b6577]' }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[0.66rem] font-bold ${cls}`}>{children}</span>;
}

function Accordion({ id, index, title, subtitle, done, optional, open, onToggle, children }: { id: string; index: number; title: string; subtitle: string; done: boolean; optional: boolean; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section className={`overflow-hidden rounded-2xl border bg-white transition ${open ? 'border-[#c9a24a] shadow-[0_18px_40px_-28px_rgba(11,31,58,0.55)]' : 'border-[#e8e1cf]'}`} data-testid={`host-section-${id}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[0.8rem] font-bold transition ${done ? 'bg-[#1f9a55] text-white' : open ? 'bg-[#0b1f3a] text-[#f5e7c4]' : 'bg-[#f3eee2] text-[#6b7383]'}`}>{done ? '✓' : index}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold text-[#0b1f3a]">{title}{optional && <span className="ml-1.5 text-[0.7rem] font-semibold text-[#9aa1ad]">optional</span>}</span>
          <span className="block truncate text-[0.74rem] text-[#6b7383]">{subtitle}</span>
        </span>
        <span className={`text-[#9aa1ad] transition ${open ? 'rotate-180' : ''}`} aria-hidden>⌄</span>
      </button>
      <div className={`grid transition-[grid-template-rows] duration-300 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden"><div className="grid gap-3.5 border-t border-[#f1ebdd] px-4 pb-4 pt-3.5">{children}</div></div>
      </div>
    </section>
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-11 w-full items-center gap-3 text-left">
      <span className="min-w-0 flex-1"><span className="block text-[0.86rem] font-semibold text-[#0b1f3a]">{label}</span>{hint && <span className="block text-[0.72rem] text-[#6b7383]">{hint}</span>}</span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-[#c9a24a]' : 'bg-[#dcd6c8]'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-[1.4rem]' : 'left-0.5'}`} /></span>
    </button>
  );
}

function DetailField({ field: fd, value, onChange, missing }: { field: HostField; value: unknown; onChange: (v: unknown) => void; missing: boolean }) {
  const [draft, setDraft] = useState('');
  const err = missing ? 'Required.' : undefined;
  if (fd.type === 'toggle') return <Toggle on={!!value} onChange={onChange} label={fd.label} hint={fd.help} />;
  if (fd.type === 'chips') {
    const list = Array.isArray(value) ? (value as string[]) : typeof value === 'string' ? [value] : [];
    return (
      <Label text={fd.label} req={fd.required} hint={fd.help} error={err}>
        <div className="flex flex-wrap gap-1.5">{fd.options?.map((o) => <button key={o} type="button" className={chip(list.includes(o))} onClick={() => onChange(list.includes(o) ? list.filter((x) => x !== o) : [...list, o])}>{o}</button>)}</div>
      </Label>
    );
  }
  if (fd.type === 'select') return <Label text={fd.label} req={fd.required} hint={fd.help} error={err}><select value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} className={field}><option value="">Choose…</option>{fd.options?.map((o) => <option key={o}>{o}</option>)}</select></Label>;
  if (fd.type === 'number') return <Label text={`${fd.label}${fd.unit ? ` (${fd.unit})` : ''}`} req={fd.required} hint={fd.help} error={err}><input type="number" min={fd.min} max={fd.max} value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} className={field} placeholder={fd.placeholder} /></Label>;
  if (fd.type === 'textarea') return <Label text={fd.label} req={fd.required} hint={fd.help} error={err}><textarea value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} rows={3} className={area} placeholder={fd.placeholder} /></Label>;
  if (fd.type === 'list') {
    const list = Array.isArray(value) ? (value as string[]) : [];
    const add = () => { const v = draft.trim(); if (v && !list.includes(v) && list.length < 30) onChange([...list, v]); setDraft(''); };
    return (
      <Label text={fd.label} req={fd.required} hint={fd.help} error={err}>
        <div className="flex gap-2"><input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} className={field} placeholder={fd.placeholder} /><button type="button" onClick={add} className="h-11 shrink-0 rounded-xl bg-[#0b1f3a] px-4 text-sm font-bold text-[#f5e7c4]">Add</button></div>
        {list.length > 0 && <ul className="mt-2 grid gap-1">{list.map((v) => <li key={v} className="flex items-center justify-between rounded-lg bg-[#fbf8f1] px-3 py-1.5 text-[0.82rem]"><span className="min-w-0 truncate">{v}</span><button type="button" onClick={() => onChange(list.filter((x) => x !== v))} className="text-[#be123c]" aria-label={`Remove ${v}`}>✕</button></li>)}</ul>}
      </Label>
    );
  }
  return <Label text={fd.label} req={fd.required} hint={fd.help} error={err}><input value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} className={field} placeholder={fd.placeholder} /></Label>;
}

function TripDates({ f, set }: { f: Form; set: <K extends keyof Form>(key: K, value: Form[K]) => void }) {
  const [d, setD] = useState({ startDate: '', endDate: '', capacity: '12' });
  return (
    <>
      <p className="text-[0.8rem] text-[#5b6577]">Add each departure. Travellers book a seat on one of them.</p>
      <div className="grid gap-2 rounded-xl bg-[#fbf8f1] p-3 sm:grid-cols-[1fr_1fr_6rem_auto]">
        <Label text="Leaves"><input type="date" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} className={field} /></Label>
        <Label text="Returns"><input type="date" value={d.endDate} min={d.startDate} onChange={(e) => setD({ ...d, endDate: e.target.value })} className={field} /></Label>
        <Label text="Seats"><input type="number" min={1} max={200} value={d.capacity} onChange={(e) => setD({ ...d, capacity: e.target.value })} className={field} /></Label>
        <button type="button" disabled={!d.startDate || !d.endDate || d.endDate < d.startDate} onClick={() => { set('departures', [...f.departures, d].sort((a, b) => a.startDate.localeCompare(b.startDate))); setD({ startDate: '', endDate: '', capacity: d.capacity }); }} className="h-11 self-end rounded-xl bg-[#0b1f3a] px-4 text-sm font-bold text-[#f5e7c4] disabled:opacity-40">Add</button>
      </div>
      {f.departures.length > 0 && (
        <ul className="grid gap-1.5">
          {f.departures.map((x, i) => <li key={`${x.startDate}-${i}`} className="flex items-center justify-between rounded-xl border border-[#e8e1cf] bg-white px-3 py-2 text-[0.84rem]"><span><strong>{x.startDate}</strong> → {x.endDate} · {x.capacity} seats</span><button type="button" onClick={() => set('departures', f.departures.filter((_, j) => j !== i))} className="text-[#be123c]" aria-label="Remove departure">✕</button></li>)}
        </ul>
      )}
    </>
  );
}

function Preview({ f, option, destination, country, city, startIso, zone, priceMinor, sessions, review }: { f: Form; option: ConfigOption; destination: Destination; country?: Country; city?: City; startIso: string; zone: string; priceMinor: number; sessions: number; review: boolean }) {
  const place = f.mode === 'ONLINE' ? 'Online' : [f.venue || f.meetingPoint, city?.name, country?.name].filter(Boolean).join(', ');
  const departures = f.departures;
  return (
    <div className="mx-auto w-full max-w-[320px] rounded-[2.4rem] border-[10px] border-[#0b1f3a] bg-[#0b1f3a] shadow-[0_30px_60px_-30px_rgba(11,31,58,0.8)]" data-testid="host-preview">
      <div className="overflow-hidden rounded-[1.7rem] bg-white">
        <div className="relative aspect-[16/10] bg-gradient-to-br from-[#13305a] to-[#0b1f3a]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {f.coverImage ? <img src={f.coverImage} alt="" className="h-full w-full object-cover" /> : <span className="absolute inset-0 grid place-items-center text-5xl opacity-80" aria-hidden>{option.icon}</span>}
          <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[0.66rem] font-bold text-[#0b1f3a]">{option.label}</span>
          {f.joinMode === 'INVITE' && <span className="absolute right-3 top-3 rounded-full bg-[#0b1f3a]/85 px-2.5 py-1 text-[0.66rem] font-bold text-[#f5e7c4]">🔒 Private</span>}
          {option.adultsOnly && <span className="absolute bottom-3 right-3 rounded-full bg-[#be123c] px-2 py-0.5 text-[0.66rem] font-bold text-white">18+</span>}
        </div>
        <div className="p-4">
          <p className="text-[0.66rem] font-bold uppercase tracking-wider text-[#b8862b]">{destination === 'TRAVEL' ? 'Travel' : destination === 'EVENT' ? 'Event' : 'Activity'}</p>
          <h3 className="mt-0.5 text-[1.05rem] font-bold leading-snug text-[#0b1f3a] [overflow-wrap:anywhere]">{f.title || 'Your title appears here'}</h3>
          {f.summary && <p className="mt-1 text-[0.8rem] text-[#5b6577]">{f.summary}</p>}
          <ul className="mt-3 grid gap-1.5 text-[0.78rem] text-[#3b4658]">
            <li>🗓️ {destination === 'TRAVEL' ? (departures.length ? `${departures.length} departure${departures.length > 1 ? 's' : ''} · from ${departures[0].startDate}` : 'Add departure dates') : startIso ? `${when(startIso, zone)}${sessions > 1 ? ` · ${sessions}+ sessions` : f.scheduleType === 'ONGOING' ? ' · ongoing' : ''}` : 'Pick a date'}</li>
            <li>📍 {place || 'Add a location'}{f.privateLocation && f.mode === 'IN_PERSON' ? ' · exact spot for confirmed people' : ''}</li>
            <li>🎟️ {priceMinor > 0 ? formatMoney({ amount: priceMinor, currency: f.currency }) : 'Free'}{f.capacity ? ` · ${f.capacity} places` : ''}</li>
          </ul>
          {f.tags.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{f.tags.slice(0, 4).map((t) => <span key={t} className="rounded-full bg-[#fbf5e6] px-2 py-0.5 text-[0.66rem] font-semibold text-[#7a5a14]">#{t}</span>)}</div>}
          {f.description && <p className="mt-3 line-clamp-4 text-[0.78rem] leading-relaxed text-[#5b6577]">{f.description}</p>}
          <div className="mt-4 h-10 rounded-full bg-[#0b1f3a] text-center text-[0.82rem] font-bold leading-10 text-[#f5e7c4]">{destination === 'TRAVEL' ? 'Book a seat' : f.joinMode === 'APPROVAL' ? 'Request to join' : priceMinor > 0 ? 'Get a place' : 'Join'}</div>
          {review && <p className="mt-2 text-center text-[0.66rem] font-semibold text-[#7a5a14]">Will be listed after the team’s check</p>}
        </div>
      </div>
    </div>
  );
}

function Done({ result, title, onAnother }: { result: Published; title: string; onAnother: () => void }) {
  const [copied, setCopied] = useState(false);
  const link = typeof window !== 'undefined' ? `${window.location.origin}${result.url}` : result.url;
  const live = result.status === 'PUBLISHED';
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title, url: link });
      else { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch { /* cancelled */ }
  };
  return (
    <div className="mx-auto max-w-md pt-6 text-center" data-testid="host-done">
      <div className={`mx-auto grid h-20 w-20 place-items-center rounded-full text-4xl ${live ? 'bg-[#e8f6ee]' : 'bg-[#fbf1d9]'}`} aria-hidden>{live ? '🎉' : '⏳'}</div>
      <h1 className="mt-4 text-2xl font-bold text-[#0b1f3a]">{live ? (result.visibility === 'PRIVATE' ? 'Live — privately' : 'You’re live!') : 'Sent for review'}</h1>
      <p className="mt-1 text-sm text-[#5b6577]">{result.message}</p>
      {result.why && <p className="mt-2 rounded-xl bg-[#fbf5e6] p-3 text-[0.8rem] text-[#7a5a14]">{result.why}</p>}
      <div className="mt-5 grid gap-2">
        {live && <Link href={result.url} className="inline-flex h-12 items-center justify-center rounded-full bg-[#0b1f3a] text-sm font-bold text-[#f5e7c4]">View listing</Link>}
        {live && <button type="button" onClick={() => void share()} className="h-12 rounded-full border border-[#0b1f3a] text-sm font-bold text-[#0b1f3a]">{copied ? 'Link copied ✓' : result.visibility === 'PRIVATE' ? 'Share the invite link' : 'Share'}</button>}
        <Link href="/account/host" className="inline-flex h-12 items-center justify-center rounded-full border border-[#e3dccb] bg-white text-sm font-bold text-[#0b1f3a]">Manage what I host</Link>
        <button type="button" onClick={onAnother} className="h-11 text-sm font-semibold text-[#b8862b] underline">Host something else</button>
      </div>
    </div>
  );
}

function PickerSkeleton() {
  return (
    <div className="animate-pulse">
      <div className="h-36 rounded-[1.75rem] bg-[#e9e2d0]" />
      <div className="mt-5 grid gap-2.5 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-20 rounded-2xl bg-[#efe9da]" />)}</div>
    </div>
  );
}

