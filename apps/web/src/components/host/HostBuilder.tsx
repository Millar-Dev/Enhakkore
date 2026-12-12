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
import { ImageUpload } from '@/components/uploads/ImageUpload';
import { SearchSelect, searchWorldCities, type SearchOption } from '@/components/ui/SearchSelect';
import { ApiError, api } from '@/lib/api';
import { readCache, writeCache } from '@/lib/cache';
import { useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';

/* ==========================================================================
   Universal Hosting Builder — creation canvas
   --------------------------------------------------------------------------
   The listing is built where it will be seen: a live card at the top, the
   title and description typed in place, and one tappable row per part
   (when, where, who can join, host). Each row opens a sheet with only the
   questions for that part. "+ Add" offers the extras that fit the kind.
   The server still decides whether it goes live or is checked first, and
   writes exactly one Activity, Event or Trip. Drafts save themselves.
   ========================================================================== */

type Destination = 'ACTIVITY' | 'EVENT' | 'TRAVEL';
interface ConfigOption extends HostOption { categoryId: string | null; alwaysReviewed: boolean; fields: HostField[] }
interface Config {
  options: ConfigOption[];
  context: Omit<HostContext, 'organizerId'>;
  destinations: { id: string; name: string; country: string; region: string | null }[];
}
interface Draft { id: string; optionKey: string; destination: Destination; title: string; data: Partial<Form>; publishedId: string | null; updatedAt: string }
interface Country { id: string; code: string; name: string; slug: string; timezone: string; currency?: string }
interface City { id: string; name: string; timezone: string | null }
interface Published { type: Destination; id: string; slug: string; status: string; url: string; visibility: string; review: boolean; why: string | null; message: string }
interface Place { cityId: string; cityName: string; countryId: string; venue: string; meetingPoint: string }
interface ManagedGroup { id: string; name: string; role: string }

const DAYS = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LOCAL_KEY = 'enh.host.local.v1';
const PLACES_KEY = 'enh.host.places';

/** The six first choices. Admin-added kinds fall in by destination. */
const GROUPS: { key: string; label: string; blurb: string; icon: string; keys?: string[]; destination?: Destination }[] = [
  { key: 'sports', label: 'Sports & fitness', blurb: 'Runs, matches, rides and workouts', icon: '🏃', keys: ['sports', 'running', 'football', 'basketball', 'tennis', 'hiking', 'cycling'] },
  { key: 'activities', label: 'Activities', blurb: 'Creative sessions and things to do together', icon: '🎨', destination: 'ACTIVITY' },
  { key: 'meetups', label: 'Meetups', blurb: 'Hangouts, networking and interest groups', icon: '🤝', keys: ['meetup'] },
  { key: 'nightlife', label: 'Nightlife', blurb: 'Nights out and parties · 18+', icon: '🌙', keys: ['nightlife'] },
  { key: 'events', label: 'Events', blurb: 'Concerts, conferences, exhibitions and more', icon: '🎤', destination: 'EVENT' },
  { key: 'travel', label: 'Travel', blurb: 'Trips and packages by verified organisers', icon: '🧳', destination: 'TRAVEL' },
];
function groupOf(o: HostOption): string {
  const explicit = GROUPS.find((g) => g.keys?.includes(o.key));
  if (explicit) return explicit.key;
  return o.destination === 'EVENT' ? 'events' : o.destination === 'TRAVEL' ? 'travel' : 'activities';
}
const WHERE: Record<Destination, string> = { ACTIVITY: 'Explore → Activities', EVENT: 'Explore → Events → All Events', TRAVEL: 'Travel' };
const NOUN: Record<Destination, string> = { ACTIVITY: 'activity', EVENT: 'event', TRAVEL: 'trip' };

const EMPTY = {
  optionKey: '',
  destination: '' as Destination | '',
  title: '', summary: '', description: '', coverImage: null as string | null, gallery: [] as string[], videoUrl: '', tags: [] as string[],
  details: {} as Record<string, unknown>,
  scheduleType: 'ONE_TIME' as 'ONE_TIME' | 'MULTI_DAY' | 'RECURRING' | 'ONGOING',
  startDate: '', startTime: '09:00', endDate: '', endTime: '11:00', durationMinutes: 120,
  repeatEvery: 'WEEKLY' as 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'CUSTOM', repeatDays: [6] as number[], repeatUntil: '', customDates: [] as string[],
  registrationDeadline: '',
  mode: 'IN_PERSON' as 'IN_PERSON' | 'ONLINE', countryId: '', region: '', cityId: '', cityName: '', venue: '', meetingPoint: '', directions: '', extraPoints: [] as string[], privateLocation: '', onlineDetails: '',
  paid: false, price: '', currency: 'TZS', paymentInstructions: '', capacity: '', minParticipants: '',
  joinMode: 'OPEN' as 'OPEN' | 'APPROVAL' | 'INVITE', waitlist: true, ageRestriction: '', eligibility: '', requirements: '', cancellationTerms: '',
  hostType: 'INDIVIDUAL' as 'INDIVIDUAL' | 'COMMUNITY' | 'CLUB' | 'ORGANISATION', communityId: '', displayName: '', organiserPhone: '', coHosts: [] as string[],
  chatEnabled: false, attendeesVisible: true, verification: 'NONE' as 'NONE' | 'QR' | 'MANUAL',
  tripDestinationId: '', durationDays: '3', durationNights: '2', tripStyle: 'COMFORT' as 'BUDGET' | 'COMFORT' | 'LUXURY',
  departures: [] as { startDate: string; endDate: string; capacity: string }[],
  /** Extras the host added with "+ Add", so their rows show even while empty. */
  added: [] as string[],
  acceptedRules: false,
};
type Form = typeof EMPTY;
type SetForm = <K extends keyof Form>(key: K, value: Form[K]) => void;
type SheetId = 'kind' | 'when' | 'where' | 'join' | 'host' | 'media' | 'requirements' | 'options' | 'tags' | 'trip' | 'add' | `field:${string}`;

/* ------------------------------ Small styles ------------------------------ */
const INK = 'text-[#101828]';
const input = 'h-12 w-full rounded-xl border border-[#e4e7ec] bg-white px-3.5 text-[0.95rem] text-[#101828] outline-none transition placeholder:text-[#98a2b3] focus:border-[#101828] focus:ring-4 focus:ring-[#101828]/5';
const textarea = `${input} h-auto min-h-[5.5rem] py-3`;
const pill = (on: boolean) =>
  `inline-flex min-h-10 items-center rounded-full px-3.5 text-[0.85rem] font-semibold transition active:scale-[0.97] ${on ? 'bg-[#101828] text-white' : 'bg-[#f2f4f7] text-[#344054] hover:bg-[#e9ecf1]'}`;

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nice = (date: string) => { if (!date) return ''; const d = new Date(`${date}T12:00:00`); return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
const addMinutes = (time: string, minutes: number) => { const [h, m] = time.split(':').map(Number); const t = ((h * 60 + m + minutes) % 1440 + 1440) % 1440; return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; };
const hours = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

function readLocal<T>(key: string, fallback: T): T {
  try { const raw = window.localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
function writeLocal(key: string, value: unknown) {
  try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

/** Phones take 4000 px photos; send at most 1600 px. Falls back to the original (e.g. HEIC, which the server converts). */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 350_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'cover'}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

function fieldSummary(fd: HostField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (fd.type === 'toggle') return value ? fd.label : '';
  if (Array.isArray(value)) {
    if (!value.length) return '';
    return fd.type === 'chips' ? value.join(' · ') : value.length === 1 ? String(value[0]) : `${value[0]} +${value.length - 1}`;
  }
  if (fd.type === 'number') return `${value}${fd.unit ? ` ${fd.unit}` : ''}`;
  return String(value);
}

/* ========================================================================== */

export function HostBuilder() {
  const { status, user } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [config, setConfig] = useState<Config | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [localDraft, setLocalDraft] = useState<{ f: Form; draftId: string | null; savedAt: number } | null>(null);
  const [countries, setCountries] = useState<Country[]>([]);
  const [cities, setCities] = useState<City[]>([]);
  const [f, setF] = useState<Form>(EMPTY);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [sheet, setSheet] = useState<SheetId | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [preview, setPreview] = useState<'look' | 'final' | null>(null);
  const [cover, setCover] = useState<{ progress: number; error: string | null } | null>(null);
  const [group, setGroup] = useState<string | null>(() => {
    const g = params.get('group');
    return g === 'EVENT' ? 'events' : g === 'TRAVEL' ? 'travel' : GROUPS.some((x) => x.key === g) ? g : null;
  });

  const dirty = useRef(false);
  const fRef = useRef(f);
  fRef.current = f;
  const draftRef = useRef(draftId);
  draftRef.current = draftId;
  const saving = useRef<Promise<void> | null>(null);
  const busyRef = useRef(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set: SetForm = useCallback((key, value) => {
    dirty.current = true;
    setF((cur) => ({ ...cur, [key]: value }));
  }, []);
  const patch = useCallback((next: Partial<Form>) => {
    dirty.current = true;
    setF((cur) => ({ ...cur, ...next }));
  }, []);
  const say = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200);
  }, []);

  /* ---------------------------- Load everything ---------------------------- */
  // Show what this device saw last time at once, then refresh quietly in the background.
  useEffect(() => {
    if (status !== 'authenticated' || !user?.id) return;
    const configKey = `host-config:${user.id}`;
    const draftsKey = `host-drafts:${user.id}`;
    const seenConfig = readCache<Config>(configKey);
    const seenDrafts = readCache<Draft[]>(draftsKey);
    const seenCountries = readCache<Country[]>('host-countries');
    if (seenConfig) setConfig(seenConfig);
    if (seenDrafts) setDrafts(seenDrafts);
    if (seenCountries) setCountries(seenCountries);
    api.get<Config>('/host/builder/config')
      .then((c) => { setConfig(c); writeCache(configKey, c); })
      .catch(() => { if (!seenConfig) setLoadError('The builder could not load. Check your connection and try again.'); });
    api.get<{ items: Draft[] }>('/host/builder/drafts')
      .then((r) => { const open = r.items.filter((d) => !d.publishedId); setDrafts(open); writeCache(draftsKey, open); })
      .catch(() => undefined);
    api.get<Country[]>('/public/countries').then((c) => { setCountries(c); writeCache('host-countries', c); }).catch(() => undefined);
    setLocalDraft(readLocal(LOCAL_KEY, null));
  }, [status, user?.id]);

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

  // Default country: the member's own when it is known; otherwise they choose.
  useEffect(() => {
    if (f.countryId || !countries.length) return;
    const mine = user?.country ? countries.find((c) => c.name === user.country || c.code === user.country) : null;
    if (mine) setF((cur) => ({ ...cur, countryId: mine.id, currency: mine.currency || cur.currency }));
  }, [countries, user?.country, f.countryId]);

  const country = countries.find((c) => c.id === f.countryId);
  useEffect(() => {
    if (!country) return setCities([]);
    const key = `host-cities:${country.slug}`;
    const seen = readCache<City[]>(key);
    setCities(seen ?? []);
    api.get<{ cities: City[] }>(`/public/countries/${country.slug}`).then((d) => { setCities(d.cities); writeCache(key, d.cities); }).catch(() => undefined);
  }, [country]);

  const option = useMemo(() => config?.options.find((o) => o.key === f.optionKey) ?? null, [config, f.optionKey]);
  const destination: Destination | null = option ? option.destination : null;
  const isTrip = destination === 'TRAVEL';
  const isEvent = destination === 'EVENT';
  const city = cities.find((c) => c.id === f.cityId);
  const zone = city?.timezone || country?.timezone || 'UTC';
  const utc = useCallback((local: string) => localToUtc(local, zone)?.toISOString() ?? '', [zone]);

  /* ------------------------------ Drafts & saving ------------------------------ */
  function choose(key: string) {
    const opt = config?.options.find((o) => o.key === key);
    if (!opt) return;
    dirty.current = true;
    setF((cur) => ({
      ...cur,
      optionKey: key,
      destination: opt.destination,
      details: cur.optionKey && config?.options.find((o) => o.key === cur.optionKey)?.module === opt.module ? cur.details : {},
      scheduleType: opt.destination !== 'ACTIVITY' && (cur.scheduleType === 'RECURRING' || cur.scheduleType === 'ONGOING') ? 'ONE_TIME' : cur.scheduleType,
    }));
    setPublished(null);
    setSheet(null);
    window.scrollTo({ top: 0 });
  }
  function loadDraft(d: Draft) {
    const local = readLocal<{ f: Form; draftId: string | null; savedAt: number } | null>(LOCAL_KEY, null);
    const newer = local && local.draftId === d.id && local.savedAt > new Date(d.updatedAt).getTime();
    setF({ ...EMPTY, ...(newer ? local.f : (d.data as Partial<Form>)), optionKey: d.optionKey, destination: d.destination, acceptedRules: false });
    setDraftId(d.id);
    dirty.current = !!newer;
    setSaved(newer ? 'idle' : 'saved');
  }
  function loadLocal() {
    if (!localDraft) return;
    setF({ ...EMPTY, ...localDraft.f, acceptedRules: false });
    setDraftId(localDraft.draftId);
    dirty.current = true;
  }
  async function discardDraft(id: string) {
    await api.delete(`/host/builder/drafts/${id}`).catch(() => undefined);
    setDrafts((cur) => { const next = cur.filter((d) => d.id !== id); if (user?.id) writeCache(`host-drafts:${user.id}`, next); return next; });
    if (localDraft?.draftId === id) { writeLocal(LOCAL_KEY, null); setLocalDraft(null); }
  }

  const persist = useCallback(async () => {
    if (saving.current) await saving.current;
    const cur = fRef.current;
    if (!cur.optionKey || !dirty.current) return;
    const opt = config?.options.find((o) => o.key === cur.optionKey);
    dirty.current = false;
    setSaved('saving');
    const { acceptedRules: _a, ...data } = cur;
    const body = { optionKey: cur.optionKey, destination: opt?.destination ?? 'ACTIVITY', title: cur.title, data };
    const job = (async () => {
      try {
        if (draftRef.current) await api.put(`/host/builder/drafts/${draftRef.current}`, body);
        else {
          const made = await api.post<{ id: string }>('/host/builder/drafts', body);
          draftRef.current = made.id;
          setDraftId(made.id);
        }
        setSaved('saved');
        writeLocal(LOCAL_KEY, { f: fRef.current, draftId: draftRef.current, savedAt: Date.now() });
      } catch {
        dirty.current = true;
        setSaved('error');
      }
    })();
    saving.current = job;
    await job;
    saving.current = null;
  }, [config]);

  // Keep a copy on the device at once, and save to the account 1.2 s after the last change.
  useEffect(() => {
    if (!f.optionKey || published) return;
    if (dirty.current) writeLocal(LOCAL_KEY, { f, draftId, savedAt: Date.now() });
    if (!dirty.current) return;
    const t = window.setTimeout(() => void persist(), 1200);
    return () => window.clearTimeout(t);
  }, [f, draftId, published, persist]);

  // Save when the tab is hidden, and warn before leaving with unsaved changes.
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') void persist(); };
    const leaving = (e: BeforeUnloadEvent) => {
      if (fRef.current.optionKey && (dirty.current || saving.current)) { e.preventDefault(); e.returnValue = ''; }
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('beforeunload', leaving);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('beforeunload', leaving); };
  }, [persist]);

  /* ----------------------------- Live decision ----------------------------- */
  const priceMinor = f.paid && Number(f.price) > 0 ? toMinor(Number(f.price), f.currency) : 0;
  const decision = useMemo(() => {
    if (!option || !config) return null;
    const d = hostDecision(option, config.context as HostContext, { paid: priceMinor > 0, capacity: f.capacity ? Number(f.capacity) : null });
    if (d.allowed && !d.review && option.alwaysReviewed) return { ...d, review: true, why: 'This kind of listing is checked by the team before it goes live.' };
    return d;
  }, [option, config, priceMinor, f.capacity]);
  const freeDecision = useMemo(() => (option && config ? hostDecision(option, config.context as HostContext, { paid: false, capacity: null }) : null), [option, config]);
  const paidRefusal = useMemo(() => {
    if (!option || !config || !freeDecision?.allowed) return null;
    const d = hostDecision(option, config.context as HostContext, { paid: true, capacity: null });
    return d.allowed ? null : d.reason;
  }, [option, config, freeDecision]);

  /* ------------------------------ Completion ------------------------------ */
  const startIso = f.startDate ? utc(`${f.startDate}T${f.startTime || '09:00'}`) : '';
  const endIso =
    f.scheduleType === 'MULTI_DAY' ? (f.endDate ? utc(`${f.endDate}T${f.endTime || '18:00'}`) : '')
    : f.scheduleType === 'ONE_TIME' && startIso ? new Date(new Date(startIso).getTime() + Math.max(10, f.durationMinutes) * 60_000).toISOString()
    : '';
  const missing = option ? missingDetails(option.fields, f.details) : [];
  const minDescription = isTrip ? 80 : 20;
  const parts = {
    basics: f.title.trim().length >= 4 && f.description.trim().length >= minDescription,
    cover: !isTrip || !!f.coverImage,
    when: isTrip ? f.departures.length > 0 : !!f.startDate && (f.scheduleType !== 'MULTI_DAY' || (!!f.endDate && f.endDate >= f.startDate)) && (f.scheduleType !== 'RECURRING' || f.repeatEvery !== 'CUSTOM' || f.customDates.length > 0),
    where: !!f.countryId && (f.mode === 'ONLINE' ? !!f.onlineDetails.trim() : !!(f.venue.trim() || f.meetingPoint.trim() || f.privateLocation.trim() || f.cityId)),
    join: !f.paid || (Number(f.price) > 0 && (isTrip || !!f.paymentInstructions.trim())),
    details: missing.length === 0,
    trip: !isTrip || !!f.tripDestinationId,
  };
  const ready = Object.values(parts).every(Boolean);

  // Sessions a repeating schedule will create (same rules as the server).
  const sessionPreview = useMemo(() => {
    if (f.scheduleType !== 'RECURRING' || !f.startDate) return [];
    if (f.repeatEvery === 'CUSTOM') return [...f.customDates].sort();
    const out: string[] = [];
    const first = new Date(`${f.startDate}T12:00:00Z`);
    const until = f.repeatUntil ? new Date(`${f.repeatUntil}T23:59:59Z`) : new Date(first.getTime() + 183 * 86_400_000);
    const weekStart = first.getTime() - first.getUTCDay() * 86_400_000;
    for (let t = first.getTime(); t <= until.getTime() && out.length < 60; t += 86_400_000) {
      const d = new Date(t);
      if (f.repeatEvery === 'MONTHLY') { if (d.getUTCDate() === first.getUTCDate()) out.push(d.toISOString().slice(0, 10)); continue; }
      const week = Math.floor((t - weekStart) / (7 * 86_400_000));
      if (f.repeatDays.includes(d.getUTCDay()) && week % (f.repeatEvery === 'FORTNIGHTLY' ? 2 : 1) === 0) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }, [f.scheduleType, f.repeatEvery, f.repeatDays, f.startDate, f.repeatUntil, f.customDates]);

  /* ------------------------------ Cover upload ------------------------------ */
  async function pickCover(file: File | undefined) {
    if (!file) return;
    setCover({ progress: 0, error: null });
    try {
      const small = await shrink(file);
      const done = await uploadFile('TRIP_IMAGE', small, (p) => setCover({ progress: p, error: null }));
      if (!done.url) throw new Error('no url');
      set('coverImage', done.url);
      setCover(null);
    } catch (caught) {
      setCover({ progress: 0, error: caught instanceof ApiError ? caught.message : 'The photo did not upload. Check your connection and try again.' });
    }
  }

  /* -------------------------------- Publish -------------------------------- */
  function firstGap(): { sheet: SheetId | 'basics'; text: string } | null {
    if (!parts.basics) return { sheet: 'basics', text: f.title.trim().length < 4 ? 'Give it a title first.' : `Add a description of at least ${minDescription} characters.` };
    if (!parts.cover) return { sheet: 'media', text: 'Trips need a cover photo.' };
    if (!parts.when) return { sheet: 'when', text: isTrip ? 'Add at least one departure.' : 'Choose when it happens.' };
    if (!parts.where) return { sheet: 'where', text: f.mode === 'ONLINE' ? 'Add the online link or instructions.' : 'Add where it happens.' };
    if (!parts.join) return { sheet: 'join', text: 'Add the price and how people pay.' };
    if (!parts.trip) return { sheet: 'trip', text: 'Choose the trip destination.' };
    if (!parts.details && missing[0]) return { sheet: `field:${missing[0].key}`, text: `Add “${missing[0].label}”.` };
    return null;
  }
  function openGap(gap: { sheet: SheetId | 'basics'; text: string }) {
    say(gap.text, 'bad');
    if (gap.sheet === 'basics') {
      const target = f.title.trim().length < 4 ? titleRef.current : descRef.current;
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.focus();
    } else setSheet(gap.sheet);
  }
  function startPublish() {
    if (decision && !decision.allowed) return say(decision.reason, 'bad');
    const gap = firstGap();
    if (gap) return openGap(gap);
    setPreview('final');
  }
  async function saveNow() {
    dirty.current = true;
    await persist();
    say(fRef.current.optionKey && draftRef.current ? 'Draft saved to your account' : 'Saved on this device — will sync when online', draftRef.current ? 'ok' : 'bad');
  }

  async function publish() {
    if (busyRef.current) return;
    if (!f.acceptedRules) return setErrors({ acceptedRules: 'Tick the box to agree to the hosting rules.' });
    busyRef.current = true;
    setBusy(true);
    setErrors({});
    try {
      await persist();
      const firstDeparture = f.departures[0];
      const extra = f.extraPoints.filter(Boolean);
      const result = await api.post<Published>('/host/builder/publish', {
        draftId: draftRef.current ?? undefined,
        optionKey: f.optionKey,
        title: f.title.trim(), summary: f.summary, description: f.description.trim(),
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
          venue: f.venue, meetingPoint: f.meetingPoint,
          directions: [f.directions.trim(), extra.length ? `Also meeting at: ${extra.join('; ')}` : ''].filter(Boolean).join('\n').slice(0, 1000),
          privateLocation: f.privateLocation, onlineDetails: f.onlineDetails,
        },
        participation: {
          price: priceMinor, currency: f.currency, paymentInstructions: f.paymentInstructions,
          capacity: f.capacity ? Number(f.capacity) : null, minParticipants: f.minParticipants ? Number(f.minParticipants) : null,
          joinMode: f.joinMode, waitlist: f.waitlist, ageRestriction: option?.adultsOnly ? '18+' : f.ageRestriction,
          eligibility: f.eligibility, requirements: f.requirements, cancellationTerms: f.cancellationTerms,
        },
        host: { hostType: f.hostType, communityId: f.communityId, displayName: f.displayName, organiserPhone: f.organiserPhone.trim(), coHostUsernames: f.coHosts },
        settings: { chatEnabled: f.chatEnabled, attendeesVisible: f.attendeesVisible, verification: f.verification },
        trip: isTrip
          ? {
              destinationId: f.tripDestinationId, durationDays: Number(f.durationDays) || 1, durationNights: Number(f.durationNights) || 0, style: f.tripStyle,
              departures: f.departures.map((d) => ({ startDate: utc(`${d.startDate}T09:00`), endDate: utc(`${d.endDate}T18:00`), capacity: Number(d.capacity) || 12 })),
            }
          : undefined,
        acceptedRules: true,
      });
      dirty.current = false;
      writeLocal(LOCAL_KEY, null);
      setLocalDraft(null);
      setPublished(result);
      setPreview(null);
      setDrafts((cur) => { const next = cur.filter((d) => d.id !== draftRef.current); if (user?.id) writeCache(`host-drafts:${user.id}`, next); return next; });
      window.scrollTo({ top: 0 });
    } catch (caught) {
      if (caught instanceof ApiError) {
        const fields = caught.fields ?? {};
        setErrors(fields);
        const [key, message] = Object.entries(fields)[0] ?? ['', caught.message];
        const target: SheetId | 'basics' | null =
          key.startsWith('schedule') || key.startsWith('trip.departures') ? (isTrip ? 'trip' : 'when')
          : key.startsWith('location') ? 'where'
          : key.startsWith('participation') ? 'join'
          : key.startsWith('host') ? 'host'
          : key.startsWith('trip') ? 'trip'
          : key === 'coverImage' || key === 'gallery' ? 'media'
          : key === 'title' || key === 'description' ? 'basics'
          : null;
        setPreview(null);
        if (target) openGap({ sheet: target, text: message });
        else say(message || 'Could not publish. Your draft is saved.', 'bad');
      } else say('Could not publish. Check your connection — your draft is saved.', 'bad');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function backToPicker() {
    await persist();
    setF(EMPTY);
    setDraftId(null);
    setSaved('idle');
    dirty.current = false;
    api.get<{ items: Draft[] }>('/host/builder/drafts').then((r) => setDrafts(r.items.filter((d) => !d.publishedId))).catch(() => undefined);
    setLocalDraft(readLocal(LOCAL_KEY, null));
    router.replace('/host');
  }

  /* -------------------------------- Screens -------------------------------- */
  if (status === 'loading') return <Page><p className="p-6 text-sm text-[#667085]">Loading…</p></Page>;
  if (status !== 'authenticated') {
    return (
      <Page>
        <div className="mx-auto max-w-md px-4 pt-16 text-center">
          <p className="text-4xl" aria-hidden>✨</p>
          <h1 className={`mt-3 text-2xl font-bold ${INK}`}>Host on Enhakkore</h1>
          <p className="mt-1 text-[0.95rem] text-[#475467]">Sign in to create activities, events and trips.</p>
          <Link href="/signin?next=/host" className="mt-6 inline-flex h-12 items-center rounded-full bg-[#0b1f3a] px-7 text-sm font-bold text-white">Sign in</Link>
        </div>
      </Page>
    );
  }
  if (loadError) return <Page><p className="m-4 rounded-2xl bg-[#fef3f2] p-4 text-sm text-[#b42318]">{loadError}</p></Page>;
  if (!config) return <Page><PickerSkeleton /></Page>;
  if (published) {
    return <Page><Done result={published} title={f.title} onAnother={() => { setF(EMPTY); setDraftId(null); setPublished(null); dirty.current = false; router.replace('/host'); }} /></Page>;
  }

  /* --------------------------- Step 1: what kind --------------------------- */
  if (!option) {
    const showLocal = localDraft && localDraft.f.optionKey && !localDraft.draftId;
    return (
      <Page>
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[#f2f4f7] bg-white/95 px-2 backdrop-blur">
          <button type="button" onClick={() => router.back()} className="grid h-11 w-11 place-items-center rounded-full text-xl text-[#101828] hover:bg-[#f2f4f7]" aria-label="Back">←</button>
          <p className={`text-[1rem] font-bold ${INK}`}>Create</p>
        </header>
        <div className="mx-auto max-w-[640px] px-4 pb-24 pt-6">
          <h1 className={`text-[1.75rem] font-bold leading-tight tracking-[-0.01em] ${INK}`}>What are you hosting?</h1>
          <p className="mt-1 text-[0.95rem] text-[#475467]">Pick one — the builder shapes itself around it.</p>

          {(drafts.length > 0 || showLocal) && (
            <section className="mt-6" aria-label="Continue a draft">
              <h2 className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#667085]">Continue</h2>
              <ul className="no-scrollbar -mx-4 mt-2 flex gap-2.5 overflow-x-auto px-4 pb-1">
                {showLocal && localDraft && (
                  <li className="w-56 shrink-0 rounded-2xl border border-[#eaecf0] p-3.5">
                    <button type="button" onClick={loadLocal} className="block w-full text-left">
                      <span className="text-[0.7rem] font-semibold text-[#b54708]">On this device</span>
                      <span className={`mt-0.5 block truncate font-semibold ${INK}`}>{localDraft.f.title || 'Untitled draft'}</span>
                    </button>
                    <button type="button" onClick={() => { writeLocal(LOCAL_KEY, null); setLocalDraft(null); }} className="mt-2 text-[0.75rem] font-semibold text-[#667085] underline">Discard</button>
                  </li>
                )}
                {drafts.slice(0, 8).map((d) => {
                  const o = config.options.find((x) => x.key === d.optionKey);
                  return (
                    <li key={d.id} className="w-56 shrink-0 rounded-2xl border border-[#eaecf0] p-3.5">
                      <button type="button" onClick={() => loadDraft(d)} className="block w-full text-left">
                        <span className="text-[0.7rem] font-semibold text-[#667085]">{o?.icon} {o?.label} · {new Date(d.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                        <span className={`mt-0.5 block truncate font-semibold ${INK}`}>{d.title || 'Untitled draft'}</span>
                      </button>
                      <button type="button" onClick={() => void discardDraft(d.id)} className="mt-2 text-[0.75rem] font-semibold text-[#667085] underline">Discard</button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <ul className="mt-6 divide-y divide-[#f2f4f7] border-y border-[#f2f4f7]">
            {GROUPS.map((g) => {
              const options = config.options.filter((o) => groupOf(o) === g.key);
              if (!options.length) return null;
              const open = group === g.key;
              const single = options.length === 1;
              return (
                <li key={g.key}>
                  <button type="button" data-testid={`host-group-${g.key}`} aria-expanded={single ? undefined : open}
                    onClick={() => (single ? choose(options[0].key) : setGroup(open ? null : g.key))}
                    className="flex min-h-[4.5rem] w-full items-center gap-3.5 py-3 text-left">
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#f2f4f7] text-[1.4rem]" aria-hidden>{g.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[1rem] font-semibold ${INK}`}>{g.label}</span>
                      <span className="block truncate text-[0.85rem] text-[#667085]">{g.blurb}</span>
                    </span>
                    <span className={`text-[#98a2b3] transition ${open ? 'rotate-90' : ''}`} aria-hidden>›</span>
                  </button>
                  {open && (
                    <div className="flex flex-wrap gap-2 pb-4 pl-[3.85rem]" data-testid="host-options">
                      {options.map((o) => {
                        const d = hostDecision(o, config.context as HostContext, { paid: false, capacity: null });
                        return (
                          <button key={o.key} type="button" onClick={() => choose(o.key)} data-testid={`host-option-${o.key}`}
                            className={`${pill(false)} gap-1.5 ${!d.allowed ? 'opacity-60' : ''}`} title={!d.allowed ? d.reason : o.blurb}>
                            <span aria-hidden>{o.icon}</span>{o.label}{!d.allowed && <span aria-hidden> 🔒</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-6 text-[0.8rem] text-[#667085]">Voting campaigns are run by authorised teams. <Link href="/account/host" className="font-semibold text-[#101828] underline">Manage what you host</Link></p>
        </div>
      </Page>
    );
  }

  /* ------------------------------ Step 2: canvas ----------------------------- */
  const noun = NOUN[destination!];
  const added = new Set(f.added);
  const hasValue = (key: string) => fieldSummary(option.fields.find((x) => x.key === key)!, f.details[key]) !== '';
  const shortFields = option.fields.filter((fd) => ['number', 'select', 'chips', 'toggle'].includes(fd.type) && (hasValue(fd.key) || missing.some((m) => m.key === fd.key)));
  const longFields = option.fields.filter((fd) => !shortFields.includes(fd) && (hasValue(fd.key) || added.has(fd.key) || missing.some((m) => m.key === fd.key)));
  const placeText = f.mode === 'ONLINE' ? 'Online' : [f.venue || f.meetingPoint, f.cityName || city?.name].filter(Boolean).join(', ');
  const whenText = isTrip
    ? f.departures.length ? `${f.departures.length} departure${f.departures.length > 1 ? 's' : ''} · from ${nice(f.departures[0].startDate)}` : ''
    : f.startDate ? `${nice(f.startDate)}${f.scheduleType === 'MULTI_DAY' && f.endDate ? ` – ${nice(f.endDate)}` : ''} · ${f.startTime}` : '';
  const whenSub = isTrip ? `${f.durationDays} days · ${f.durationNights} nights` : f.scheduleType === 'RECURRING' ? `Repeats · ${sessionPreview.length} session${sessionPreview.length === 1 ? '' : 's'}` : f.scheduleType === 'ONGOING' ? 'Ongoing' : f.scheduleType === 'ONE_TIME' && f.startDate ? `Lasts ${hours(f.durationMinutes)}` : 'Once, several days or repeating';
  const joinText = `${priceMinor > 0 ? formatMoney({ amount: priceMinor, currency: f.currency }) : 'Free'} · ${isTrip ? 'per person' : { OPEN: 'Anyone can join', APPROVAL: 'You approve each person', INVITE: 'Invite only' }[f.joinMode]}`;
  const joinSub = isTrip ? 'Seats are set per departure' : `${f.capacity ? `${f.capacity} places` : 'No limit'}${f.capacity && f.waitlist ? ' · waitlist on' : ''}`;
  const hostText = f.hostType === 'INDIVIDUAL' ? 'Hosted by you' : `Hosted by ${f.displayName || { COMMUNITY: 'a community', CLUB: 'a club', ORGANISATION: 'an organisation' }[f.hostType]}`;
  const hostSub = f.coHosts.length ? `With ${f.coHosts.map((u) => `@${u}`).join(', ')}` : 'Add co-hosts';
  const bottomLine = decision && !decision.allowed ? decision.reason
    : decision?.review ? `Your listing will be submitted for review, then appear in ${WHERE[destination!]}.`
    : f.joinMode === 'INVITE' && !isTrip ? 'Private — only people with your link can see it.'
    : `Will appear in ${WHERE[destination!]}.`;

  return (
    <Page>
      <style>{`@keyframes hbUp{from{transform:translateY(100%)}to{transform:none}}@keyframes hbIn{from{opacity:0}to{opacity:1}}@keyframes hbSide{from{transform:translateX(100%)}to{transform:none}}`}</style>
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#f2f4f7] bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[640px] items-center gap-1 px-2">
          <button type="button" onClick={() => void backToPicker()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-xl text-[#101828] hover:bg-[#f2f4f7]" aria-label="Back to choices">←</button>
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[1rem] font-bold leading-tight ${INK}`}>Create {noun}</p>
            <p className="flex items-center gap-1.5 text-[0.72rem] text-[#667085]" aria-live="polite" data-testid="host-save-state">
              <span className={`h-1.5 w-1.5 rounded-full ${saved === 'saved' ? 'bg-[#12b76a]' : saved === 'saving' ? 'bg-[#f79009]' : saved === 'error' ? 'bg-[#f04438]' : 'bg-[#d0d5dd]'}`} aria-hidden />
              {{ idle: 'Not saved yet', saving: 'Saving…', saved: 'Draft saved', error: 'Offline — kept on this device' }[saved]}
            </p>
          </div>
          <button type="button" onClick={() => setPreview('look')} className="h-10 shrink-0 rounded-full px-4 text-[0.85rem] font-semibold text-[#101828] hover:bg-[#f2f4f7]">Preview</button>
        </div>
      </header>

      <main className="mx-auto max-w-[640px] px-4 pb-48 pt-4">
        {/* Cover */}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void pickCover(e.target.files?.[0]); e.target.value = ''; }} data-testid="host-cover-input" />
        {f.coverImage ? (
          <div className="relative aspect-[16/10] overflow-hidden rounded-[20px] bg-[#f2f4f7]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.coverImage} alt="" className="h-full w-full object-cover" loading="lazy" />
            <button type="button" onClick={() => setSheet('media')} className="absolute right-3 top-3 h-9 rounded-full bg-white/90 px-3.5 text-[0.8rem] font-semibold text-[#101828] shadow-sm backdrop-blur">Edit photos</button>
            {f.gallery.length > 0 && <span className="absolute bottom-3 right-3 rounded-full bg-black/55 px-2.5 py-1 text-[0.72rem] font-semibold text-white">+{f.gallery.length} photos</span>}
            {cover && <CoverProgress cover={cover} onRetry={() => fileRef.current?.click()} />}
          </div>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()} disabled={!!cover && !cover.error} data-testid="host-cover"
            className="relative grid aspect-[16/10] w-full place-items-center overflow-hidden rounded-[20px] border-2 border-dashed border-[#d0d5dd] bg-[#f9fafb] text-center transition hover:border-[#98a2b3]">
            <span>
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-white text-xl shadow-sm" aria-hidden>📷</span>
              <span className={`mt-2 block text-[0.95rem] font-semibold ${INK}`}>Add a cover{isTrip ? '' : ' photo'}</span>
              <span className="block text-[0.8rem] text-[#667085]">{isTrip ? 'Required for trips' : 'A bright photo gets more people to join'}</span>
            </span>
            {cover && <CoverProgress cover={cover} onRetry={() => fileRef.current?.click()} />}
          </button>
        )}

        {/* Kind, title, description */}
        <button type="button" onClick={() => setSheet('kind')} className="mt-5 inline-flex min-h-9 items-center gap-1.5 rounded-full text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#b3802b]" data-testid="host-kind">
          <span aria-hidden>{option.icon}</span>{option.label} · {noun}<span aria-hidden className="text-[#98a2b3]">▾</span>
        </button>
        <AutoText refEl={titleRef} value={f.title} onChange={(v) => set('title', v.replace(/\n/g, ' '))} maxLength={160} placeholder={isTrip ? 'Name your trip' : isEvent ? 'Name your event' : 'Give it a name'} ariaLabel="Title"
          className={`mt-1 w-full resize-none bg-transparent text-[1.65rem] font-bold leading-[1.2] tracking-[-0.01em] outline-none placeholder:text-[#c4c9d2] ${INK}`} testId="host-title" />
        {errors.title && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors.title}</p>}
        <AutoText refEl={descRef} value={f.description} onChange={(v) => set('description', v)} maxLength={8000} placeholder="What happens, who it’s for and what to expect…" ariaLabel="Description"
          className="mt-2 min-h-[3.5rem] w-full resize-none bg-transparent text-[1rem] leading-relaxed text-[#344054] outline-none placeholder:text-[#a0a7b4]" testId="host-description" />
        {f.description.trim().length > 0 && f.description.trim().length < minDescription && <p className="text-[0.75rem] text-[#b54708]">{minDescription - f.description.trim().length} more characters</p>}
        {errors.description && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors.description}</p>}

        {/* Short details as tags */}
        {shortFields.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {shortFields.map((fd) => {
              const text = fieldSummary(fd, f.details[fd.key]);
              return text
                ? <button key={fd.key} type="button" onClick={() => setSheet(`field:${fd.key}`)} className="inline-flex min-h-9 items-center rounded-full bg-[#f2f4f7] px-3 text-[0.82rem] font-semibold text-[#344054]">{text}</button>
                : <button key={fd.key} type="button" onClick={() => setSheet(`field:${fd.key}`)} className="inline-flex min-h-9 items-center rounded-full border border-dashed border-[#d0d5dd] px-3 text-[0.82rem] font-semibold text-[#667085]">+ {fd.label}</button>;
            })}
          </div>
        )}

        {decision && !decision.allowed && (
          <div className="mt-4 rounded-2xl bg-[#fef3f2] p-4 text-[0.88rem] text-[#912018]" role="status">
            <p className="font-semibold">You can’t publish this yet</p>
            <p className="mt-0.5">{decision.reason}</p>
            {decision.apply && <Link href="/experiences/host" className="mt-2 inline-flex h-10 items-center rounded-full bg-[#101828] px-4 text-[0.82rem] font-semibold text-white">Apply as {decision.apply === 'TRAVEL' ? 'a travel organiser' : 'an organiser'}</Link>}
          </div>
        )}

        {/* Rows */}
        <ul className="mt-5 divide-y divide-[#f2f4f7] border-y border-[#f2f4f7]">
          <Row icon="🗓️" title={whenText} empty="Add date & time" sub={whenSub} onClick={() => setSheet(isTrip ? 'trip' : 'when')} testId="host-row-when" />
          <Row icon="📍" title={placeText} empty="Add location" sub={f.mode === 'ONLINE' ? 'Link shared with confirmed people' : f.privateLocation ? '🔒 Exact spot for confirmed people' : country?.name ?? 'Choose a country'} onClick={() => setSheet('where')} testId="host-row-where" />
          <Row icon="🎟️" title={joinText} sub={joinSub} onClick={() => setSheet('join')} testId="host-row-join" />
          <Row icon="👤" title={hostText} sub={hostSub} onClick={() => setSheet('host')} testId="host-row-host" />
          {isTrip && <Row icon="🧭" title={config.destinations.find((d) => d.id === f.tripDestinationId)?.name ?? ''} empty="Choose destination" sub={`${f.tripStyle.charAt(0)}${f.tripStyle.slice(1).toLowerCase()} · ${f.durationDays} days`} onClick={() => setSheet('trip')} testId="host-row-trip" />}
          {longFields.map((fd) => (
            <Row key={fd.key} icon={fd.type === 'list' ? '☰' : '✎'} title={fieldSummary(fd, f.details[fd.key])} empty={`Add ${fd.label.toLowerCase()}`} sub={fd.label} badge={missing.some((m) => m.key === fd.key) ? 'Required' : undefined} onClick={() => setSheet(`field:${fd.key}`)} testId={`host-row-${fd.key}`} />
          ))}
          {(added.has('requirements') || f.requirements || f.cancellationTerms) && <Row icon="✓" title={f.requirements} empty="Add requirements" sub={f.cancellationTerms ? 'Cancellation terms set' : 'What to bring · cancellation'} onClick={() => setSheet('requirements')} />}
          {(added.has('tags') || f.tags.length > 0) && <Row icon="#" title={f.tags.map((t) => `#${t}`).join(' ')} empty="Add tags" sub="Help people find it" onClick={() => setSheet('tags')} />}
          {(added.has('options') || f.chatEnabled || f.verification !== 'NONE') && !isTrip && <Row icon="⚙︎" title={[f.chatEnabled ? 'Group chat on' : 'No group chat', f.verification !== 'NONE' ? `${f.verification === 'QR' ? 'QR' : 'Name'} check-in` : ''].filter(Boolean).join(' · ')} sub={f.attendeesVisible ? 'Guest list visible' : 'Guest list hidden'} onClick={() => setSheet('options')} />}
          {(f.videoUrl || added.has('media')) && <Row icon="🎬" title={f.videoUrl ? 'Video added' : ''} empty="Add photos & video" sub={`${f.gallery.length} extra photos`} onClick={() => setSheet('media')} />}
        </ul>
      </main>

      {/* + Add */}
      {!sheet && !preview && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(7.75rem+env(safe-area-inset-bottom))] z-30">
          <div className="mx-auto flex max-w-[640px] justify-end px-4">
            <button type="button" onClick={() => setSheet('add')} data-testid="host-add" className="pointer-events-auto inline-flex h-12 items-center gap-1.5 rounded-full bg-[#101828] px-5 text-[0.92rem] font-semibold text-white shadow-[0_10px_24px_-8px_rgba(16,24,40,0.55)] transition active:scale-95">
              <span className="text-lg leading-none" aria-hidden>+</span> Add
            </button>
          </div>
        </div>
      )}

      {/* Bottom bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#eaecf0] bg-white/97 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 backdrop-blur">
        <div className="mx-auto max-w-[640px] px-4">
          <p className={`truncate text-[0.75rem] ${decision && !decision.allowed ? 'font-semibold text-[#b42318]' : 'text-[#667085]'}`} data-testid="host-destination">{bottomLine}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => void saveNow()} className="h-12 shrink-0 rounded-full border border-[#d0d5dd] px-4 text-[0.88rem] font-semibold text-[#344054]">Save draft</button>
            <button type="button" onClick={() => setPreview('look')} className="h-12 shrink-0 rounded-full border border-[#d0d5dd] px-4 text-[0.88rem] font-semibold text-[#344054] max-[359px]:hidden">Preview</button>
            <button type="button" onClick={startPublish} disabled={busy || (!!decision && !decision.allowed)} data-testid="host-publish"
              className={`h-12 min-w-0 flex-1 rounded-full text-[0.92rem] font-semibold text-white transition active:scale-[0.98] disabled:opacity-45 ${ready ? 'bg-[#0b1f3a]' : 'bg-[#0b1f3a]/85'}`}>
              {decision?.allowed && decision.review ? 'Submit' : 'Publish'}
            </button>
          </div>
        </div>
      </div>

      {/* Sheets */}
      {sheet === 'kind' && (
        <Sheet title="What is it?" onClose={() => setSheet(null)}>
          <div className="flex flex-wrap gap-2">
            {config.options.filter((o) => groupOf(o) === groupOf(option)).map((o) => (
              <button key={o.key} type="button" onClick={() => choose(o.key)} className={`${pill(o.key === option.key)} gap-1.5`}><span aria-hidden>{o.icon}</span>{o.label}</button>
            ))}
          </div>
          <button type="button" onClick={() => void backToPicker()} className="mt-5 text-[0.88rem] font-semibold text-[#101828] underline">Choose a different category</button>
        </Sheet>
      )}
      {sheet === 'when' && <WhenSheet f={f} set={set} patch={patch} isEvent={isEvent} zone={zone} sessions={sessionPreview} errors={errors} onClose={() => setSheet(null)} />}
      {sheet === 'trip' && <TripSheet f={f} set={set} config={config} errors={errors} onClose={() => setSheet(null)} />}
      {sheet === 'where' && (
        <WhereSheet f={f} set={set} patch={patch} isTrip={isTrip} countries={countries} cities={cities} country={country} errors={errors}
          onCity={async (value, label) => {
            if (!value) return patch({ cityId: '', cityName: '' });
            if (!value.startsWith('geo:')) return patch({ cityId: value, cityName: label });
            try {
              const made = await api.post<City>('/community/geo/city', { country: country?.code, geonameId: Number(value.slice(4)) });
              setCities((cur) => [...cur.filter((c) => c.id !== made.id), made]);
              patch({ cityId: made.id, cityName: made.name });
            } catch { say('Could not add that city. Choose another, or type the venue.', 'bad'); }
          }}
          onClose={() => setSheet(null)} />
      )}
      {sheet === 'join' && <JoinSheet f={f} set={set} isTrip={isTrip} adultsOnly={!!option.adultsOnly} paidRefusal={paidRefusal} decision={decision} errors={errors} onClose={() => setSheet(null)} />}
      {sheet === 'host' && <HostSheet f={f} set={set} isTrip={isTrip} errors={errors} onClose={() => setSheet(null)} />}
      {sheet === 'media' && (
        <Sheet title="Photos & video" onClose={() => setSheet(null)}>
          <div className="grid gap-5">
            <div>
              <p className={`text-[0.85rem] font-semibold ${INK}`}>Cover</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => fileRef.current?.click()} className={pill(false)}>{f.coverImage ? 'Change cover' : 'Upload cover'}</button>
                {f.coverImage && <button type="button" onClick={() => set('coverImage', null)} className="min-h-10 px-3 text-[0.85rem] font-semibold text-[#b42318]">Remove</button>}
              </div>
              {cover?.error && <p className="mt-2 text-[0.8rem] text-[#b42318]">{cover.error}</p>}
              {cover && !cover.error && <p className="mt-2 text-[0.8rem] text-[#667085]">Uploading… {Math.round(cover.progress * 100)}%</p>}
            </div>
            <ImageUpload label="More photos" hint="Up to 8." value={f.gallery} onChange={(urls) => set('gallery', urls)} max={8} kind="TRIP_IMAGE" />
            <Field label="Video link" hint="YouTube, Vimeo or another public link."><input type="url" value={f.videoUrl} onChange={(e) => set('videoUrl', e.target.value)} className={input} placeholder="https://" /></Field>
          </div>
        </Sheet>
      )}
      {sheet === 'requirements' && (
        <Sheet title="Requirements" onClose={() => setSheet(null)}>
          <div className="grid gap-4">
            <Field label="What people should bring or know"><textarea value={f.requirements} onChange={(e) => set('requirements', e.target.value)} maxLength={1000} rows={3} className={textarea} placeholder="e.g. Running shoes and water" /></Field>
            <Field label="Cancellation terms" hint="Optional."><textarea value={f.cancellationTerms} onChange={(e) => set('cancellationTerms', e.target.value)} maxLength={2000} rows={3} className={textarea} /></Field>
          </div>
        </Sheet>
      )}
      {sheet === 'tags' && <TagsSheet tags={f.tags} onChange={(tags) => set('tags', tags)} onClose={() => setSheet(null)} />}
      {sheet === 'options' && (
        <Sheet title="Group chat & check-in" onClose={() => setSheet(null)}>
          <div className="grid gap-2">
            <Toggle on={f.chatEnabled} onChange={(v) => set('chatEnabled', v)} label="Group chat for confirmed people" hint="Off unless you turn it on." />
            <Toggle on={f.attendeesVisible} onChange={(v) => set('attendeesVisible', v)} label="Show who is going" hint="People can still hide themselves." />
            <p className={`mt-3 text-[0.85rem] font-semibold ${INK}`}>Check-in at the door</p>
            <div className="flex flex-wrap gap-2">{(['NONE', 'QR', 'MANUAL'] as const).map((v) => <button key={v} type="button" className={pill(f.verification === v)} onClick={() => set('verification', v)}>{{ NONE: 'None', QR: 'QR pass', MANUAL: 'By name' }[v]}</button>)}</div>
          </div>
        </Sheet>
      )}
      {sheet?.startsWith('field:') && (() => {
        const fd = option.fields.find((x) => `field:${x.key}` === sheet);
        if (!fd) return null;
        return (
          <Sheet title={fd.label} onClose={() => setSheet(null)}>
            <DetailField field={fd} value={f.details[fd.key]} missing={false} onChange={(v) => set('details', { ...f.details, [fd.key]: v })} />
            {hasValue(fd.key) && !fd.required && <button type="button" onClick={() => { const next = { ...f.details }; delete next[fd.key]; patch({ details: next, added: f.added.filter((k) => k !== fd.key) }); setSheet(null); }} className="mt-4 text-[0.85rem] font-semibold text-[#b42318]">Remove</button>}
          </Sheet>
        );
      })()}
      {sheet === 'add' && (
        <AddSheet option={option} noun={noun} isTrip={isTrip} f={f}
          onPick={(id) => {
            if (id.startsWith('field:')) { const key = id.slice(6); if (!f.added.includes(key)) set('added', [...f.added, key]); setSheet(id as SheetId); return; }
            if (['requirements', 'tags', 'options', 'media'].includes(id) && !f.added.includes(id)) set('added', [...f.added, id]);
            setSheet(id as SheetId);
          }}
          onClose={() => setSheet(null)} />
      )}

      {/* Preview / final check */}
      {preview && (
        <div className="fixed inset-0 z-50 flex flex-col bg-white" role="dialog" aria-modal="true" aria-label={preview === 'final' ? 'Final check' : 'Preview'} style={{ animation: 'hbIn .18s ease-out' }}>
          <header className="flex h-14 shrink-0 items-center gap-1 border-b border-[#f2f4f7] px-2">
            <button type="button" onClick={() => setPreview(null)} className="grid h-11 w-11 place-items-center rounded-full text-xl text-[#101828] hover:bg-[#f2f4f7]" aria-label="Back to editing">←</button>
            <p className={`flex-1 text-[1rem] font-bold ${INK}`}>{preview === 'final' ? 'Final check' : 'Preview'}</p>
            <span className="pr-3 text-[0.75rem] text-[#667085]">As participants see it</span>
          </header>
          <div className="flex-1 overflow-y-auto">
            <ListingView f={f} option={option} destination={destination!} city={city} country={country} startIso={startIso} zone={zone} priceMinor={priceMinor} sessions={sessionPreview.length} hostName={f.hostType === 'INDIVIDUAL' ? user?.name ?? 'You' : f.displayName || 'Your group'} />
          </div>
          <div className="shrink-0 border-t border-[#eaecf0] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            <div className="mx-auto max-w-[640px]">
              {preview === 'final' ? (
                <>
                  <p className="rounded-xl bg-[#f9fafb] px-3 py-2.5 text-[0.82rem] text-[#344054]" data-testid="host-final-destination">{decision?.allowed && decision.review ? `📝 ${decision.why ?? 'The team checks it first.'} Then it appears in ${WHERE[destination!]}.` : f.joinMode === 'INVITE' && !isTrip ? '🔒 Goes live privately — only people with the link see it.' : `✅ Goes live at once in ${WHERE[destination!]}.`}</p>
                  <label className="mt-3 flex items-start gap-3 text-[0.85rem] text-[#344054]">
                    <input type="checkbox" checked={f.acceptedRules} onChange={(e) => { setErrors({}); setF((cur) => ({ ...cur, acceptedRules: e.target.checked })); }} className="mt-0.5 h-5 w-5 shrink-0 accent-[#0b1f3a]" data-testid="host-rules" />
                    <span>I’ll keep participants safe, use a public meeting point and follow the <Link href="/legal" className="font-semibold underline">community rules</Link>.</span>
                  </label>
                  {errors.acceptedRules && <p className="mt-1 text-[0.78rem] font-semibold text-[#b42318]">{errors.acceptedRules}</p>}
                  <button type="button" onClick={() => void publish()} disabled={busy} data-testid="host-confirm" className="mt-3 h-12 w-full rounded-full bg-[#0b1f3a] text-[0.95rem] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60">
                    {busy ? (decision?.allowed && decision.review ? 'Submitting…' : 'Publishing…') : decision?.allowed && decision.review ? 'Submit for review' : 'Publish now'}
                  </button>
                </>
              ) : (
                <div className="flex gap-2">
                  <button type="button" onClick={() => setPreview(null)} className="h-12 flex-1 rounded-full border border-[#d0d5dd] text-[0.9rem] font-semibold text-[#344054]">Keep editing</button>
                  <button type="button" onClick={() => { setPreview(null); startPublish(); }} disabled={!!decision && !decision.allowed} className="h-12 flex-1 rounded-full bg-[#0b1f3a] text-[0.9rem] font-semibold text-white disabled:opacity-45">Continue</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center px-4" role="status" aria-live="polite">
          <p className={`max-w-sm rounded-full px-4 py-2.5 text-center text-[0.85rem] font-semibold shadow-lg ${toast.tone === 'bad' ? 'bg-[#912018] text-white' : 'bg-[#101828] text-white'}`} data-testid="host-toast">{toast.text}</p>
        </div>
      )}
    </Page>
  );
}

/* ============================== Pieces ============================== */

function Page({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-white">{children}</div>;
}

function CoverProgress({ cover, onRetry }: { cover: { progress: number; error: string | null }; onRetry: () => void }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-white/85 p-4 text-center backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
      {cover.error ? (
        <span>
          <span className="block text-[0.88rem] font-semibold text-[#b42318]">{cover.error}</span>
          <span role="button" tabIndex={0} onClick={onRetry} onKeyDown={(e) => e.key === 'Enter' && onRetry()} className="mt-2 inline-flex h-10 items-center rounded-full bg-[#101828] px-4 text-[0.82rem] font-semibold text-white">Try again</span>
        </span>
      ) : (
        <span className="w-2/3">
          <span className={`block text-[0.85rem] font-semibold ${INK}`}>Uploading… {Math.round(cover.progress * 100)}%</span>
          <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#eaecf0]"><span className="block h-full rounded-full bg-[#101828] transition-all" style={{ width: `${Math.max(4, cover.progress * 100)}%` }} /></span>
        </span>
      )}
    </span>
  );
}

function AutoText({ value, onChange, placeholder, className, maxLength, ariaLabel, refEl, testId }: { value: string; onChange: (v: string) => void; placeholder: string; className: string; maxLength: number; ariaLabel: string; refEl: React.RefObject<HTMLTextAreaElement | null>; testId: string }) {
  useEffect(() => {
    const el = refEl.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, refEl]);
  return <textarea ref={refEl} rows={1} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={maxLength} aria-label={ariaLabel} className={className} data-testid={testId} />;
}

function Row({ icon, title, empty, sub, onClick, badge, testId }: { icon: string; title: string; empty?: string; sub?: string; onClick: () => void; badge?: string; testId?: string }) {
  const filled = !!title;
  return (
    <li>
      <button type="button" onClick={onClick} data-testid={testId} className="flex min-h-[4rem] w-full items-center gap-3.5 py-3 text-left">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f2f4f7] text-[1.05rem] text-[#344054]" aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[0.95rem] font-semibold ${filled ? INK : 'text-[#475467]'}`}>{filled ? title : empty}</span>
          {sub && <span className="block truncate text-[0.8rem] text-[#667085]">{sub}</span>}
        </span>
        {badge && <span className="shrink-0 rounded-full bg-[#fef0c7] px-2 py-0.5 text-[0.68rem] font-semibold text-[#93370d]">{badge}</span>}
        <span className="text-[#98a2b3]" aria-hidden>›</span>
      </button>
    </li>
  );
}

function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', key); document.body.style.overflow = overflow; };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={title} data-testid="host-sheet">
      <div className="absolute inset-0 bg-[#101828]/45" onClick={onClose} style={{ animation: 'hbIn .18s ease-out' }} />
      <div className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-[22px] bg-white shadow-2xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[440px] md:rounded-none md:rounded-l-[22px] max-md:[animation:hbUp_.24s_cubic-bezier(.2,.8,.2,1)] md:[animation:hbSide_.24s_cubic-bezier(.2,.8,.2,1)]">
        <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#d0d5dd] md:hidden" aria-hidden />
        <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-2 pt-3">
          <h2 className={`text-[1.1rem] font-bold ${INK}`}>{title}</h2>
          <button type="button" onClick={onClose} className="grid h-10 w-10 place-items-center rounded-full text-[#667085] hover:bg-[#f2f4f7]" aria-label="Close">✕</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-1">{children}</div>
        <div className="shrink-0 border-t border-[#f2f4f7] px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {footer ?? <button type="button" onClick={onClose} className="h-12 w-full rounded-full bg-[#0b1f3a] text-[0.95rem] font-semibold text-white" data-testid="host-sheet-done">Done</button>}
        </div>
      </div>
    </div>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className={`text-[0.85rem] font-semibold ${INK}`}>{label}</span>
      {children}
      {hint && <span className="text-[0.78rem] text-[#667085]">{hint}</span>}
      {error && <span className="text-[0.78rem] font-semibold text-[#b42318]">{error}</span>}
    </label>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-full bg-[#f2f4f7] p-1" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`h-10 min-w-0 flex-1 truncate rounded-full px-2 text-[0.82rem] font-semibold transition ${value === v ? 'bg-white text-[#101828] shadow-sm' : 'text-[#667085]'}`}>{label}</button>
      ))}
    </div>
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-12 w-full items-center gap-3 text-left">
      <span className="min-w-0 flex-1"><span className={`block text-[0.92rem] font-semibold ${INK}`}>{label}</span>{hint && <span className="block text-[0.78rem] text-[#667085]">{hint}</span>}</span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? 'bg-[#0b1f3a]' : 'bg-[#d0d5dd]'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-[1.4rem]' : 'left-0.5'}`} /></span>
    </button>
  );
}

function DayStrip({ value, onPick, from, label }: { value: string; onPick: (d: string) => void; from?: string; label: string }) {
  const days = useMemo(() => {
    const start = from ? new Date(`${from}T12:00:00`) : new Date();
    return Array.from({ length: 45 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }, [from]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, []);
  return (
    <div ref={ref} className="no-scrollbar -mx-5 flex gap-1.5 overflow-x-auto px-5 pb-1" role="group" aria-label={label}>
      {days.map((d, i) => {
        const key = ymd(d);
        const on = key === value;
        return (
          <button key={key} type="button" aria-pressed={on} aria-label={nice(key)} onClick={() => onPick(key)}
            className={`flex h-[4.25rem] w-[3.25rem] shrink-0 flex-col items-center justify-center rounded-2xl transition ${on ? 'bg-[#101828] text-white' : 'bg-[#f2f4f7] text-[#344054]'}`}>
            <span className={`text-[0.68rem] font-semibold ${on ? 'text-white/70' : 'text-[#667085]'}`}>{i === 0 && !from ? 'Today' : DAY_NAMES[d.getDay()]}</span>
            <span className="text-[1.1rem] font-bold leading-tight">{d.getDate()}</span>
            <span className={`text-[0.62rem] ${on ? 'text-white/70' : 'text-[#98a2b3]'}`}>{MONTHS[d.getMonth()]}</span>
          </button>
        );
      })}
    </div>
  );
}

const TIMES = ['06:00', '07:00', '09:00', '12:00', '15:00', '17:00', '18:00', '19:00', '20:00', '21:00'];
const LENGTHS = [60, 90, 120, 180, 240, 480];

function WhenSheet({ f, set, patch, isEvent, zone, sessions, errors, onClose }: { f: Form; set: SetForm; patch: (p: Partial<Form>) => void; isEvent: boolean; zone: string; sessions: string[]; errors: Record<string, string>; onClose: () => void }) {
  const [more, setMore] = useState(!!f.registrationDeadline);
  const [customDate, setCustomDate] = useState('');
  const types: [Form['scheduleType'], string][] = [['ONE_TIME', 'Once'], ['MULTI_DAY', 'Several days'], ...(isEvent ? [] : ([['RECURRING', 'Repeats'], ['ONGOING', 'Ongoing']] as [Form['scheduleType'], string][]))];
  const doneLabel = f.scheduleType === 'RECURRING' && sessions.length ? `Done · ${sessions.length} session${sessions.length === 1 ? '' : 's'}` : 'Done';
  return (
    <Sheet title="Date & time" onClose={onClose} footer={<button type="button" onClick={onClose} className="h-12 w-full rounded-full bg-[#0b1f3a] text-[0.95rem] font-semibold text-white" data-testid="host-sheet-done">{doneLabel}</button>}>
      <div className="grid gap-5">
        <Segmented value={f.scheduleType} options={types} onChange={(v) => set('scheduleType', v)} />
        {errors['schedule.startsAt'] && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors['schedule.startsAt']}</p>}

        {!(f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM') && (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>{f.scheduleType === 'MULTI_DAY' ? 'First day' : f.scheduleType === 'ONE_TIME' ? 'Day' : 'Starts on'}</p>
            <DayStrip value={f.startDate} label="Choose a day" onPick={(d) => patch({ startDate: d, ...(f.endDate && f.endDate < d ? { endDate: '' } : {}) })} />
            <label className="flex items-center gap-2 text-[0.8rem] text-[#667085]">Other date <input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} className="h-10 rounded-lg border border-[#e4e7ec] px-2 text-[0.85rem] text-[#101828]" aria-label="Pick another date" /></label>
          </div>
        )}

        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Starts at</p>
          <div className="flex flex-wrap gap-1.5">
            {TIMES.map((t) => <button key={t} type="button" className={pill(f.startTime === t)} onClick={() => patch({ startTime: t, endTime: addMinutes(t, f.durationMinutes) })}>{t}</button>)}
            <input type="time" value={f.startTime} onChange={(e) => patch({ startTime: e.target.value, endTime: addMinutes(e.target.value, f.durationMinutes) })} className="h-10 rounded-full border border-[#e4e7ec] px-3 text-[0.85rem]" aria-label="Exact start time" />
          </div>
        </div>

        {(f.scheduleType === 'ONE_TIME' || f.scheduleType === 'RECURRING') && (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Lasts</p>
            <div className="flex flex-wrap gap-1.5">
              {LENGTHS.map((m) => <button key={m} type="button" className={pill(f.durationMinutes === m)} onClick={() => patch({ durationMinutes: m, endTime: addMinutes(f.startTime, m) })}>{m === 480 ? 'All day' : hours(m)}</button>)}
              <label className="inline-flex items-center gap-1.5 text-[0.8rem] text-[#667085]">ends <input type="time" value={f.endTime} onChange={(e) => {
                const [sh, sm] = f.startTime.split(':').map(Number); const [eh, em] = e.target.value.split(':').map(Number);
                const diff = (((eh * 60 + em) - (sh * 60 + sm)) % 1440 + 1440) % 1440 || 1440;
                patch({ endTime: e.target.value, durationMinutes: Math.max(10, diff) });
              }} className="h-10 rounded-full border border-[#e4e7ec] px-3 text-[0.85rem] text-[#101828]" aria-label="End time" /></label>
            </div>
          </div>
        )}

        {f.scheduleType === 'MULTI_DAY' && (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Last day</p>
            {f.startDate ? <DayStrip value={f.endDate} from={f.startDate} label="Choose the last day" onPick={(d) => set('endDate', d)} /> : <p className="text-[0.8rem] text-[#667085]">Choose the first day above.</p>}
            <label className="flex items-center gap-2 text-[0.8rem] text-[#667085]">Ends at <input type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} className="h-10 rounded-lg border border-[#e4e7ec] px-2 text-[0.85rem] text-[#101828]" aria-label="End time on the last day" /></label>
            {errors['schedule.endsAt'] && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors['schedule.endsAt']}</p>}
          </div>
        )}

        {f.scheduleType === 'RECURRING' && (
          <div className="grid gap-3 rounded-2xl bg-[#f9fafb] p-4">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Repeats</p>
            <div className="flex flex-wrap gap-1.5">{(['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'CUSTOM'] as const).map((v) => <button key={v} type="button" className={pill(f.repeatEvery === v)} onClick={() => set('repeatEvery', v)}>{{ WEEKLY: 'Every week', FORTNIGHTLY: 'Every 2 weeks', MONTHLY: 'Monthly', CUSTOM: 'Pick dates' }[v]}</button>)}</div>
            {(f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY') && (
              <div className="grid grid-cols-7 gap-1" aria-label="Repeat on">
                {DAYS.map(([label, day]) => <button key={label} type="button" aria-pressed={f.repeatDays.includes(day)} onClick={() => set('repeatDays', f.repeatDays.includes(day) ? f.repeatDays.filter((d) => d !== day) : [...f.repeatDays, day])} className={`h-10 rounded-xl text-[0.78rem] font-semibold ${f.repeatDays.includes(day) ? 'bg-[#101828] text-white' : 'bg-white text-[#344054] ring-1 ring-[#e4e7ec]'}`}>{label}</button>)}
              </div>
            )}
            {f.repeatEvery === 'CUSTOM' ? (
              <div>
                <div className="flex gap-2"><input type="date" value={customDate} onChange={(e) => setCustomDate(e.target.value)} className={input} aria-label="Add a date" />
                  <button type="button" className="h-12 shrink-0 rounded-xl bg-[#101828] px-4 text-sm font-semibold text-white" onClick={() => { if (customDate && !f.customDates.includes(customDate)) { const next = [...f.customDates, customDate].sort(); patch({ customDates: next, startDate: next[0] }); } setCustomDate(''); }}>Add</button></div>
                <div className="mt-2 flex flex-wrap gap-1.5">{f.customDates.map((d) => <button key={d} type="button" onClick={() => { const next = f.customDates.filter((x) => x !== d); patch({ customDates: next, startDate: next[0] ?? '' }); }} className="rounded-full bg-white px-3 py-1.5 text-[0.78rem] font-semibold ring-1 ring-[#e4e7ec]">{nice(d)} ✕</button>)}</div>
              </div>
            ) : (
              <label className="flex items-center gap-2 text-[0.8rem] text-[#667085]">Until <input type="date" value={f.repeatUntil} min={f.startDate} onChange={(e) => set('repeatUntil', e.target.value)} className="h-10 rounded-lg border border-[#e4e7ec] bg-white px-2 text-[0.85rem] text-[#101828]" aria-label="Repeat until" /><span>· up to 6 months</span></label>
            )}
            {sessions.length > 0 && (
              <div>
                <p className="text-[0.78rem] text-[#475467]">One listing · each date has its own sign-up</p>
                <div className="mt-1.5 flex flex-wrap gap-1">{sessions.slice(0, 8).map((d) => <span key={d} className="rounded-lg bg-white px-2 py-1 text-[0.72rem] font-semibold text-[#101828] ring-1 ring-[#eaecf0]">{nice(d)}</span>)}{sessions.length > 8 && <span className="px-1 text-[0.72rem] text-[#667085]">+{sessions.length - 8} more</span>}</div>
              </div>
            )}
          </div>
        )}

        {f.scheduleType === 'ONGOING' && (
          <label className="flex items-center gap-2 text-[0.8rem] text-[#667085]">Ends on <input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} className="h-10 rounded-lg border border-[#e4e7ec] px-2 text-[0.85rem] text-[#101828]" aria-label="Ends on" /><span>· optional</span></label>
        )}

        {more ? (
          <Field label="Sign-ups close" hint="Optional."><input type="datetime-local" value={f.registrationDeadline} onChange={(e) => set('registrationDeadline', e.target.value)} className={input} /></Field>
        ) : (
          <button type="button" onClick={() => setMore(true)} className="justify-self-start text-[0.85rem] font-semibold text-[#101828] underline">Set when sign-ups close</button>
        )}
        <p className="text-[0.75rem] text-[#667085]">Times are in {zone.replace(/_/g, ' ')}.</p>
      </div>
    </Sheet>
  );
}

function TripSheet({ f, set, config, errors, onClose }: { f: Form; set: SetForm; config: Config; errors: Record<string, string>; onClose: () => void }) {
  const [d, setD] = useState({ startDate: '', endDate: '', capacity: '12' });
  return (
    <Sheet title="Trip details & departures" onClose={onClose}>
      <div className="grid gap-5">
        <Field label="Destination" error={errors['trip.destinationId']}>
          <SearchSelect ariaLabel="Destination" placeholder="Choose a destination…" value={f.tripDestinationId} options={config.destinations.map((x) => ({ value: x.id, label: `${x.name}${x.region ? `, ${x.region}` : ''}` }))} onChange={(v) => set('tripDestinationId', v)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Days"><input type="number" min={1} max={60} value={f.durationDays} onChange={(e) => set('durationDays', e.target.value)} className={input} /></Field>
          <Field label="Nights"><input type="number" min={0} max={60} value={f.durationNights} onChange={(e) => set('durationNights', e.target.value)} className={input} /></Field>
        </div>
        <div className="grid gap-2"><p className={`text-[0.85rem] font-semibold ${INK}`}>Style</p><Segmented value={f.tripStyle} options={[['BUDGET', 'Budget'], ['COMFORT', 'Comfort'], ['LUXURY', 'Luxury']]} onChange={(v) => set('tripStyle', v)} /></div>
        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Departures</p>
          <p className="text-[0.78rem] text-[#667085]">Travellers book a seat on one of these.</p>
          <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[#f9fafb] p-3">
            <Field label="Leaves"><input type="date" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} className={input} /></Field>
            <Field label="Returns"><input type="date" value={d.endDate} min={d.startDate} onChange={(e) => setD({ ...d, endDate: e.target.value })} className={input} /></Field>
            <Field label="Seats"><input type="number" min={1} max={200} value={d.capacity} onChange={(e) => setD({ ...d, capacity: e.target.value })} className={input} /></Field>
            <button type="button" disabled={!d.startDate || !d.endDate || d.endDate < d.startDate} onClick={() => { set('departures', [...f.departures, d].sort((a, b) => a.startDate.localeCompare(b.startDate))); setD({ startDate: '', endDate: '', capacity: d.capacity }); }} className="h-12 self-end rounded-xl bg-[#101828] text-sm font-semibold text-white disabled:opacity-40">Add departure</button>
          </div>
          {f.departures.map((x, i) => (
            <div key={`${x.startDate}-${i}`} className="flex items-center justify-between rounded-xl border border-[#eaecf0] px-3 py-2.5 text-[0.85rem]">
              <span><strong>{nice(x.startDate)}</strong> → {nice(x.endDate)} · {x.capacity} seats</span>
              <button type="button" onClick={() => set('departures', f.departures.filter((_, j) => j !== i))} className="grid h-9 w-9 place-items-center text-[#b42318]" aria-label="Remove departure">✕</button>
            </div>
          ))}
        </div>
      </div>
    </Sheet>
  );
}

function WhereSheet({ f, set, patch, isTrip, countries, cities, country, errors, onCity, onClose }: { f: Form; set: SetForm; patch: (p: Partial<Form>) => void; isTrip: boolean; countries: Country[]; cities: City[]; country?: Country; errors: Record<string, string>; onCity: (value: string, label: string) => Promise<void> | void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [remote, setRemote] = useState<SearchOption[]>([]);
  const [pickCountry, setPickCountry] = useState(!country);
  const [extra, setExtra] = useState('');
  const recent = useMemo(() => readLocal<Place[]>(PLACES_KEY, []).filter((p) => p.countryId === f.countryId), [f.countryId]);

  useEffect(() => {
    if (!country || q.trim().length < 2) return setRemote([]);
    const t = window.setTimeout(() => {
      searchWorldCities((path) => api.get(path), country.code, q.trim()).then(setRemote).catch(() => setRemote([]));
    }, 300);
    return () => window.clearTimeout(t);
  }, [q, country]);

  const needle = q.trim().toLowerCase();
  const localCities = needle ? cities.filter((c) => c.name.toLowerCase().includes(needle)).slice(0, 6) : [];
  const remoteCities = remote.filter((r) => !localCities.some((c) => c.name.toLowerCase() === r.label.toLowerCase())).slice(0, 6);
  const recentHits = (needle ? recent.filter((p) => `${p.venue} ${p.meetingPoint} ${p.cityName}`.toLowerCase().includes(needle)) : recent).slice(0, 4);

  const close = () => {
    if (f.mode === 'IN_PERSON' && (f.venue.trim() || f.meetingPoint.trim())) {
      const place: Place = { cityId: f.cityId, cityName: f.cityName, countryId: f.countryId, venue: f.venue.trim(), meetingPoint: f.meetingPoint.trim() };
      const list = [place, ...readLocal<Place[]>(PLACES_KEY, []).filter((p) => !(p.venue === place.venue && p.meetingPoint === place.meetingPoint && p.cityId === place.cityId))].slice(0, 8);
      writeLocal(PLACES_KEY, list);
    }
    onClose();
  };

  return (
    <Sheet title="Location" onClose={close}>
      <div className="grid gap-4">
        {!isTrip && <Segmented value={f.mode} options={[['IN_PERSON', 'In person'], ['ONLINE', 'Online']]} onChange={(v) => set('mode', v)} />}

        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#f9fafb] px-3 py-2">
          <span className="min-w-0 truncate text-[0.88rem] text-[#344054]">Country: <strong className={INK}>{country?.name ?? 'Not chosen'}</strong></span>
          <button type="button" onClick={() => setPickCountry((v) => !v)} className="h-9 shrink-0 rounded-full px-3 text-[0.82rem] font-semibold text-[#101828] underline">{pickCountry ? 'Close' : 'Change'}</button>
        </div>
        {pickCountry && (
          <SearchSelect ariaLabel="Country" placeholder="Type a country…" value={f.countryId} options={countries.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(next) => { const c = countries.find((x) => x.id === next); patch({ countryId: next, cityId: '', cityName: '', region: '', currency: c?.currency || f.currency }); setPickCountry(false); }} />
        )}
        {errors['location.countryId'] && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors['location.countryId']}</p>}

        {f.mode === 'ONLINE' ? (
          <Field label="Online link or instructions" hint="Shared only with confirmed participants." error={errors['location.onlineDetails']}>
            <input value={f.onlineDetails} onChange={(e) => set('onlineDetails', e.target.value)} maxLength={500} className={input} placeholder="Meeting link or platform" />
          </Field>
        ) : (
          <>
            {f.cityId || f.cityName ? (
              <div className="flex items-center gap-2">
                <span className={`inline-flex min-h-10 items-center gap-2 rounded-full bg-[#101828] px-3.5 text-[0.85rem] font-semibold text-white`}>📍 {f.cityName || cities.find((c) => c.id === f.cityId)?.name || 'City'}</span>
                <button type="button" onClick={() => void onCity('', '')} className="text-[0.82rem] font-semibold text-[#667085] underline">Change city</button>
              </div>
            ) : (
              <div className="grid gap-1">
                <input value={q} onChange={(e) => setQ(e.target.value)} className={`${input} pl-10`} placeholder={country ? `Search a city or venue in ${country.name}` : 'Choose a country first'} disabled={!country} aria-label="Search a city or venue" data-testid="host-place-search"
                  style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2718%27 height=%2718%27 fill=%27none%27 stroke=%27%23667085%27 stroke-width=%272%27%3E%3Ccircle cx=%278%27 cy=%278%27 r=%276%27/%3E%3Cpath d=%27m13 13 4 4%27/%3E%3C/svg%3E")', backgroundRepeat: 'no-repeat', backgroundPosition: '12px center' }} />
                <ul className="divide-y divide-[#f2f4f7]">
                  {recentHits.map((p, i) => (
                    <li key={`r${i}`}><button type="button" onClick={() => { patch({ cityId: p.cityId, cityName: p.cityName, venue: p.venue, meetingPoint: p.meetingPoint }); setQ(''); }} className="flex min-h-12 w-full items-center gap-3 py-2 text-left">
                      <span aria-hidden>🕘</span><span className="min-w-0"><span className={`block truncate text-[0.9rem] font-semibold ${INK}`}>{p.venue || p.meetingPoint}</span><span className="block truncate text-[0.75rem] text-[#667085]">Used before · {p.cityName}</span></span></button></li>
                  ))}
                  {localCities.map((c) => (
                    <li key={c.id}><button type="button" onClick={() => { void onCity(c.id, c.name); setQ(''); }} className="flex min-h-12 w-full items-center gap-3 py-2 text-left"><span aria-hidden>🏙️</span><span className={`text-[0.9rem] font-semibold ${INK}`}>{c.name}</span></button></li>
                  ))}
                  {remoteCities.map((c) => (
                    <li key={c.value}><button type="button" onClick={() => { void onCity(c.value, c.label); setQ(''); }} className="flex min-h-12 w-full items-center gap-3 py-2 text-left"><span aria-hidden>🏙️</span><span className="min-w-0"><span className={`block text-[0.9rem] font-semibold ${INK}`}>{c.label}</span>{c.hint && <span className="block text-[0.75rem] text-[#667085]">{c.hint}</span>}</span></button></li>
                  ))}
                  {needle.length >= 2 && (
                    <li><button type="button" onClick={() => { set('venue', q.trim()); setQ(''); }} className="flex min-h-12 w-full items-center gap-3 py-2 text-left"><span aria-hidden>➕</span><span className={`text-[0.9rem] font-semibold ${INK}`}>Use “{q.trim()}” as the venue</span></button></li>
                  )}
                </ul>
              </div>
            )}

            <Field label="Venue" hint="A public place name."><input value={f.venue} onChange={(e) => set('venue', e.target.value)} maxLength={200} className={input} placeholder="e.g. Coco Beach" /></Field>
            <Field label="Public meeting point" hint="Everyone sees this. Never a home address." error={errors['location.meetingPoint']}><input value={f.meetingPoint} onChange={(e) => set('meetingPoint', e.target.value)} maxLength={200} className={input} placeholder="e.g. By the main gate" /></Field>
            <div className="grid gap-2">
              <p className={`text-[0.85rem] font-semibold ${INK}`}>More meeting points</p>
              {f.extraPoints.map((p, i) => <div key={`${p}-${i}`} className="flex items-center justify-between rounded-xl bg-[#f9fafb] px-3 py-2 text-[0.85rem]"><span className="min-w-0 truncate">{p}</span><button type="button" onClick={() => set('extraPoints', f.extraPoints.filter((_, j) => j !== i))} className="grid h-8 w-8 place-items-center text-[#b42318]" aria-label={`Remove ${p}`}>✕</button></div>)}
              {f.extraPoints.length < 4 && (
                <div className="flex gap-2"><input value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && extra.trim()) { e.preventDefault(); set('extraPoints', [...f.extraPoints, extra.trim()]); setExtra(''); } }} maxLength={120} className={input} placeholder="e.g. Second pick-up at the mall" aria-label="Another meeting point" />
                  <button type="button" disabled={!extra.trim()} onClick={() => { set('extraPoints', [...f.extraPoints, extra.trim()]); setExtra(''); }} className="h-12 shrink-0 rounded-xl bg-[#f2f4f7] px-4 text-sm font-semibold text-[#101828] disabled:opacity-50">Add</button></div>
              )}
            </div>
            <Field label="Region or area" hint="Optional."><input value={f.region} onChange={(e) => set('region', e.target.value)} maxLength={120} className={input} /></Field>
            <Field label="Directions" hint="Optional. How to find it."><textarea value={f.directions} onChange={(e) => set('directions', e.target.value)} maxLength={800} rows={2} className={textarea} /></Field>
            <div className="rounded-2xl border border-[#eaecf0] p-4">
              <Field label="🔒 Exact spot (private)" hint="Only people whose place is confirmed see this. Keep the public point general.">
                <input value={f.privateLocation} onChange={(e) => set('privateLocation', e.target.value)} maxLength={300} className={input} placeholder="Exact address, gate or room" data-testid="host-private-location" />
              </Field>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

function JoinSheet({ f, set, isTrip, adultsOnly, paidRefusal, decision, errors, onClose }: { f: Form; set: SetForm; isTrip: boolean; adultsOnly: boolean; paidRefusal: string | null; decision: ReturnType<typeof hostDecision> | null; errors: Record<string, string>; onClose: () => void }) {
  const [more, setMore] = useState(!!(f.minParticipants || f.ageRestriction || f.eligibility));
  const cap = f.capacity ? Number(f.capacity) : 0;
  return (
    <Sheet title="Participation" onClose={onClose}>
      <div className="grid gap-5">
        <Segmented value={f.paid ? 'PAID' : 'FREE'} options={[['FREE', 'Free'], ['PAID', 'Paid']]} onChange={(v) => set('paid', v === 'PAID')} />
        {f.paid && paidRefusal && <p className="rounded-xl bg-[#fef3f2] p-3 text-[0.82rem] text-[#912018]">{paidRefusal}</p>}
        {f.paid && !paidRefusal && (
          <div className="grid gap-3">
            <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
              <Field label="Currency"><SearchSelect ariaLabel="Currency" value={f.currency} options={Object.keys(CURRENCIES).map((c) => ({ value: c, label: c }))} onChange={(v) => set('currency', v)} /></Field>
              <Field label={isTrip ? 'Price per person' : 'Price'} error={errors['participation.price']}><input type="number" inputMode="decimal" min={0} value={f.price} onChange={(e) => set('price', e.target.value)} className={input} placeholder="0" data-testid="host-price" /></Field>
            </div>
            {!isTrip && <Field label="How people pay" hint="A place is confirmed only after you check the payment. Enhakkore does not collect the money." error={errors['participation.paymentInstructions']}><textarea value={f.paymentInstructions} onChange={(e) => set('paymentInstructions', e.target.value)} maxLength={1000} rows={2} className={textarea} placeholder="e.g. Mobile money to the business number; send the reference" /></Field>}
            {decision?.allowed && decision.review && <p className="text-[0.78rem] text-[#93370d]">Paid listings are checked by the team before they go live.</p>}
          </div>
        )}

        {!isTrip && (
          <>
            <div className="grid gap-2">
              <p className={`text-[0.85rem] font-semibold ${INK}`}>Who can join</p>
              {([['OPEN', 'Anyone', 'They’re in as soon as they join'], ['APPROVAL', 'By request', 'You approve each person'], ['INVITE', 'Invite only', 'Hidden from Explore — share a private link']] as const).map(([v, t, d]) => (
                <button key={v} type="button" role="radio" aria-checked={f.joinMode === v} onClick={() => set('joinMode', v)} className={`flex min-h-14 items-center gap-3 rounded-2xl border px-4 py-2.5 text-left transition ${f.joinMode === v ? 'border-[#101828] bg-[#f9fafb]' : 'border-[#eaecf0]'}`}>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${f.joinMode === v ? 'border-[#101828]' : 'border-[#d0d5dd]'}`}>{f.joinMode === v && <span className="h-2.5 w-2.5 rounded-full bg-[#101828]" />}</span>
                  <span className="min-w-0"><span className={`block text-[0.92rem] font-semibold ${INK}`}>{t}</span><span className="block text-[0.78rem] text-[#667085]">{d}</span></span>
                </button>
              ))}
            </div>
            <div className="grid gap-2">
              <p className={`text-[0.85rem] font-semibold ${INK}`}>Places</p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => set('capacity', cap > 1 ? String(cap - 1) : '')} className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-[#d0d5dd] text-xl" aria-label="Fewer places">−</button>
                <input type="number" min={1} value={f.capacity} onChange={(e) => set('capacity', e.target.value)} className={`${input} w-20 min-w-0 text-center`} placeholder="∞" aria-label="Maximum people" data-testid="host-capacity" />
                <button type="button" onClick={() => set('capacity', String(cap ? cap + 1 : 10))} className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-[#d0d5dd] text-xl" aria-label="More places">+</button>
                <button type="button" onClick={() => set('capacity', '')} className={`${pill(!f.capacity)} ml-auto shrink-0 whitespace-nowrap`}>No limit</button>
              </div>
              {errors['participation.capacity'] && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors['participation.capacity']}</p>}
              {!!f.capacity && <Toggle on={f.waitlist} onChange={(v) => set('waitlist', v)} label="Waitlist when full" hint="People join a queue and move up if someone leaves." />}
            </div>
          </>
        )}

        {adultsOnly && <p className="rounded-xl bg-[#fffaeb] p-3 text-[0.82rem] font-semibold text-[#93370d]">18+ only — shown on the listing automatically.</p>}
        {more ? (
          <div className="grid gap-3">
            {!isTrip && <Field label="Minimum people to go ahead" hint="Optional."><input type="number" min={1} value={f.minParticipants} onChange={(e) => set('minParticipants', e.target.value)} className={input} /></Field>}
            {!adultsOnly && <Field label="Age limit" hint="Optional."><input value={f.ageRestriction} onChange={(e) => set('ageRestriction', e.target.value)} maxLength={60} className={input} placeholder="e.g. 16+" /></Field>}
            <Field label="Who it’s for" hint="Optional."><input value={f.eligibility} onChange={(e) => set('eligibility', e.target.value)} maxLength={500} className={input} placeholder="e.g. Beginners welcome" /></Field>
          </div>
        ) : (
          <button type="button" onClick={() => setMore(true)} className="justify-self-start text-[0.85rem] font-semibold text-[#101828] underline">Minimum, age and who it’s for</button>
        )}
      </div>
    </Sheet>
  );
}

function HostSheet({ f, set, isTrip, errors, onClose }: { f: Form; set: SetForm; isTrip: boolean; errors: Record<string, string>; onClose: () => void }) {
  const [groups, setGroups] = useState<ManagedGroup[] | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ username: string; firstName: string; avatarUrl: string | null }[]>([]);
  const [showPhone, setShowPhone] = useState(!!f.organiserPhone);

  useEffect(() => {
    if (f.hostType === 'INDIVIDUAL' || groups) return;
    api.get<{ groups: ManagedGroup[] }>('/host/overview').then((r) => setGroups(r.groups.filter((g) => ['OWNER', 'ADMIN', 'MODERATOR'].includes(g.role)))).catch(() => setGroups([]));
  }, [f.hostType, groups]);

  useEffect(() => {
    const needle = q.trim().replace(/^@/, '');
    if (needle.length < 2) return setFound([]);
    const t = window.setTimeout(() => {
      api.get<{ items: { username: string; firstName: string; avatarUrl: string | null }[] }>(`/community/usernames?q=${encodeURIComponent(needle)}`).then((r) => setFound(r.items)).catch(() => setFound([]));
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const addCoHost = (username: string) => {
    const u = username.trim().replace(/^@/, '').toLowerCase();
    if (u && !f.coHosts.includes(u) && f.coHosts.length < 5) set('coHosts', [...f.coHosts, u]);
    setQ('');
    setFound([]);
  };

  return (
    <Sheet title="Host" onClose={onClose}>
      <div className="grid gap-5">
        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Hosted by</p>
          <div className="flex flex-wrap gap-1.5">{(['INDIVIDUAL', 'COMMUNITY', 'CLUB', 'ORGANISATION'] as const).map((v) => <button key={v} type="button" className={pill(f.hostType === v)} onClick={() => set('hostType', v)}>{{ INDIVIDUAL: 'Me', COMMUNITY: 'A community', CLUB: 'A team or club', ORGANISATION: 'An organisation' }[v]}</button>)}</div>
        </div>
        {f.hostType !== 'INDIVIDUAL' && (
          <>
            {groups && groups.length > 0 && (
              <Field label="One of your groups" hint="Only groups you manage.">
                <SearchSelect ariaLabel="Group" placeholder="Choose a group…" value={f.communityId} emptyLabel="None" options={groups.map((g) => ({ value: g.id, label: g.name }))}
                  onChange={(v) => { set('communityId', v); const g = groups.find((x) => x.id === v); if (g && !f.displayName) set('displayName', g.name); }} />
              </Field>
            )}
            <Field label="Name shown on the listing" error={errors['host.displayName']}><input value={f.displayName} onChange={(e) => set('displayName', e.target.value)} maxLength={120} className={input} placeholder="e.g. Dar Runners" /></Field>
          </>
        )}

        {!isTrip && (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Co-hosts <span className="font-normal text-[#667085]">· up to 5</span></p>
            {f.coHosts.length > 0 && <div className="flex flex-wrap gap-1.5">{f.coHosts.map((u) => <button key={u} type="button" onClick={() => set('coHosts', f.coHosts.filter((x) => x !== u))} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-[#f2f4f7] px-3 text-[0.82rem] font-semibold text-[#101828]" aria-label={`Remove @${u}`}>@{u} <span aria-hidden>✕</span></button>)}</div>}
            {f.coHosts.length < 5 && (
              <>
                <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (q.trim().length >= 2) addCoHost(q); } }} className={input} placeholder="Search by @username" aria-label="Search co-hosts by username" data-testid="host-cohost-search" />
                {found.length > 0 && (
                  <ul className="divide-y divide-[#f2f4f7] rounded-xl border border-[#eaecf0]">
                    {found.map((p) => (
                      <li key={p.username}><button type="button" onClick={() => addCoHost(p.username)} className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="h-8 w-8 rounded-full object-cover" loading="lazy" /> : <span className="grid h-8 w-8 place-items-center rounded-full bg-[#f2f4f7] text-[0.8rem] font-bold text-[#475467]">{p.firstName.charAt(0)}</span>}
                        <span className="min-w-0"><span className={`block text-[0.9rem] font-semibold ${INK}`}>@{p.username}</span><span className="block text-[0.75rem] text-[#667085]">{p.firstName}</span></span>
                      </button></li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {errors['host.coHostUsernames'] && <p className="text-[0.8rem] font-semibold text-[#b42318]">{errors['host.coHostUsernames']}</p>}
            <p className="text-[0.75rem] text-[#667085]">Co-hosts can manage the listing and its participants.</p>
          </div>
        )}

        <div className="rounded-2xl bg-[#f9fafb] p-4">
          <p className={`text-[0.88rem] font-semibold ${INK}`}>Contact details</p>
          <p className="mt-1 text-[0.8rem] leading-relaxed text-[#475467]">Participants message you through Enhakkore. Your phone number is never shown on the listing. The Enhakkore team uses the number on your profile only if it needs to reach you about this listing.</p>
          {showPhone ? (
            <div className="mt-3"><Field label="Different number for this listing" hint="Optional. Only the Enhakkore team sees it." error={errors['host.organiserPhone']}><input type="tel" value={f.organiserPhone} onChange={(e) => set('organiserPhone', e.target.value)} maxLength={30} className={input} placeholder="+255…" /></Field></div>
          ) : (
            <button type="button" onClick={() => setShowPhone(true)} className="mt-2 text-[0.82rem] font-semibold text-[#101828] underline">Use a different number for this listing</button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

function TagsSheet({ tags, onChange, onClose }: { tags: string[]; onChange: (t: string[]) => void; onClose: () => void }) {
  const [draft, setDraft] = useState('');
  const add = () => { const t = draft.trim().replace(/^#/, ''); if (t && !tags.includes(t) && tags.length < 10) onChange([...tags, t]); setDraft(''); };
  return (
    <Sheet title="Tags" onClose={onClose}>
      <div className="grid gap-3">
        <div className="flex gap-2"><input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} maxLength={40} className={input} placeholder="e.g. beginners" aria-label="New tag" />
          <button type="button" onClick={add} className="h-12 shrink-0 rounded-xl bg-[#101828] px-4 text-sm font-semibold text-white">Add</button></div>
        <div className="flex flex-wrap gap-1.5">{tags.map((t) => <button key={t} type="button" onClick={() => onChange(tags.filter((x) => x !== t))} className="inline-flex min-h-9 items-center rounded-full bg-[#f2f4f7] px-3 text-[0.82rem] font-semibold text-[#344054]">#{t} ✕</button>)}</div>
        <p className="text-[0.75rem] text-[#667085]">Up to 10.</p>
      </div>
    </Sheet>
  );
}

function AddSheet({ option, noun, isTrip, f, onPick, onClose }: { option: ConfigOption; noun: string; isTrip: boolean; f: Form; onPick: (id: string) => void; onClose: () => void }) {
  const icons: Record<string, string> = { list: '☰', number: '#', select: '◉', chips: '◎', toggle: '◐', text: '✎', textarea: '¶' };
  const has = (key: string) => f.added.includes(key) || (f.details[key] !== undefined && f.details[key] !== '' && !(Array.isArray(f.details[key]) && !(f.details[key] as unknown[]).length));
  const general: [string, string, string, boolean][] = [
    ['media', '🖼️', 'Photos & video', f.gallery.length > 0 || !!f.videoUrl],
    [isTrip ? 'trip' : 'when', '🗓️', isTrip ? 'Departures' : 'Date & sessions', isTrip ? f.departures.length > 0 : !!f.startDate],
    ['where', '📍', 'Meeting point', !!(f.meetingPoint || f.venue)],
    ...(isTrip ? [] : ([['join', '👥', 'Participant limit', !!f.capacity], ['host', '🤝', 'Co-host', f.coHosts.length > 0]] as [string, string, string, boolean][])),
    ['join', '💳', 'Ticket & payment', f.paid],
    ['requirements', '✓', 'Requirements', !!f.requirements],
    ...(isTrip ? [] : ([['options', '💬', 'Chat & check-in', f.chatEnabled || f.verification !== 'NONE']] as [string, string, string, boolean][])),
    ['tags', '#', 'Tags', f.tags.length > 0],
  ];
  const Tile = ({ id, icon, label, on }: { id: string; icon: string; label: string; on: boolean }) => (
    <button type="button" onClick={() => onPick(id)} className={`flex min-h-[4.5rem] flex-col items-start justify-between rounded-2xl p-3 text-left transition active:scale-[0.98] ${on ? 'bg-[#101828] text-white' : 'bg-[#f2f4f7] text-[#101828]'}`} data-testid={`host-add-${id}`}>
      <span className="text-[1.05rem]" aria-hidden>{icon}</span>
      <span className="text-[0.85rem] font-semibold leading-tight">{label}{on && <span className="sr-only"> (added)</span>}</span>
    </button>
  );
  return (
    <Sheet title="Add to your listing" onClose={onClose} footer={<button type="button" onClick={onClose} className="h-12 w-full rounded-full border border-[#d0d5dd] text-[0.95rem] font-semibold text-[#344054]">Close</button>}>
      {option.fields.length > 0 && (
        <>
          <p className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#667085]">For this {noun}</p>
          <div className="mt-2 grid grid-cols-2 gap-2 min-[400px]:grid-cols-3">
            {option.fields.map((fd) => <Tile key={fd.key} id={`field:${fd.key}`} icon={icons[fd.type] ?? '•'} label={fd.key === 'goodToKnow' ? 'Custom info' : fd.label} on={has(fd.key)} />)}
          </div>
        </>
      )}
      <p className="mt-5 text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#667085]">General</p>
      <div className="mt-2 grid grid-cols-2 gap-2 min-[400px]:grid-cols-3">
        {general.map(([id, icon, label, on]) => <Tile key={`${id}-${label}`} id={id} icon={icon} label={label} on={on} />)}
      </div>
    </Sheet>
  );
}

function DetailField({ field: fd, value, onChange, missing }: { field: HostField; value: unknown; onChange: (v: unknown) => void; missing: boolean }) {
  const [draft, setDraft] = useState('');
  const err = missing ? 'Required.' : undefined;
  if (fd.type === 'toggle') return <Toggle on={!!value} onChange={onChange} label={fd.label} hint={fd.help} />;
  if (fd.type === 'chips' || fd.type === 'select') {
    const list = Array.isArray(value) ? (value as string[]) : typeof value === 'string' && value ? [value] : [];
    const multi = fd.type === 'chips';
    return (
      <Field label={fd.label} hint={fd.help} error={err}>
        <div className="flex flex-wrap gap-1.5">{fd.options?.map((o) => <button key={o} type="button" className={pill(list.includes(o))} onClick={() => onChange(multi ? (list.includes(o) ? list.filter((x) => x !== o) : [...list, o]) : list.includes(o) ? '' : o)}>{o}</button>)}</div>
      </Field>
    );
  }
  if (fd.type === 'number') {
    const n = typeof value === 'number' ? value : undefined;
    const clamp = (x: number) => Math.max(fd.min ?? 0, Math.min(fd.max ?? 100000, x));
    return (
      <Field label={`${fd.label}${fd.unit ? ` (${fd.unit})` : ''}`} hint={fd.help} error={err}>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onChange(clamp((n ?? 1) - 1))} className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-[#d0d5dd] text-xl" aria-label="Less">−</button>
          <input type="number" inputMode="decimal" min={fd.min} max={fd.max} value={n ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : clamp(Number(e.target.value)))} className={`${input} w-28 text-center`} placeholder={fd.placeholder ?? '0'} />
          <button type="button" onClick={() => onChange(clamp((n ?? 0) + 1))} className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-[#d0d5dd] text-xl" aria-label="More">+</button>
        </div>
      </Field>
    );
  }
  if (fd.type === 'textarea') return <Field label={fd.label} hint={fd.help} error={err}><textarea value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} rows={4} className={textarea} placeholder={fd.placeholder} /></Field>;
  if (fd.type === 'list') {
    const list = Array.isArray(value) ? (value as string[]) : [];
    const add = () => { const v = draft.trim(); if (v && !list.includes(v) && list.length < 30) onChange([...list, v]); setDraft(''); };
    return (
      <Field label={fd.label} hint={fd.help} error={err}>
        <div className="flex gap-2"><input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} className={input} placeholder={fd.placeholder} aria-label={`Add to ${fd.label}`} /><button type="button" onClick={add} className="h-12 shrink-0 rounded-xl bg-[#101828] px-4 text-sm font-semibold text-white">Add</button></div>
        {list.length > 0 && <ul className="mt-2 grid gap-1">{list.map((v) => <li key={v} className="flex items-center justify-between rounded-xl bg-[#f9fafb] px-3 py-2 text-[0.88rem]"><span className="min-w-0 truncate">{v}</span><button type="button" onClick={() => onChange(list.filter((x) => x !== v))} className="grid h-8 w-8 place-items-center text-[#b42318]" aria-label={`Remove ${v}`}>✕</button></li>)}</ul>}
      </Field>
    );
  }
  return <Field label={fd.label} hint={fd.help} error={err}><input value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} className={input} placeholder={fd.placeholder} /></Field>;
}

const when = (iso: string, zone: string) => new Date(iso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: zone });

function ListingView({ f, option, destination, city, country, startIso, zone, priceMinor, sessions, hostName }: { f: Form; option: ConfigOption; destination: Destination; city?: City; country?: Country; startIso: string; zone: string; priceMinor: number; sessions: number; hostName: string }) {
  const place = f.mode === 'ONLINE' ? 'Online' : [f.venue || f.meetingPoint, f.cityName || city?.name, country?.name].filter(Boolean).join(', ');
  const filled = option.fields.filter((fd) => fieldSummary(fd, f.details[fd.key]));
  return (
    <article className="mx-auto max-w-[640px] pb-8" data-testid="host-preview">
      <div className="relative aspect-[16/10] bg-[#f2f4f7] md:mt-4 md:overflow-hidden md:rounded-[20px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {f.coverImage ? <img src={f.coverImage} alt="" className="h-full w-full object-cover" /> : <span className="absolute inset-0 grid place-items-center text-6xl" aria-hidden>{option.icon}</span>}
        {f.joinMode === 'INVITE' && destination !== 'TRAVEL' && <span className="absolute left-3 top-3 rounded-full bg-[#101828]/85 px-3 py-1 text-[0.72rem] font-semibold text-white">🔒 Private</span>}
        {option.adultsOnly && <span className="absolute right-3 top-3 rounded-full bg-[#b42318] px-2.5 py-1 text-[0.72rem] font-semibold text-white">18+</span>}
      </div>
      <div className="px-4 pt-4">
        <p className="text-[0.75rem] font-semibold uppercase tracking-[0.08em] text-[#b3802b]">{option.label} · {destination === 'TRAVEL' ? 'Trip' : destination === 'EVENT' ? 'Event' : 'Activity'}</p>
        <h1 className={`mt-1 text-[1.6rem] font-bold leading-tight [overflow-wrap:anywhere] ${INK}`}>{f.title || 'Your title'}</h1>
        <p className="mt-1 text-[0.88rem] text-[#475467]">Hosted by {hostName}{f.coHosts.length ? ` with ${f.coHosts.map((u) => `@${u}`).join(', ')}` : ''}</p>
        <ul className="mt-4 grid gap-3 border-y border-[#f2f4f7] py-4 text-[0.92rem] text-[#344054]">
          <li className="flex gap-3"><span aria-hidden>🗓️</span><span>{destination === 'TRAVEL' ? (f.departures.length ? f.departures.map((d) => `${nice(d.startDate)} → ${nice(d.endDate)}`).join(' · ') : 'Dates to come') : startIso ? `${when(startIso, zone)}${sessions > 1 ? ` · ${sessions} sessions` : f.scheduleType === 'ONGOING' ? ' · ongoing' : ''}` : 'Date to come'}</span></li>
          <li className="flex gap-3"><span aria-hidden>📍</span><span>{place || 'Location to come'}{f.mode === 'IN_PERSON' && f.privateLocation ? <span className="block text-[0.8rem] text-[#667085]">🔒 Exact spot shared once your place is confirmed</span> : null}{f.extraPoints.length > 0 && <span className="block text-[0.8rem] text-[#667085]">Also meeting at: {f.extraPoints.join('; ')}</span>}</span></li>
          <li className="flex gap-3"><span aria-hidden>🎟️</span><span>{priceMinor > 0 ? formatMoney({ amount: priceMinor, currency: f.currency }) : 'Free'}{f.capacity && destination !== 'TRAVEL' ? ` · ${f.capacity} places` : ''}{destination !== 'TRAVEL' && f.joinMode === 'APPROVAL' ? ' · host approves each request' : ''}</span></li>
        </ul>
        {f.description && <p className="mt-4 whitespace-pre-line text-[0.95rem] leading-relaxed text-[#344054]">{f.description}</p>}
        {filled.length > 0 && (
          <dl className="mt-5 grid gap-3">
            {filled.map((fd) => (
              <div key={fd.key}>
                <dt className={`text-[0.82rem] font-semibold ${INK}`}>{fd.label}</dt>
                <dd className="text-[0.9rem] text-[#475467]">{Array.isArray(f.details[fd.key]) && fd.type === 'list' ? <ul className="list-disc pl-5">{(f.details[fd.key] as string[]).map((v) => <li key={v}>{v}</li>)}</ul> : fieldSummary(fd, f.details[fd.key])}</dd>
              </div>
            ))}
          </dl>
        )}
        {f.requirements && <div className="mt-5"><p className={`text-[0.82rem] font-semibold ${INK}`}>Before you come</p><p className="text-[0.9rem] text-[#475467]">{f.requirements}</p></div>}
        {f.tags.length > 0 && <div className="mt-4 flex flex-wrap gap-1.5">{f.tags.map((t) => <span key={t} className="rounded-full bg-[#f2f4f7] px-2.5 py-1 text-[0.75rem] font-semibold text-[#475467]">#{t}</span>)}</div>}
        <div className="mt-6 h-12 rounded-full bg-[#0b1f3a] text-center text-[0.92rem] font-semibold leading-[3rem] text-white" aria-hidden>{destination === 'TRAVEL' ? 'Book a seat' : f.joinMode === 'APPROVAL' ? 'Request to join' : priceMinor > 0 ? 'Get a place' : 'Join'}</div>
      </div>
    </article>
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
    <div className="mx-auto max-w-md px-4 pt-14 text-center" data-testid="host-done">
      <div className={`mx-auto grid h-20 w-20 place-items-center rounded-full text-4xl ${live ? 'bg-[#ecfdf3]' : 'bg-[#fffaeb]'}`} aria-hidden>{live ? '🎉' : '⏳'}</div>
      <h1 className={`mt-4 text-2xl font-bold ${INK}`}>{live ? (result.visibility === 'PRIVATE' ? 'Live — privately' : 'You’re live!') : 'Submitted for review'}</h1>
      <p className="mt-1 text-[0.95rem] text-[#475467]">{result.message}</p>
      {result.why && <p className="mt-3 rounded-xl bg-[#fffaeb] p-3 text-[0.85rem] text-[#93370d]">{result.why}</p>}
      <div className="mt-6 grid gap-2">
        {live && <Link href={result.url} className="inline-flex h-12 items-center justify-center rounded-full bg-[#0b1f3a] text-sm font-semibold text-white">View listing</Link>}
        {live && <button type="button" onClick={() => void share()} className="h-12 rounded-full border border-[#d0d5dd] text-sm font-semibold text-[#101828]">{copied ? 'Link copied ✓' : result.visibility === 'PRIVATE' ? 'Share the invite link' : 'Share'}</button>}
        <Link href="/account/host" className="inline-flex h-12 items-center justify-center rounded-full border border-[#d0d5dd] text-sm font-semibold text-[#101828]">Manage what I host</Link>
        <button type="button" onClick={onAnother} className="h-11 text-sm font-semibold text-[#475467] underline">Host something else</button>
      </div>
    </div>
  );
}

function PickerSkeleton() {
  return (
    <div className="mx-auto max-w-[640px] animate-pulse px-4 pt-20">
      <div className="h-8 w-2/3 rounded-lg bg-[#f2f4f7]" />
      <div className="mt-8 grid gap-4">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="flex items-center gap-3"><div className="h-12 w-12 rounded-2xl bg-[#f2f4f7]" /><div className="h-5 flex-1 rounded bg-[#f2f4f7]" /></div>)}</div>
    </div>
  );
}
