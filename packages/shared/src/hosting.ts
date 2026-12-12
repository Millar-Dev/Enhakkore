/**
 * The Universal Hosting Builder: one way to create activities, events and
 * trips. What the member chooses here only configures the builder (which
 * extra fields appear and where the listing is published); every listing is
 * still one record in the table that already feeds its page:
 *
 *   ACTIVITY → Activity → Explore › Activities
 *   EVENT    → Event    → Explore › Events › All Events
 *   TRAVEL   → Trip     → Travel
 *
 * Voting campaigns are not created here; only authorised staff create them.
 * The same rules run in the browser (to explain choices) and on the server
 * (where they are enforced).
 */

export const HOST_DESTINATIONS = ['ACTIVITY', 'EVENT', 'TRAVEL'] as const;
export type HostDestination = (typeof HOST_DESTINATIONS)[number];

export type HostFieldType = 'text' | 'textarea' | 'number' | 'select' | 'chips' | 'list' | 'toggle';

/** One extra question shown for a kind of listing (distance for a jog, speakers for a conference). */
export interface HostField {
  key: string;
  label: string;
  type: HostFieldType;
  /** Choices for select / chips. */
  options?: string[];
  unit?: string;
  placeholder?: string;
  help?: string;
  required?: boolean;
  min?: number;
  max?: number;
}

export interface HostOption {
  key: string;
  label: string;
  icon: string;
  blurb: string;
  destination: HostDestination;
  /** Category slugs to file it under, first match wins (kind ACTIVITY or EVENT). */
  categorySlugs?: string[];
  /** Trips: the trip type. */
  tripType?: 'GROUP' | 'PRIVATE' | 'SAFARI' | 'BEACH' | 'ADVENTURE' | 'CULTURAL' | 'INTERNATIONAL';
  /** Extra fields module. */
  module?: keyof typeof HOST_MODULES;
  /** Adults only (nightlife): the host must be 18+ and the listing is marked 18+. */
  adultsOnly?: boolean;
  /** Official/government: verified institutions and authorised staff only. */
  official?: boolean;
  /** Business or commercial: always checked by the team unless staff publish it. */
  commercial?: boolean;
  /** Admin setting: who may host it (default: the built-in rules). */
  hosts?: HostAudience;
  /** Admin setting: the host must be at least this old. */
  minAge?: number | null;
  /** Admin setting: the team checks every listing of this kind first. */
  alwaysReview?: boolean;
  /** Admin setting: public and private, public only, or private (link) only. */
  visibility?: HostVisibility;
  /** Added by an administrator (not part of the built-in list). */
  custom?: boolean;
}

/* ------------------------- Admin builder settings ------------------------- */

export const HOST_AUDIENCES = ['ANYONE', 'ORGANISERS', 'STAFF'] as const;
export type HostAudience = (typeof HOST_AUDIENCES)[number];
export const HOST_VISIBILITIES = ['ANY', 'PUBLIC', 'PRIVATE'] as const;
export type HostVisibility = (typeof HOST_VISIBILITIES)[number];
export const HOST_FIELD_TYPES: HostFieldType[] = ['text', 'textarea', 'number', 'select', 'chips', 'list', 'toggle'];

/** What an administrator changes for one kind of listing. Unset keeps the built-in value. */
export interface HostOptionSettings {
  enabled?: boolean;
  label?: string;
  icon?: string;
  blurb?: string;
  hosts?: HostAudience;
  minAge?: number | null;
  alwaysReview?: boolean;
  visibility?: HostVisibility;
  /** Replaces the extra fields (empty or unset: the category's or the built-in ones). */
  fields?: HostField[] | null;
  sortOrder?: number;
}

/** A kind of listing an administrator added, filed under an existing category. */
export interface CustomHostOption {
  key: string;
  label: string;
  icon: string;
  blurb: string;
  destination: HostDestination;
  /** Activities and events: the category slug it files under. */
  categorySlug?: string;
  tripType?: HostOption['tripType'];
  module?: HostModule;
}

export interface BuilderSettings {
  options: Record<string, HostOptionSettings>;
  custom: CustomHostOption[];
}

export const EMPTY_BUILDER_SETTINGS: BuilderSettings = { options: {}, custom: [] };

/** The built-in kinds plus the admin's own, with the admin's settings applied. Disabled ones are kept (enabled: false) so admins can see them. */
export function builderOptions(settings: BuilderSettings | null | undefined): (HostOption & { enabled: boolean; sortOrder: number; fieldsOverride: HostField[] | null })[] {
  const s = settings ?? EMPTY_BUILDER_SETTINGS;
  const custom: HostOption[] = (s.custom ?? []).map((c) => ({
    key: c.key, label: c.label, icon: c.icon, blurb: c.blurb, destination: c.destination,
    categorySlugs: c.categorySlug ? [c.categorySlug] : undefined,
    tripType: c.destination === 'TRAVEL' ? c.tripType ?? 'GROUP' : undefined,
    module: c.module ?? (c.destination === 'TRAVEL' ? 'trip' : undefined),
    custom: true,
  }));
  return [...HOST_OPTIONS, ...custom].map((option, index) => {
    const o = s.options?.[option.key] ?? {};
    return {
      ...option,
      label: o.label?.trim() || option.label,
      icon: o.icon?.trim() || option.icon,
      blurb: o.blurb?.trim() ?? option.blurb,
      hosts: o.hosts ?? option.hosts,
      minAge: o.minAge ?? option.minAge ?? null,
      alwaysReview: o.alwaysReview ?? option.alwaysReview ?? false,
      visibility: o.visibility ?? option.visibility ?? 'ANY',
      enabled: o.enabled !== false,
      sortOrder: o.sortOrder ?? index,
      fieldsOverride: o.fields && o.fields.length ? o.fields : null,
    };
  }).sort((a, b) => a.sortOrder - b.sortOrder);
}

const LEVELS = ['All levels', 'Beginner', 'Intermediate', 'Advanced'];
const DIFFICULTY = ['Easy', 'Moderate', 'Hard'];

/** Extra-field modules. Only the fields of the chosen kind are shown. */
export const HOST_MODULES = {
  running: [
    { key: 'distanceKm', label: 'Distance', type: 'number', unit: 'km', min: 0, max: 200 },
    { key: 'pace', label: 'Expected pace', type: 'select', options: ['Easy / conversational', 'Steady', 'Tempo', 'Mixed groups'] },
    { key: 'difficulty', label: 'Difficulty', type: 'chips', options: DIFFICULTY },
    { key: 'equipment', label: 'Bring along', type: 'list', placeholder: 'e.g. Water bottle' },
  ],
  football: [
    { key: 'format', label: 'Match format', type: 'chips', options: ['5-a-side', '7-a-side', '11-a-side', 'Training session'] },
    { key: 'players', label: 'Players needed', type: 'number', min: 2, max: 60 },
    { key: 'skill', label: 'Skill level', type: 'chips', options: LEVELS },
    { key: 'teams', label: 'Team requirements', type: 'text', placeholder: 'e.g. Come as a full team, or join as a player' },
  ],
  basketball: [
    { key: 'format', label: 'Match format', type: 'chips', options: ['3x3', '5x5', 'Pick-up games', 'Training session'] },
    { key: 'teamSize', label: 'Team size', type: 'number', min: 1, max: 15 },
    { key: 'skill', label: 'Skill level', type: 'chips', options: LEVELS },
    { key: 'equipment', label: 'Equipment', type: 'list', placeholder: 'e.g. Bring your own ball' },
  ],
  racket: [
    { key: 'format', label: 'Format', type: 'chips', options: ['Singles', 'Doubles', 'Social rally', 'Coaching'] },
    { key: 'skill', label: 'Skill level', type: 'chips', options: LEVELS },
    { key: 'equipment', label: 'Equipment', type: 'list', placeholder: 'e.g. Rackets available to borrow' },
  ],
  hiking: [
    { key: 'distanceKm', label: 'Distance', type: 'number', unit: 'km', min: 0, max: 200 },
    { key: 'difficulty', label: 'Difficulty', type: 'chips', options: DIFFICULTY },
    { key: 'durationHours', label: 'Expected duration', type: 'number', unit: 'hours', min: 0, max: 72 },
    { key: 'equipment', label: 'Equipment', type: 'list', placeholder: 'e.g. Hiking boots, rain jacket' },
  ],
  cycling: [
    { key: 'distanceKm', label: 'Distance', type: 'number', unit: 'km', min: 0, max: 400 },
    { key: 'pace', label: 'Pace', type: 'select', options: ['Leisure', 'Steady', 'Fast', 'Mixed groups'] },
    { key: 'difficulty', label: 'Difficulty', type: 'chips', options: DIFFICULTY },
    { key: 'equipment', label: 'Bring along', type: 'list', placeholder: 'e.g. Helmet (required)' },
  ],
  sports: [
    { key: 'skill', label: 'Skill level', type: 'chips', options: LEVELS },
    { key: 'equipment', label: 'Equipment', type: 'list', placeholder: 'e.g. Comfortable shoes' },
  ],
  creative: [
    { key: 'materials', label: 'Materials', type: 'list', placeholder: 'e.g. Paints provided' },
    { key: 'skill', label: 'Experience needed', type: 'chips', options: ['None', 'Some', 'Experienced'] },
  ],
  meetup: [
    { key: 'meetupType', label: 'Meetup type', type: 'chips', options: ['Casual hangout', 'Networking', 'Interest group', 'Language exchange', 'Book club', 'Other'] },
    { key: 'purpose', label: 'What it is for', type: 'text', placeholder: 'e.g. Meet new people who love board games' },
    { key: 'requirements', label: 'To join', type: 'text', placeholder: 'e.g. Open to everyone' },
  ],
  nightlife: [
    { key: 'venue', label: 'Venue', type: 'text', required: true, placeholder: 'Club, lounge or bar name' },
    { key: 'entry', label: 'Entry requirements', type: 'text', placeholder: 'e.g. ID required at the door' },
    { key: 'dressCode', label: 'Dress code', type: 'text', placeholder: 'e.g. All white' },
  ],
  conference: [
    { key: 'agenda', label: 'Agenda', type: 'list', placeholder: 'e.g. 09:00 Opening keynote' },
    { key: 'speakers', label: 'Speakers', type: 'list', placeholder: 'Name, role' },
    { key: 'registration', label: 'Registration requirements', type: 'text', placeholder: 'e.g. Bring your ticket and ID' },
  ],
  concert: [
    { key: 'performers', label: 'Performers', type: 'list', placeholder: 'Artist or band' },
    { key: 'programme', label: 'Programme', type: 'list', placeholder: 'e.g. 20:00 Gates open' },
    { key: 'ticketTypes', label: 'Ticket categories', type: 'list', placeholder: 'e.g. Regular, VIP — with prices', help: 'Shown on the listing. Payment still follows the price and payment steps you set.' },
    { key: 'entry', label: 'Entry requirements', type: 'text', placeholder: 'e.g. 18+ with ID' },
  ],
  ceremony: [
    { key: 'programme', label: 'Programme', type: 'list', placeholder: 'e.g. 19:00 Red carpet' },
    { key: 'guests', label: 'Guests of honour', type: 'list', placeholder: 'Name, role' },
    { key: 'dressCode', label: 'Dress code', type: 'text', placeholder: 'e.g. Black tie' },
  ],
  exhibition: [
    { key: 'exhibitors', label: 'Exhibitors', type: 'list', placeholder: 'Artist, company or stand' },
    { key: 'openingHours', label: 'Opening hours', type: 'text', placeholder: 'e.g. 10:00–18:00 daily' },
  ],
  learning: [
    { key: 'topics', label: 'Topics', type: 'list', placeholder: 'e.g. Intro to photography' },
    { key: 'facilitators', label: 'Facilitators', type: 'list', placeholder: 'Name, role' },
    { key: 'certificate', label: 'Certificate of attendance', type: 'toggle' },
  ],
  official: [
    { key: 'institution', label: 'Organising institution', type: 'text', required: true },
    { key: 'agenda', label: 'Agenda', type: 'list', placeholder: 'e.g. 10:00 Official opening' },
    { key: 'access', label: 'Who may attend', type: 'text', placeholder: 'e.g. Open to the public' },
  ],
  trip: [
    { key: 'itinerary', label: 'Itinerary', type: 'list', placeholder: 'e.g. Day 1 — Arrive, sunset game drive' },
    { key: 'transport', label: 'Transport', type: 'text', placeholder: 'e.g. 4x4 safari vehicle from Arusha' },
    { key: 'accommodation', label: 'Accommodation', type: 'text', placeholder: 'e.g. Tented camp, shared rooms' },
    { key: 'includes', label: 'Included', type: 'list', placeholder: 'e.g. Transport, park fees, lunch' },
    { key: 'excludes', label: 'Not included', type: 'list', placeholder: 'e.g. Tips, drinks' },
    { key: 'difficulty', label: 'Difficulty', type: 'chips', options: DIFFICULTY },
  ],
} satisfies Record<string, HostField[]>;

export type HostModule = keyof typeof HOST_MODULES;

export const HOST_GROUPS: { destination: HostDestination | 'OTHER'; label: string; blurb: string; icon: string }[] = [
  { destination: 'ACTIVITY', label: 'Activities', blurb: 'Sports, meetups, outdoors and nights out. Shown in Explore › Activities.', icon: '⚡' },
  { destination: 'EVENT', label: 'Events', blurb: 'Conferences, concerts, ceremonies and official events. Shown in Explore › Events.', icon: '🎟️' },
  { destination: 'TRAVEL', label: 'Travel', blurb: 'Organised trips and travel packages. Shown in Travel.', icon: '✈️' },
  { destination: 'OTHER', label: 'Something else', blurb: 'It does not fit the lists? Describe it and choose where it belongs.', icon: '✨' },
];

export const HOST_OPTIONS: HostOption[] = [
  // Activities
  { key: 'sports', label: 'Sports & fitness', icon: '🏋️', blurb: 'Workouts, training and any sport.', destination: 'ACTIVITY', categorySlugs: ['outdoor-workouts', 'other-sports'], module: 'sports' },
  { key: 'running', label: 'Running & jogging', icon: '🏃', blurb: 'Group runs and jogging clubs.', destination: 'ACTIVITY', categorySlugs: ['jogging', 'running'], module: 'running' },
  { key: 'football', label: 'Football', icon: '⚽', blurb: 'Matches, kickabouts and training.', destination: 'ACTIVITY', categorySlugs: ['football'], module: 'football' },
  { key: 'basketball', label: 'Basketball', icon: '🏀', blurb: 'Pick-up games and leagues.', destination: 'ACTIVITY', categorySlugs: ['basketball'], module: 'basketball' },
  { key: 'tennis', label: 'Tennis', icon: '🎾', blurb: 'Singles, doubles and coaching.', destination: 'ACTIVITY', categorySlugs: ['tennis'], module: 'racket' },
  { key: 'hiking', label: 'Hiking & outdoors', icon: '🥾', blurb: 'Trails, walks and nature days.', destination: 'ACTIVITY', categorySlugs: ['hiking', 'walking'], module: 'hiking' },
  { key: 'cycling', label: 'Cycling', icon: '🚴', blurb: 'Rides for every pace.', destination: 'ACTIVITY', categorySlugs: ['cycling'], module: 'cycling' },
  { key: 'creative', label: 'Creative', icon: '🎨', blurb: 'Art, music, crafts and making.', destination: 'ACTIVITY', categorySlugs: ['creative', 'arts'], module: 'creative' },
  { key: 'meetup', label: 'Social meetup', icon: '🤝', blurb: 'Hangouts, networking and interest groups.', destination: 'ACTIVITY', categorySlugs: ['social-gatherings', 'meetups'], module: 'meetup' },
  { key: 'nightlife', label: 'Nightlife & parties', icon: '🌙', blurb: 'Nights out and parties (18+).', destination: 'ACTIVITY', categorySlugs: ['parties', 'nightlife'], module: 'nightlife', adultsOnly: true },
  { key: 'other-activity', label: 'Other activity', icon: '✨', blurb: 'Anything else people can do together.', destination: 'ACTIVITY' },
  // Events
  { key: 'conference', label: 'Conference', icon: '🎤', blurb: 'Talks, panels and sessions.', destination: 'EVENT', categorySlugs: ['business-and-networking--conferences', 'business-and-networking'], module: 'conference', commercial: true },
  { key: 'concert', label: 'Concert or festival', icon: '🎶', blurb: 'Live music and festivals.', destination: 'EVENT', categorySlugs: ['music-and-festivals--concerts', 'music-and-festivals'], module: 'concert', commercial: true },
  { key: 'official', label: 'Government & official', icon: '🏛️', blurb: 'Public forums, launches and civic events.', destination: 'EVENT', categorySlugs: ['government-and-official'], module: 'official', official: true },
  { key: 'business', label: 'Business event', icon: '💼', blurb: 'Launches, networking and forums.', destination: 'EVENT', categorySlugs: ['business-and-networking--networking', 'business-and-networking'], module: 'conference', commercial: true },
  { key: 'awards', label: 'Award ceremony', icon: '🏅', blurb: 'Award nights and celebrations.', destination: 'EVENT', categorySlugs: ['awards-and-ceremonies--award-nights', 'awards-and-ceremonies'], module: 'ceremony', commercial: true },
  { key: 'exhibition', label: 'Exhibition', icon: '🖼️', blurb: 'Art, trade and tech exhibitions.', destination: 'EVENT', categorySlugs: ['arts-and-culture--art-exhibitions', 'arts-and-culture'], module: 'exhibition', commercial: true },
  { key: 'community-event', label: 'Community event', icon: '🫶', blurb: 'Causes, fundraisers and gatherings.', destination: 'EVENT', categorySlugs: ['charity-and-fundraising--community-causes', 'charity-and-fundraising'], module: 'meetup' },
  { key: 'education', label: 'Educational event', icon: '🎓', blurb: 'Workshops, seminars and campus events.', destination: 'EVENT', categorySlugs: ['education-and-campus--workshops', 'education-and-campus'], module: 'learning' },
  { key: 'other-event', label: 'Other event', icon: '📅', blurb: 'Any other public event.', destination: 'EVENT', categorySlugs: ['other-events'] },
  // Travel
  { key: 'group-trip', label: 'Group trip', icon: '🚐', blurb: 'Travel together as a group.', destination: 'TRAVEL', tripType: 'GROUP', module: 'trip' },
  { key: 'safari', label: 'Safari', icon: '🦒', blurb: 'Game drives and parks.', destination: 'TRAVEL', tripType: 'SAFARI', module: 'trip' },
  { key: 'hiking-trip', label: 'Hiking trip', icon: '⛰️', blurb: 'Multi-day treks and climbs.', destination: 'TRAVEL', tripType: 'ADVENTURE', module: 'hiking' },
  { key: 'beach', label: 'Beach trip', icon: '🏖️', blurb: 'Coast, islands and sun.', destination: 'TRAVEL', tripType: 'BEACH', module: 'trip' },
  { key: 'cultural', label: 'Cultural experience', icon: '🪘', blurb: 'Heritage, food and people.', destination: 'TRAVEL', tripType: 'CULTURAL', module: 'trip' },
  { key: 'adventure', label: 'Adventure trip', icon: '🧗', blurb: 'Thrills and the outdoors.', destination: 'TRAVEL', tripType: 'ADVENTURE', module: 'trip' },
  { key: 'other-trip', label: 'Other travel package', icon: '🧳', blurb: 'Any other organised trip.', destination: 'TRAVEL', tripType: 'GROUP', module: 'trip' },
];

export function hostOption(key: string): HostOption | undefined {
  return HOST_OPTIONS.find((option) => option.key === key);
}

/** "Something else": the member describes it and picks a destination. */
export function otherOption(destination: HostDestination): HostOption {
  return destination === 'EVENT'
    ? { key: 'other', label: 'Something else', icon: '✨', blurb: '', destination, categorySlugs: ['other-events'] }
    : destination === 'TRAVEL'
      ? { key: 'other', label: 'Something else', icon: '✨', blurb: '', destination, tripType: 'GROUP', module: 'trip' }
      : { key: 'other', label: 'Something else', icon: '✨', blurb: '', destination };
}

/** The extra fields for an option: the admin's configuration for its category, else the built-in module. */
export const CUSTOM_INFO_FIELD: HostField = { key: 'goodToKnow', label: 'Good to know', type: 'textarea', placeholder: 'Anything else people should know', help: 'Free text, shown on the listing.' };

export function fieldsFor(option: HostOption, configured?: HostField[] | null): HostField[] {
  const base = configured && configured.length ? configured : option.module ? [...HOST_MODULES[option.module]] : [];
  return base.some((f) => f.key === CUSTOM_INFO_FIELD.key) ? base : [...base, CUSTOM_INFO_FIELD];
}

/* --------------------------------- Rules ---------------------------------- */

export interface HostContext {
  /** Staff who may publish events directly (events.publish). */
  canPublishEvents: boolean;
  /** Staff who may publish activities directly (activities.publish). */
  canPublishActivities: boolean;
  /** A tour operator whose organiser account is verified. */
  verifiedOrganizer: boolean;
  /** Approved to organise in at least one section (organiser application). */
  approvedOrganiser: boolean;
  /** Age from the date of birth, when known. */
  age: number | null;
}

export interface HostRequest {
  paid: boolean;
  capacity: number | null;
}

export type HostDecision =
  | { allowed: false; reason: string; apply?: 'ORGANISER' | 'TRAVEL' }
  | { allowed: true; review: boolean; why?: string };

/** Above this many places a member's listing is checked by the team first. */
export const LARGE_ACTIVITY = 50;
export const LARGE_EVENT = 100;

/**
 * Who may publish what, and whether the team checks it first. The server runs
 * this for every publish; the builder runs it to explain the outcome early.
 */
export function hostDecision(option: HostOption, ctx: HostContext, req: HostRequest): HostDecision {
  const staff = option.destination === 'EVENT' ? ctx.canPublishEvents : option.destination === 'ACTIVITY' ? ctx.canPublishActivities : false;
  if (option.hosts === 'STAFF' && !staff) return { allowed: false, reason: `${option.label} listings are published by the Enhakkore team only.` };
  if (option.hosts === 'ORGANISERS' && !staff && !ctx.verifiedOrganizer && !ctx.approvedOrganiser) {
    return { allowed: false, reason: `${option.label} listings are published by approved organisers. Apply as an organiser to host them.`, apply: 'ORGANISER' };
  }
  if (option.minAge && ctx.age !== null && ctx.age < option.minAge) return { allowed: false, reason: `${option.label} can only be hosted by members aged ${option.minAge} or over.` };
  const decision = baseDecision(option, ctx, req);
  if (!decision.allowed || decision.review) return decision;
  if (option.alwaysReview) return { allowed: true, review: true, why: `Every ${option.label.toLowerCase()} listing is checked by the team before it goes live.` };
  if (option.minAge && ctx.age === null && !staff) return { allowed: true, review: true, why: `Add your date of birth to your profile to publish this straight away (hosts must be ${option.minAge}+). Until then the team checks it first.` };
  return decision;
}

function baseDecision(option: HostOption, ctx: HostContext, req: HostRequest): HostDecision {
  const large = (limit: number) => (req.capacity ?? 0) > limit;
  if (option.destination === 'TRAVEL') {
    if (!ctx.verifiedOrganizer) return { allowed: false, reason: 'Trips are published by verified travel organisers. Apply as a travel organiser to host trips.', apply: 'TRAVEL' };
    return { allowed: true, review: true, why: 'Every trip is checked by the Enhakkore team before it is listed in Travel.' };
  }
  if (option.adultsOnly && ctx.age !== null && ctx.age < 18) return { allowed: false, reason: 'Nightlife and parties can only be hosted by members aged 18 or over.' };
  if (option.destination === 'ACTIVITY') {
    if (ctx.canPublishActivities) return { allowed: true, review: false };
    if (req.paid) return { allowed: true, review: true, why: 'Paid activities are checked by the team before they go live.' };
    if (large(LARGE_ACTIVITY)) return { allowed: true, review: true, why: `Activities for more than ${LARGE_ACTIVITY} people are checked by the team before they go live.` };
    if (option.adultsOnly && ctx.age === null) return { allowed: true, review: true, why: 'Add your date of birth to your profile to publish nightlife straight away. Until then the team checks it first.' };
    return { allowed: true, review: false };
  }
  // Events
  if (ctx.canPublishEvents) return { allowed: true, review: false };
  if (option.official && !ctx.verifiedOrganizer && !ctx.approvedOrganiser) {
    return { allowed: false, reason: 'Government and official events are published by verified institutions and authorised publishers. Apply as an organiser to publish them.', apply: 'ORGANISER' };
  }
  if (req.paid && !ctx.verifiedOrganizer && !ctx.approvedOrganiser) {
    return { allowed: false, reason: 'Paid events are published by approved organisers. Make it free, or apply as an organiser.', apply: 'ORGANISER' };
  }
  if (option.official) return { allowed: true, review: true, why: 'Official events are checked by the team before they are listed.' };
  if (req.paid) return { allowed: true, review: true, why: 'Paid events are checked by the team before they go live.' };
  if (option.commercial) return { allowed: true, review: true, why: 'Business events, concerts, conferences and ceremonies are checked by the team before they are listed.' };
  if (large(LARGE_EVENT)) return { allowed: true, review: true, why: `Events for more than ${LARGE_EVENT} people are checked by the team before they go live.` };
  return { allowed: true, review: false };
}

/** Clean an answer to an extra field; unknown keys and wrong types are dropped. */
export function cleanDetails(fields: HostField[], raw: Record<string, unknown> | null | undefined): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  if (!raw) return out;
  for (const field of fields) {
    const value = raw[field.key];
    if (value === undefined || value === null || value === '') continue;
    if (field.type === 'number') {
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n)) continue;
      out[field.key] = Math.min(field.max ?? 1e9, Math.max(field.min ?? -1e9, n));
    } else if (field.type === 'toggle') {
      out[field.key] = value === true || value === 'true';
    } else if (field.type === 'list') {
      const list = (Array.isArray(value) ? value : [value]).map((item) => String(item).trim().slice(0, 200)).filter(Boolean).slice(0, 30);
      if (list.length) out[field.key] = list;
    } else if (field.type === 'select' || field.type === 'chips') {
      const text = String(value);
      if (!field.options || field.options.includes(text)) out[field.key] = text;
    } else {
      const text = String(value).trim().slice(0, field.type === 'textarea' ? 4000 : 300);
      if (text) out[field.key] = text;
    }
  }
  return out;
}

/** Fields a member must fill before publishing (configured or built-in). */
export function missingDetails(fields: HostField[], details: Record<string, unknown>): HostField[] {
  return fields.filter((field) => field.required && (details[field.key] === undefined || details[field.key] === '' || (Array.isArray(details[field.key]) && !(details[field.key] as unknown[]).length)));
}
