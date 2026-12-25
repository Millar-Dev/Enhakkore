import { hostDecision, localToUtc, missingDetails, toMinor, type HostContext, type HostDecision, type HostField, type HostOption } from '@enhakkore/shared';

/**
 * The hosting builder's form, the same shape the website saves, so a draft
 * started on the website can be finished in the app and the other way round.
 * Everything here is plain logic (no React) so it can be tested.
 */

export type Destination = 'ACTIVITY' | 'EVENT' | 'TRAVEL';
export interface ConfigOption extends HostOption {
  categoryId: string | null;
  alwaysReviewed: boolean;
  fields: HostField[];
}
export interface BuilderConfig {
  options: ConfigOption[];
  context: HostContext;
  destinations: { id: string; name: string; country: string; region: string | null }[];
}
export interface Draft {
  id: string;
  optionKey: string;
  destination: Destination;
  title: string;
  data: Partial<Form>;
  publishedId: string | null;
  updatedAt: string;
}
export interface Country {
  id: string;
  code: string;
  name: string;
  slug: string;
  timezone: string;
  currency?: string;
}
export interface City {
  id: string;
  name: string;
  timezone: string | null;
}
export interface Published {
  type: Destination;
  id: string;
  slug: string;
  status: string;
  url: string;
  visibility: string;
  review: boolean;
  why: string | null;
  message: string;
}
export interface MyListing {
  type: 'ACTIVITY' | 'EVENT';
  id: string;
  slug: string;
  title: string;
  status: string;
  visibility: string;
  startsAt: string | null;
  image: string | null;
  kind: string | null;
  url: string;
}

export const EMPTY = {
  optionKey: '',
  destination: '' as Destination | '',
  title: '',
  summary: '',
  description: '',
  coverImage: null as string | null,
  gallery: [] as string[],
  videoUrl: '',
  tags: [] as string[],
  details: {} as Record<string, unknown>,
  scheduleType: 'ONE_TIME' as 'ONE_TIME' | 'MULTI_DAY' | 'RECURRING' | 'ONGOING',
  startDate: '',
  startTime: '09:00',
  endDate: '',
  endTime: '11:00',
  durationMinutes: 120,
  repeatEvery: 'WEEKLY' as 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'CUSTOM',
  repeatDays: [6] as number[],
  repeatUntil: '',
  customDates: [] as string[],
  registrationDeadline: '',
  mode: 'IN_PERSON' as 'IN_PERSON' | 'ONLINE',
  countryId: '',
  region: '',
  cityId: '',
  cityName: '',
  venue: '',
  meetingPoint: '',
  directions: '',
  extraPoints: [] as string[],
  privateLocation: '',
  onlineDetails: '',
  paid: false,
  price: '',
  currency: 'TZS',
  paymentInstructions: '',
  capacity: '',
  minParticipants: '',
  joinMode: 'OPEN' as 'OPEN' | 'APPROVAL' | 'INVITE',
  waitlist: true,
  ageRestriction: '',
  eligibility: '',
  requirements: '',
  cancellationTerms: '',
  hostType: 'INDIVIDUAL' as 'INDIVIDUAL' | 'COMMUNITY' | 'CLUB' | 'ORGANISATION',
  communityId: '',
  displayName: '',
  organiserPhone: '',
  coHosts: [] as string[],
  chatEnabled: false,
  attendeesVisible: true,
  verification: 'NONE' as 'NONE' | 'QR' | 'MANUAL',
  tripDestinationId: '',
  durationDays: '3',
  durationNights: '2',
  tripStyle: 'COMFORT' as 'BUDGET' | 'COMFORT' | 'LUXURY',
  departures: [] as { startDate: string; endDate: string; capacity: string }[],
  added: [] as string[],
  acceptedRules: false,
};
export type Form = typeof EMPTY;

/** The six first choices, as on the website. Admin-added kinds fall in by destination. */
export const GROUPS: { key: string; icon: string; keys?: string[]; destination?: Destination }[] = [
  { key: 'sports', icon: '🏃', keys: ['sports', 'running', 'football', 'basketball', 'tennis', 'hiking', 'cycling'] },
  { key: 'activities', icon: '🎨', destination: 'ACTIVITY' },
  { key: 'meetups', icon: '🤝', keys: ['meetup'] },
  { key: 'nightlife', icon: '🌙', keys: ['nightlife'] },
  { key: 'events', icon: '🎤', destination: 'EVENT' },
  { key: 'travel', icon: '🧳', destination: 'TRAVEL' },
];

export function groupOf(o: Pick<HostOption, 'key' | 'destination'>): string {
  const explicit = GROUPS.find((g) => g.keys?.includes(o.key));
  if (explicit) return explicit.key;
  return o.destination === 'EVENT' ? 'events' : o.destination === 'TRAVEL' ? 'travel' : 'activities';
}

export function optionsIn(options: ConfigOption[], group: string): ConfigOption[] {
  return options.filter((o) => groupOf(o) === group);
}

/** A new form for the chosen kind, keeping what still applies from the old one. */
export function chooseKind(cur: Form, opt: ConfigOption, options: ConfigOption[]): Form {
  const before = options.find((o) => o.key === cur.optionKey);
  return {
    ...cur,
    optionKey: opt.key,
    destination: opt.destination,
    details: before && before.module === opt.module ? cur.details : {},
    scheduleType: opt.destination !== 'ACTIVITY' && (cur.scheduleType === 'RECURRING' || cur.scheduleType === 'ONGOING') ? 'ONE_TIME' : cur.scheduleType,
    // Repair 5 (J-7): events register instantly, so an event never keeps "You approve each person".
    joinMode: opt.destination === 'TRAVEL' ? cur.joinMode : opt.visibility === 'PRIVATE' ? 'INVITE' : opt.visibility === 'PUBLIC' && cur.joinMode === 'INVITE' ? 'OPEN' : opt.destination === 'EVENT' && cur.joinMode === 'APPROVAL' ? 'OPEN' : cur.joinMode,
  };
}

/** A draft from the account, as a form (the rules are always ticked again before publishing). */
export function formFromDraft(d: Draft): Form {
  return { ...EMPTY, ...(d.data as Partial<Form>), optionKey: d.optionKey, destination: d.destination, acceptedRules: false };
}

/** What is saved to the account: everything except the ticked rules. */
export function draftBody(f: Form, destination: Destination) {
  const { acceptedRules: _rules, ...data } = f;
  return { optionKey: f.optionKey, destination, title: f.title, data };
}

export function priceMinor(f: Pick<Form, 'paid' | 'price' | 'currency'>): number {
  const n = Number(f.price);
  return f.paid && n > 0 ? toMinor(n, f.currency) : 0;
}

/** Whether the member may publish this, and whether the team checks it first. */
export function decisionFor(option: ConfigOption | null, ctx: HostContext | undefined, f: Pick<Form, 'paid' | 'price' | 'currency' | 'capacity'>): HostDecision | null {
  if (!option || !ctx) return null;
  const d = hostDecision(option, ctx, { paid: priceMinor(f) > 0, capacity: f.capacity ? Number(f.capacity) : null });
  if (d.allowed && !d.review && option.alwaysReviewed) return { ...d, review: true, why: 'This kind of listing is checked by the team before it goes live.' };
  return d;
}

/** The reason a paid listing would be refused, while a free one is allowed. */
export function paidRefusal(option: ConfigOption | null, ctx: HostContext | undefined): string | null {
  if (!option || !ctx) return null;
  const free = hostDecision(option, ctx, { paid: false, capacity: null });
  if (!free.allowed) return null;
  const paid = hostDecision(option, ctx, { paid: true, capacity: null });
  return paid.allowed ? null : paid.reason;
}

export function utcIn(zone: string) {
  return (local: string) => localToUtc(local, zone)?.toISOString() ?? '';
}

export function startIso(f: Form, zone: string): string {
  return f.startDate ? utcIn(zone)(`${f.startDate}T${f.startTime || '09:00'}`) : '';
}

export function endIso(f: Form, zone: string): string {
  const utc = utcIn(zone);
  const start = startIso(f, zone);
  if (f.scheduleType === 'MULTI_DAY') return f.endDate ? utc(`${f.endDate}T${f.endTime || '18:00'}`) : '';
  if (f.scheduleType === 'ONE_TIME' && start) return new Date(new Date(start).getTime() + Math.max(10, f.durationMinutes) * 60_000).toISOString();
  return '';
}

export type Part = 'basics' | 'cover' | 'when' | 'where' | 'join' | 'details' | 'trip';

/** Which parts are complete (the progress ring and the Publish button use this). */
export function completion(f: Form, option: ConfigOption | null): Record<Part, boolean> {
  const isTrip = option?.destination === 'TRAVEL';
  const missing = option ? missingDetails(option.fields, f.details) : [];
  const minDescription = isTrip ? 80 : 20;
  return {
    basics: f.title.trim().length >= 4 && f.description.trim().length >= minDescription,
    cover: !isTrip || !!f.coverImage,
    when: isTrip
      ? f.departures.length > 0
      : !!f.startDate && (f.scheduleType !== 'MULTI_DAY' || (!!f.endDate && f.endDate >= f.startDate)) && (f.scheduleType !== 'RECURRING' || f.repeatEvery !== 'CUSTOM' || f.customDates.length > 0),
    where: !!f.countryId && (f.mode === 'ONLINE' ? !!f.onlineDetails.trim() : !!(f.venue.trim() || f.meetingPoint.trim() || f.privateLocation.trim() || f.cityId)),
    join: !f.paid || (Number(f.price) > 0 && (isTrip || !!f.paymentInstructions.trim())),
    details: missing.length === 0,
    trip: !isTrip || !!f.tripDestinationId,
  };
}

export type GapSheet = 'basics' | 'media' | 'when' | 'where' | 'join' | 'trip' | `field:${string}`;

/** The first thing still missing, and where to fix it. */
export function firstGap(f: Form, option: ConfigOption | null): { sheet: GapSheet; key: string; field?: string } | null {
  const p = completion(f, option);
  const isTrip = option?.destination === 'TRAVEL';
  if (!p.basics) return { sheet: 'basics', key: f.title.trim().length < 4 ? 'gapTitle' : isTrip ? 'gapDescriptionTrip' : 'gapDescription' };
  if (!p.cover) return { sheet: 'media', key: 'gapCover' };
  if (!p.when) return { sheet: isTrip ? 'trip' : 'when', key: isTrip ? 'gapDepartures' : 'gapWhen' };
  if (!p.where) return { sheet: 'where', key: f.mode === 'ONLINE' ? 'gapOnline' : 'gapWhere' };
  if (!p.join) return { sheet: 'join', key: 'gapPrice' };
  if (!p.trip) return { sheet: 'trip', key: 'gapTrip' };
  const missing = option ? missingDetails(option.fields, f.details) : [];
  if (missing[0]) return { sheet: `field:${missing[0].key}`, key: 'gapField', field: missing[0].label };
  return null;
}

/** Dates a repeating schedule will create (the same rules as the server, at most 60). */
export function sessionPreview(f: Pick<Form, 'scheduleType' | 'repeatEvery' | 'repeatDays' | 'startDate' | 'repeatUntil' | 'customDates'>): string[] {
  if (f.scheduleType !== 'RECURRING' || !f.startDate) return [];
  if (f.repeatEvery === 'CUSTOM') return [...f.customDates].sort();
  const out: string[] = [];
  const first = new Date(`${f.startDate}T12:00:00Z`);
  if (Number.isNaN(first.getTime())) return [];
  const until = f.repeatUntil ? new Date(`${f.repeatUntil}T23:59:59Z`) : new Date(first.getTime() + 183 * 86_400_000);
  const weekStart = first.getTime() - first.getUTCDay() * 86_400_000;
  for (let t = first.getTime(); t <= until.getTime() && out.length < 60; t += 86_400_000) {
    const d = new Date(t);
    if (f.repeatEvery === 'MONTHLY') {
      if (d.getUTCDate() === first.getUTCDate()) out.push(d.toISOString().slice(0, 10));
      continue;
    }
    const week = Math.floor((t - weekStart) / (7 * 86_400_000));
    if (f.repeatDays.includes(d.getUTCDay()) && week % (f.repeatEvery === 'FORTNIGHTLY' ? 2 : 1) === 0) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** The body for POST /host/builder/publish, exactly as the website sends it. */
export function publishBody(f: Form, option: ConfigOption, zone: string, draftId: string | null) {
  const utc = utcIn(zone);
  const isTrip = option.destination === 'TRAVEL';
  const firstDeparture = f.departures[0];
  const extra = f.extraPoints.filter(Boolean);
  return {
    draftId: draftId ?? undefined,
    optionKey: f.optionKey,
    title: f.title.trim(),
    summary: f.summary,
    description: f.description.trim(),
    coverImage: f.coverImage ?? '',
    gallery: f.gallery,
    videoUrl: f.videoUrl,
    tags: f.tags,
    details: f.details,
    schedule: {
      type: isTrip ? 'MULTI_DAY' : f.scheduleType,
      startsAt: isTrip && firstDeparture ? utc(`${firstDeparture.startDate}T09:00`) : startIso(f, zone),
      endsAt: isTrip && firstDeparture ? utc(`${firstDeparture.endDate}T18:00`) : f.scheduleType === 'ONGOING' && f.endDate ? utc(`${f.endDate}T23:59`) : endIso(f, zone),
      timezone: zone,
      repeatEvery: f.scheduleType === 'RECURRING' ? f.repeatEvery : undefined,
      repeatDays: f.scheduleType === 'RECURRING' ? f.repeatDays : undefined,
      repeatUntil: f.scheduleType === 'RECURRING' && f.repeatUntil ? utc(`${f.repeatUntil}T23:59`) : '',
      customDates: f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM' ? f.customDates.map((d) => utc(`${d}T${f.startTime}`)) : undefined,
      durationMinutes: Math.max(10, Math.min(1440, Number(f.durationMinutes) || 120)),
      registrationDeadline: f.registrationDeadline ? utc(f.registrationDeadline) : '',
    },
    location: {
      mode: f.mode,
      countryId: f.countryId,
      region: f.region,
      cityId: f.cityId.startsWith('geo:') ? '' : f.cityId,
      venue: f.venue,
      meetingPoint: f.meetingPoint,
      directions: [f.directions.trim(), extra.length ? `Also meeting at: ${extra.join('; ')}` : ''].filter(Boolean).join('\n').slice(0, 1000),
      privateLocation: f.privateLocation,
      onlineDetails: f.onlineDetails,
    },
    participation: {
      price: priceMinor(f),
      currency: f.currency,
      paymentInstructions: f.paymentInstructions,
      capacity: f.capacity ? Number(f.capacity) : null,
      minParticipants: f.minParticipants ? Number(f.minParticipants) : null,
      joinMode: f.joinMode,
      waitlist: f.waitlist,
      ageRestriction: option.adultsOnly ? '18+' : f.ageRestriction,
      eligibility: f.eligibility,
      requirements: f.requirements,
      cancellationTerms: f.cancellationTerms,
    },
    host: { hostType: f.hostType, communityId: f.communityId, displayName: f.displayName, organiserPhone: f.organiserPhone.trim(), coHostUsernames: f.coHosts },
    settings: { chatEnabled: f.chatEnabled, attendeesVisible: f.attendeesVisible, verification: f.verification },
    trip: isTrip
      ? {
          destinationId: f.tripDestinationId,
          durationDays: Number(f.durationDays) || 1,
          durationNights: Number(f.durationNights) || 0,
          style: f.tripStyle,
          departures: f.departures.map((d) => ({ startDate: utc(`${d.startDate}T09:00`), endDate: utc(`${d.endDate}T18:00`), capacity: Number(d.capacity) || 12 })),
        }
      : undefined,
    acceptedRules: true as const,
  };
}

/** Which sheet a server error about a field belongs to. */
export function sheetForError(key: string, isTrip: boolean): GapSheet | 'host' | null {
  if (key.startsWith('schedule') || key.startsWith('trip.departures')) return isTrip ? 'trip' : 'when';
  if (key.startsWith('location')) return 'where';
  if (key.startsWith('participation')) return 'join';
  if (key.startsWith('host')) return 'host';
  if (key.startsWith('trip')) return 'trip';
  if (key === 'coverImage' || key === 'gallery') return 'media';
  if (key === 'title' || key === 'description') return 'basics';
  return null;
}

/** One line summarising an extra answer, for its row. */
export function fieldSummary(fd: HostField, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (fd.type === 'toggle') return value ? fd.label : '';
  if (Array.isArray(value)) {
    if (!value.length) return '';
    return fd.type === 'chips' ? value.join(' · ') : value.length === 1 ? String(value[0]) : `${value[0]} +${value.length - 1}`;
  }
  if (fd.type === 'number') return `${value}${fd.unit ? ` ${fd.unit}` : ''}`;
  return String(value);
}

/** "2026-12-18" for a day n days from today in the phone's own calendar. */
export function ymd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function nextDays(count: number, from = new Date()): string[] {
  return Array.from({ length: count }, (_, i) => ymd(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i)));
}

/** "HH:MM" plus minutes, wrapping at midnight. */
export function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = (((h || 0) * 60 + (m || 0) + minutes) % 1440 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export const validTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
