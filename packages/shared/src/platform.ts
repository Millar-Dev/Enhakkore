/**
 * Platform vocabulary for the Enhakkore divisions, the admin control centre
 * and the finance ledger.
 *
 * Like `domain.ts`, these are string unions rather than database enums: the
 * development database is SQLite, and every value below is stored as text.
 */

/* ------------------------------------------------------------------------- */
/* Content lifecycle                                                          */
/* ------------------------------------------------------------------------- */

/** The lifecycle every editable listing shares. */
export const CONTENT_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

/**
 * Activities have a longer life, because the public can submit them.
 * PUBLISHED, FULL, COMPLETED and CANCELLED are visible on the site — the last
 * two clearly marked — everything else is not.
 */
export const ACTIVITY_STATUSES = [
  'PENDING_REVIEW',
  'APPROVED',
  'PUBLISHED',
  'FULL',
  'COMPLETED',
  'CANCELLED',
  'REJECTED',
  'DRAFT',
  'ARCHIVED',
  'PAUSED',
] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export const ACTIVITY_PUBLIC_STATUSES: ActivityStatus[] = ['PUBLISHED', 'FULL', 'PAUSED', 'COMPLETED', 'CANCELLED'];

export const EVENT_STATUSES = ['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'SOLD_OUT', 'COMPLETED', 'CANCELLED', 'REJECTED', 'ARCHIVED'] as const;
export const EVENT_PUBLIC_STATUSES = ['PUBLISHED', 'SOLD_OUT', 'COMPLETED', 'CANCELLED'];

export const STORY_STATUSES = ['PENDING_REVIEW', 'DRAFT', 'PUBLISHED', 'REJECTED', 'ARCHIVED'] as const;
export const POLL_STATUSES = ['DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED'] as const;

export const STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
  PENDING_REVIEW: 'Pending review',
  APPROVED: 'Approved',
  FULL: 'Full',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
  SOLD_OUT: 'Sold out',
  OPEN: 'Open',
  CLOSED: 'Closed',
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  FUNDED: 'Funded',
};

/* ------------------------------------------------------------------------- */
/* Categories                                                                 */
/* ------------------------------------------------------------------------- */

/** Which part of the site a category belongs to. */
export const CATEGORY_KINDS = ['ACTIVITY', 'PLACE', 'EXPERIENCE', 'EVENT', 'EVENT_TAG', 'INTEREST', 'GAME'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];

export const CATEGORY_KIND_LABELS: Record<CategoryKind, string> = {
  ACTIVITY: 'Community activities',
  PLACE: 'Discover — places & businesses',
  EXPERIENCE: 'Experiences',
  EVENT: 'Events',
  EVENT_TAG: 'Event tags',
  INTEREST: 'Member interests',
  GAME: 'Games (gaming hub)',
};

/* ------------------------------------------------------------------------- */
/* The four main parts of the website                                         */
/* ------------------------------------------------------------------------- */

/** The eight sections of Experiences. A category's `section` places it in one. */
export const EXPERIENCE_SECTIONS = [
  { key: 'PARTIES', label: 'Parties & social events', icon: '🎉', blurb: 'Nights out, parties and social gatherings.' },
  { key: 'COMMUNITIES', label: 'Communities & meetups', icon: '🤝', blurb: 'Regular meetups and interest groups.' },
  { key: 'SPORTS', label: 'Sports & fitness', icon: '🏀', blurb: 'Basketball, jogging, football, fitness.' },
  { key: 'GAMING', label: 'Gaming & esports', icon: '🎮', blurb: 'Online tournaments and console sessions.' },
  { key: 'ARTS', label: 'Arts & culture', icon: '🎨', blurb: 'Art, music, culture and creativity.' },
  { key: 'OUTDOOR', label: 'Outdoor & adventure', icon: '🏞️', blurb: 'Hikes, beaches, nature and adventure.' },
  { key: 'LEARNING', label: 'Workshops & learning', icon: '📚', blurb: 'Workshops, classes and talks.' },
  { key: 'OTHER', label: 'Other experiences', icon: '✨', blurb: 'Everything else worth doing.' },
] as const;
export type ExperienceSection = (typeof EXPERIENCE_SECTIONS)[number]['key'];

/** The four sections of Explore, with the kinds of place each holds. */
export const EXPLORE_SECTIONS = [
  { key: 'STAYS', label: 'Stays & accommodation', icon: '🛏️', kinds: ['Hotels', 'Airbnb stays', 'Apartments', 'Lodges', 'Resorts', 'Villas', 'Holiday homes', 'Guesthouses', 'Hostels', 'Other accommodation'] },
  { key: 'FOOD', label: 'Food & dining', icon: '🍽️', kinds: ['Restaurants', 'Cafes', 'Bars & lounges', 'Food outlets', 'Catering', 'Trip lunchboxes'] },
  { key: 'VENUES', label: 'Venues & event spaces', icon: '🏛️', kinds: ['Wedding venues', 'Conference halls', 'Party venues', 'Gardens', 'Rooftops', 'Private event spaces'] },
  { key: 'ATTRACTIONS', label: 'Places & attractions', icon: '🗺️', kinds: ['National parks', 'Parks & gardens', 'Beaches', 'Museums & heritage', 'Viewpoints', 'Zoos & wildlife', 'Tourist attractions', 'Entertainment', 'Recreation centres', 'Nature', 'Places worth visiting'] },
] as const;
export type ExploreSection = (typeof EXPLORE_SECTIONS)[number]['key'];

export const SECTION_OPTIONS = [
  ...EXPERIENCE_SECTIONS.map((section) => ({ value: section.key, label: `Experiences — ${section.label}` })),
  ...EXPLORE_SECTIONS.map((section) => ({ value: section.key, label: `Explore — ${section.label}` })),
];

export const ACTIVITY_MODES = ['IN_PERSON', 'ONLINE'] as const;
export const ACTIVITY_MODE_LABELS: Record<string, string> = { IN_PERSON: 'In person', ONLINE: 'Online' };

export const EXPERIENCE_LEVELS = ['ALL', 'BEGINNER', 'INTERMEDIATE', 'ADVANCED'] as const;
export const EXPERIENCE_LEVEL_LABELS: Record<string, string> = {
  ALL: 'All levels',
  BEGINNER: 'Beginner',
  INTERMEDIATE: 'Intermediate',
  ADVANCED: 'Advanced',
};

/**
 * How much the platform stands behind a place's details. Shown on every
 * listing, so a visitor always knows who said what.
 */
export const INFO_SOURCES = ['VERIFIED', 'BUSINESS_SUBMITTED', 'UNVERIFIED'] as const;
export const INFO_SOURCE_LABELS: Record<string, string> = {
  VERIFIED: 'Verified by Enhakkore',
  BUSINESS_SUBMITTED: 'Submitted by the business',
  UNVERIFIED: 'Not yet verified',
};

export const EVENT_HOSTS = ['ENHAKKORE', 'THIRD_PARTY'] as const;
export const EVENT_HOST_LABELS: Record<string, string> = {
  ENHAKKORE: 'Hosted by Enhakkore',
  THIRD_PARTY: 'Third-party event',
};

export const REGISTRATION_MODES = ['ENHAKKORE', 'EXTERNAL', 'INFO_ONLY'] as const;
export const REGISTRATION_MODE_LABELS: Record<string, string> = {
  ENHAKKORE: 'Register on Enhakkore',
  EXTERNAL: 'Tickets sold by the organiser (external link)',
  INFO_ONLY: 'Information only — no registration',
};

export const CATERING_KINDS = ['LUNCHBOX', 'GROUP', 'PRIVATE_CHEF'] as const;
export const CATERING_KIND_LABELS: Record<string, string> = {
  LUNCHBOX: 'Travel lunchbox',
  GROUP: 'Group catering',
  PRIVATE_CHEF: 'Private chef',
};
export const PRICE_UNITS = ['PER_PERSON', 'PER_GROUP', 'ON_REQUEST'] as const;
export const PRICE_UNIT_LABELS: Record<string, string> = {
  PER_PERSON: 'per person',
  PER_GROUP: 'per group',
  ON_REQUEST: 'price on request',
};

/* ------------------------------------------------------------------------- */
/* Enquiries, applications, registrations                                     */
/* ------------------------------------------------------------------------- */

export const ENQUIRY_TYPES = [
  'GENERAL',
  'TRIP',
  'PRIVATE_TRIP',
  'PLACE',
  'TABLE',
  'ROOM',
  'EVENT_PLAN',
  'VOLUNTEER',
  'EXPERIENCE',
  'EVENT',
  'ACTIVITY',
  'CATERING',
  'PRIVATE_CHEF',
  'DONATION',
  'PARTNERSHIP',
  'VENUE',
] as const;
export type EnquiryType = (typeof ENQUIRY_TYPES)[number];
export const ENQUIRY_TYPE_LABELS: Record<string, string> = {
  GENERAL: 'General',
  TRIP: 'Trip request',
  PRIVATE_TRIP: 'Private trip',
  PLACE: 'Place',
  TABLE: 'Restaurant reservation',
  ROOM: 'Hotel / stay enquiry',
  EVENT_PLAN: 'Event planning request',
  VOLUNTEER: 'Volunteer',
  EXPERIENCE: 'Experience',
  EVENT: 'Event',
  ACTIVITY: 'Activity',
  CATERING: 'Catering',
  PRIVATE_CHEF: 'Private chef',
  DONATION: 'Donation confirmation',
  PARTNERSHIP: 'Partnership / listing',
  VENUE: 'Venue enquiry',
};

/** Hotel, restaurant and venue requests: account required, confirmed only by the team. */
export const RESERVATION_TYPES = ['ROOM', 'TABLE', 'VENUE'] as const;
/** How reservation requests are described to customers and the team. */
export const RESERVATION_STATUS_LABELS: Record<string, string> = {
  NEW: 'Request submitted',
  IN_PROGRESS: 'Under review',
  CONTACTED: 'Supplier contacted',
  AWAITING_BUSINESS: 'Awaiting supplier confirmation',
  ALTERNATIVE_OFFERED: 'Alternative offered',
  CONFIRMED: 'Confirmed',
  DECLINED: 'Unavailable / rejected',
  UNSUCCESSFUL: 'Unavailable / rejected',
  CANCELLED: 'Cancelled',
  SPAM: 'Spam',
};
export const ENQUIRY_STATUSES = [
  'NEW',
  'CONTACTED',
  'AWAITING_BUSINESS',
  'ALTERNATIVE_OFFERED',
  'NEGOTIATING',
  'AWAITING_VERIFICATION',
  'AWAITING_AGREEMENT',
  'IN_PROGRESS',
  'APPROVED',
  'PUBLISHED',
  'CONFIRMED',
  'CONVERTED',
  'DECLINED',
  'CANCELLED',
  'UNSUCCESSFUL',
  'CLOSED',
  'SPAM',
] as const;
export const ENQUIRY_STATUS_LABELS: Record<string, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  AWAITING_BUSINESS: 'Awaiting business response',
  ALTERNATIVE_OFFERED: 'Alternative offered',
  NEGOTIATING: 'Negotiating',
  AWAITING_VERIFICATION: 'Awaiting verification',
  AWAITING_AGREEMENT: 'Awaiting agreement / payment',
  IN_PROGRESS: 'In progress',
  APPROVED: 'Approved',
  PUBLISHED: 'Published',
  CONFIRMED: 'Confirmed',
  CONVERTED: 'Converted',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  UNSUCCESSFUL: 'Unsuccessful',
  CLOSED: 'Closed',
  SPAM: 'Spam',
};
/** The statuses that make sense for each kind of enquiry. */
export function enquiryStatusesFor(type: string): string[] {
  if (type === 'ROOM' || type === 'TABLE' || type === 'VENUE') {
    return ['NEW', 'IN_PROGRESS', 'CONTACTED', 'AWAITING_BUSINESS', 'ALTERNATIVE_OFFERED', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'SPAM'];
  }
  if (type === 'TRIP' || type === 'PRIVATE_TRIP') {
    return ['NEW', 'CONTACTED', 'IN_PROGRESS', 'CONFIRMED', 'CONVERTED', 'DECLINED', 'CANCELLED', 'CLOSED', 'SPAM'];
  }
  if (type === 'PARTNERSHIP') {
    return ['NEW', 'CONTACTED', 'NEGOTIATING', 'AWAITING_VERIFICATION', 'AWAITING_AGREEMENT', 'APPROVED', 'PUBLISHED', 'DECLINED', 'SPAM'];
  }
  return ['NEW', 'CONTACTED', 'IN_PROGRESS', 'CONFIRMED', 'CONVERTED', 'DECLINED', 'CANCELLED', 'CLOSED', 'SPAM'];
}
/** The label for an enquiry's status, in reservation wording where it applies. */
export function enquiryStatusLabel(type: string, status: string): string {
  if ((RESERVATION_TYPES as readonly string[]).includes(type)) return RESERVATION_STATUS_LABELS[status] ?? ENQUIRY_STATUS_LABELS[status] ?? status;
  return ENQUIRY_STATUS_LABELS[status] ?? status;
}
/** Enquiry types that send the team an automatic WhatsApp notice. */
export const NOTIFY_ENQUIRY_TYPES = ['VENUE', 'TRIP', 'ROOM', 'TABLE', 'EVENT_PLAN', 'PARTNERSHIP', 'PRIVATE_TRIP', 'CATERING', 'PRIVATE_CHEF'];

/** Where a trip stands — shown on the trip page, set by the travel team. */
export const TRIP_STAGES = [
  'REGISTRATION_OPEN',
  'MINIMUM_NOT_REACHED',
  'MINIMUM_REACHED',
  'SUPPLIER_CONFIRMATION',
  'TRIP_CONFIRMED',
  'DEPARTURE_READY',
  'COMPLETED',
  'CANCELLED',
] as const;
export const TRIP_STAGE_LABELS: Record<string, string> = {
  REGISTRATION_OPEN: 'Registration open',
  MINIMUM_NOT_REACHED: 'Minimum group size not reached yet',
  MINIMUM_REACHED: 'Minimum group size reached',
  SUPPLIER_CONFIRMATION: 'Confirming with suppliers',
  TRIP_CONFIRMED: 'Trip confirmed',
  DEPARTURE_READY: 'Ready to depart',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/* Gaming */
export const TOURNAMENT_KINDS = ['ONLINE', 'CONSOLE'] as const;
export const TOURNAMENT_KIND_LABELS: Record<string, string> = { ONLINE: 'Online tournament', CONSOLE: 'PlayStation / console session' };
export const TOURNAMENT_FORMATS = ['SOLO', 'DUO', 'SQUAD', 'TEAM'] as const;
export const TOURNAMENT_FORMAT_LABELS: Record<string, string> = { SOLO: 'Solo', DUO: 'Duo', SQUAD: 'Squad', TEAM: 'Team' };
export const TOURNAMENT_STATUSES = ['DRAFT', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'HIDDEN', 'SUSPENDED', 'ARCHIVED'] as const;
export const TOURNAMENT_PUBLIC_STATUSES = ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
export const ENTRY_STATUSES = ['REGISTERED', 'CONFIRMED', 'WAITLIST', 'DISQUALIFIED', 'WITHDRAWN'] as const;

/* Communities */
/** RESTRICTED: listed and usable by members, no new members. SUSPENDED: hidden while the team investigates. */
export const COMMUNITY_STATUSES = ['PENDING_REVIEW', 'DRAFT', 'PUBLISHED', 'RESTRICTED', 'SUSPENDED', 'REJECTED', 'ARCHIVED'] as const;
export const SESSION_STATUSES = ['SCHEDULED', 'CHANGED', 'CANCELLED', 'COMPLETED'] as const;

/* Partnerships */
export const AGREEMENT_KINDS = ['EDITORIAL', 'SPONSORED', 'REFERRAL', 'VENUE', 'GAMING', 'OTHER'] as const;
export const AGREEMENT_KIND_LABELS: Record<string, string> = {
  EDITORIAL: 'Editorial (selected by Enhakkore, unpaid)',
  SPONSORED: 'Sponsored placement (paid, labelled)',
  REFERRAL: 'Referral / booking commission',
  VENUE: 'Venue partnership',
  GAMING: 'Gaming partnership / sponsorship',
  OTHER: 'Other',
};
export const AGREEMENT_STATUSES = ['NEGOTIATING', 'ACTIVE', 'ENDED', 'CANCELLED'] as const;
export const PARTNER_CATEGORIES = [
  'Hotels & accommodation',
  'Restaurants & cafes',
  'Venues & event spaces',
  'Events & experiences',
  'Gaming & esports',
  'Sponsors',
  'Other partnerships',
];

export const PARTICIPANT_STATUSES = ['REQUESTED', 'APPROVED', 'WAITLIST', 'DECLINED', 'CANCELLED'] as const;

/** A trip booking made by application, reviewed by a person, not charged by a gateway. */
export const APPLICATION_STATUSES = ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'REFUNDED', 'COMPLETED'] as const;
export const APPLICATION_STATUS_LABELS: Record<string, string> = {
  APPLIED: 'Application received',
  PENDING_PAYMENT: 'Approved — awaiting payment',
  CONFIRMED: 'Confirmed',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
  REFUNDED: 'Refunded',
  COMPLETED: 'Completed',
};

export const REGISTRATION_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'REFUNDED'] as const;

/* ------------------------------------------------------------------------- */
/* Finance                                                                    */
/* ------------------------------------------------------------------------- */

export const TRANSACTION_TYPES = ['INCOME', 'EXPENSE', 'REFUND'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Where income comes from. Donations are deliberately not on this list. */
export const DIVISIONS = [
  'TRAVEL',
  'EVENTS',
  'EXPERIENCES',
  'CATERING',
  'ADVERTISING',
  'FEATURED_LISTINGS',
  'PROMOTIONS',
  'SUBSCRIPTIONS',
  'REFERRALS',
  'OPERATIONS',
  'OTHER',
] as const;
export const DIVISION_LABELS: Record<string, string> = {
  TRAVEL: 'Enhakkore Travel',
  EVENTS: 'Events',
  EXPERIENCES: 'Experiences',
  CATERING: 'Catering & lunchboxes',
  ADVERTISING: 'Business advertising',
  FEATURED_LISTINGS: 'Featured listings',
  PROMOTIONS: 'Promotional campaigns',
  SUBSCRIPTIONS: 'Organiser subscriptions',
  REFERRALS: 'Referral commissions',
  OPERATIONS: 'General operations',
  OTHER: 'Other',
};

export const INCOME_CATEGORIES = [
  'TRIP_BOOKING',
  'TICKET_SALES',
  'EXPERIENCE_SALES',
  'CATERING_SALES',
  'ADVERTISING',
  'FEATURED_LISTING',
  'PROMOTION',
  'SUBSCRIPTION',
  'REFERRAL_COMMISSION',
  'OTHER_INCOME',
] as const;
export const EXPENSE_CATEGORIES = [
  'TRANSPORT',
  'ACCOMMODATION',
  'MEALS',
  'ACTIVITIES',
  'MARKETING',
  'STAFF_COMMISSIONS',
  'OPERATIONS',
  'EVENT_COSTS',
  'OTHER_EXPENSE',
] as const;
export const FINANCE_CATEGORY_LABELS: Record<string, string> = {
  TRIP_BOOKING: 'Trip booking',
  TICKET_SALES: 'Ticket sales',
  EXPERIENCE_SALES: 'Experience sales',
  CATERING_SALES: 'Catering sales',
  ADVERTISING: 'Business advertising',
  FEATURED_LISTING: 'Featured listing',
  PROMOTION: 'Promotional campaign',
  SUBSCRIPTION: 'Organiser subscription',
  REFERRAL_COMMISSION: 'Referral commission',
  OTHER_INCOME: 'Other income',
  TRANSPORT: 'Transport',
  ACCOMMODATION: 'Accommodation',
  MEALS: 'Meals',
  ACTIVITIES: 'Activities',
  MARKETING: 'Marketing',
  STAFF_COMMISSIONS: 'Staff & commissions',
  OPERATIONS: 'Operational expenses',
  EVENT_COSTS: 'Event costs',
  OTHER_EXPENSE: 'Other expense',
  REFUND: 'Refund',
};
export const TRANSACTION_STATUSES = ['PENDING', 'VERIFIED', 'CANCELLED'] as const;
export const PAYMENT_RECORD_METHODS = ['MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'CARD', 'OTHER'] as const;
export const PAYMENT_RECORD_METHOD_LABELS: Record<string, string> = {
  MOBILE_MONEY: 'Mobile money',
  BANK_TRANSFER: 'Bank transfer',
  CASH: 'Cash',
  CARD: 'Card',
  OTHER: 'Other',
};

/** Money sent back this way leaves a transaction of its own; the refund quotes its reference. */
export const REFUND_REFERENCE_METHODS: readonly string[] = ['MOBILE_MONEY', 'BANK_TRANSFER', 'CARD'];
const REFUND_REFERENCE_MIN = 4;
const REFUND_NOTE_MIN = 10;

/**
 * What is missing from a refund before it can be recorded, or null. A bank,
 * mobile-money or card refund needs the reference of the outgoing transaction;
 * cash (or anything else) needs a written note of how it was given back.
 */
export function refundEvidenceProblem(input: { method?: string | null; reference?: string | null; note?: string | null }): { field: 'method' | 'reference' | 'note'; message: string } | null {
  if (!input.method) return { field: 'method', message: 'Choose how the money was sent back.' };
  if (REFUND_REFERENCE_METHODS.includes(input.method)) {
    if ((input.reference ?? '').replace(/[^\p{L}\p{N}]/gu, '').length >= REFUND_REFERENCE_MIN) return null;
    return { field: 'reference', message: 'Enter the transaction reference of the money you sent back.' };
  }
  if ((input.note ?? '').trim().length >= REFUND_NOTE_MIN) return null;
  return { field: 'note', message: `Write how the money was given back and who received it (at least ${REFUND_NOTE_MIN} characters).` };
}

/**
 * What is missing from a payment that came in before it can be recorded, or
 * null. Bank, mobile-money and card payments quote their transaction
 * reference; cash (or anything else) needs a written note.
 */
export function paymentEvidenceProblem(input: { method?: string | null; reference?: string | null; note?: string | null }): { field: 'method' | 'reference' | 'note'; message: string } | null {
  const problem = refundEvidenceProblem(input);
  if (!problem) return null;
  if (problem.field === 'method') return { field: 'method', message: 'Choose how the money was paid.' };
  if (problem.field === 'reference') return { field: 'reference', message: 'Enter the transaction reference from the payment message or bank statement.' };
  return { field: 'note', message: `Write who paid, who received it and where (at least ${REFUND_NOTE_MIN} characters).` };
}
export const RELATED_TYPES = ['NONE', 'TRIP_DEPARTURE', 'EVENT', 'EXPERIENCE', 'ACTIVITY', 'PLACE', 'CATERING'] as const;

export const DONATION_STATUSES = ['PLEDGED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'] as const;

/** Where a payment method may be offered. */
export const PAYMENT_SCOPES = ['TRIPS', 'EVENTS', 'EXPERIENCES', 'CATERING', 'DONATIONS'] as const;
export const PAYMENT_SCOPE_LABELS: Record<string, string> = {
  TRIPS: 'Trips',
  EVENTS: 'Events',
  EXPERIENCES: 'Experiences',
  CATERING: 'Catering',
  DONATIONS: 'Donations',
};
export const PAYMENT_METHOD_KINDS = ['BANK_TRANSFER', 'MOBILE_MONEY', 'CASH', 'PAYMENT_LINK', 'OTHER'] as const;

/* ------------------------------------------------------------------------- */
/* Permissions                                                                */
/* ------------------------------------------------------------------------- */

/**
 * Every area of the admin control centre. A permission is `<module>.<action>`,
 * e.g. `finance.view` or `activities.publish`. The owner holds `*`.
 *
 * These are enforced by the API on every request. The dashboard hides what a
 * person cannot use, but hiding is a convenience, never the protection.
 */
export const PERMISSION_MODULES = [
  { key: 'trips', label: 'Travel — trips & departures' },
  { key: 'bookings', label: 'Trip applications & bookings' },
  { key: 'activities', label: 'Community activities' },
  { key: 'communities', label: 'Communities' },
  { key: 'gaming', label: 'Gaming & tournaments' },
  { key: 'partnerships', label: 'Business partnerships & agreements' },
  { key: 'analytics', label: 'Reports & analytics' },
  { key: 'places', label: 'Discover — places & businesses' },
  { key: 'experiences', label: 'Experiences' },
  { key: 'events', label: 'Events & registrations' },
  { key: 'catering', label: 'Catering & lunchboxes' },
  { key: 'impact', label: 'Impact projects' },
  { key: 'donations', label: 'Donations' },
  { key: 'stories', label: 'Stories, polls, challenges & deals' },
  { key: 'reviews', label: 'Reviews & reports' },
  { key: 'enquiries', label: 'Enquiries & support' },
  { key: 'members', label: 'Customers & members' },
  { key: 'media', label: 'Media library' },
  { key: 'homepage', label: 'Homepage, banners & navigation' },
  { key: 'catalogue', label: 'Countries, cities & categories' },
  { key: 'finance', label: 'Finance & reports' },
  { key: 'payments', label: 'Payment settings' },
  { key: 'settings', label: 'Website settings & contacts' },
  { key: 'staff', label: 'Staff, roles & permissions' },
  { key: 'security', label: 'Security & audit centre' },
  { key: 'messages', label: 'Private messages & group chats (restricted, audited)' },
  { key: 'nia', label: 'Nia AI settings' },
  { key: 'predictions', label: 'Sports predictions, bet slips & results' },
  { key: 'voting', label: 'Voting campaigns, candidates & results' },
  { key: 'ages', label: 'Date-of-birth corrections (age category reviews)' },
] as const;
export type PermissionModule = (typeof PERMISSION_MODULES)[number]['key'];

export const PERMISSION_ACTIONS = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'publish', label: 'Publish' },
  { key: 'delete', label: 'Delete' },
  { key: 'export', label: 'Export' },
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]['key'];

/**
 * Permissions outside the module × action grid, for single sensitive acts.
 * They are held only through `*` (the Owner, the Super Administrator) or by
 * naming them in a role: a module wildcard such as `bookings.*` never
 * includes them, so no existing role gains one by accident.
 */
export const SPECIAL_PERMISSIONS = [
  {
    key: 'bookings.confirm_unpaid',
    module: 'bookings',
    label: 'Confirm without payment',
    description: 'Confirm a trip application or event registration that has no recorded payment covering what is due. Needs a written reason; it is audited and Finance is told.',
  },
  {
    key: 'reviews.word_filter',
    module: 'reviews',
    label: 'Manage abusive-word moderation',
    description: 'Turn abusive-word moderation on or off for community and general posts, switch its categories on or off, and manage the flagged-word library. Needs a recent sign-in and a reason; every change is audited. Reviewing held posts does not need this.',
  },
  {
    key: 'reviews.act_on_reports',
    module: 'reviews',
    label: 'Act on reports',
    description: 'From an open report only: remove the message that was reported, and suspend the member the report is about (members only, never a team account). Needs a written reason; every action is audited. Gives no access to other conversations, to messaging settings or to any other account.',
  },
] as const;
export type SpecialPermission = (typeof SPECIAL_PERMISSIONS)[number]['key'];
const SPECIAL_KEYS: ReadonlySet<string> = new Set(SPECIAL_PERMISSIONS.map((item) => item.key));

export type Permission = `${PermissionModule}.${PermissionAction}` | SpecialPermission | '*';

/**
 * True when the granted list allows this permission. `trips.*` grants every
 * trips action in the grid; a special permission needs `*` or its own name.
 */
/**
 * Areas that open only once the account has two-step sign-in switched on
 * (Repair 4 Part C, S-9): money, payment details, settings, the team and the
 * security centre. Until then those rights are on hold; everything else works.
 */
export const TWO_FACTOR_MODULES = ['finance', 'donations', 'payments', 'settings', 'staff', 'security'] as const;

/** The protected areas these rights reach (the owner, `*`, reaches them all). */
export function twoFactorModulesOf(granted: readonly string[]): string[] {
  return TWO_FACTOR_MODULES.filter((module) => granted.some((permission) => permission === '*' || permission.startsWith(`${module}.`)));
}

export function hasPermission(granted: readonly string[] | null | undefined, wanted: string): boolean {
  if (!granted) return false;
  if (granted.includes('*') || granted.includes(wanted)) return true;
  if (SPECIAL_KEYS.has(wanted)) return false;
  const [module] = wanted.split('.');
  return granted.includes(`${module}.*`);
}

/**
 * What a role limited to "only the listings assigned to them" (scope OWN) can
 * ever do: work on its own places, experiences and events, add photos, and read
 * enquiries about its own places. Every other permission on such a role gives
 * nothing, because those sections have no owner to check against.
 */
const OWN_LISTING_ACTIONS = ['view', 'create', 'edit', 'publish', 'delete'] as const;
export const PARTNER_PERMISSIONS: readonly string[] = [
  ...['places', 'experiences', 'events'].flatMap((module) => OWN_LISTING_ACTIONS.map((action) => `${module}.${action}`)),
  'media.view',
  'media.create',
  'enquiries.view',
];

/** Where buyers send money, whose name is on it and where tickets are sold: the team decides these, never a partner. */
export const TEAM_ONLY_FIELDS: Record<string, string[]> = { events: ['paymentInstructions', 'host', 'hostName', 'externalUrl'], experiences: ['provider'] };

/**
 * The permissions several roles give together. `full` comes only from roles
 * that cover everything in their sections. `own` is what limited roles add: it
 * reaches the person's own listings and nothing else, whatever other roles they
 * hold. A right held both ways is full.
 */
export function rightsOfRoles(roles: readonly { scope: string; permissions: readonly string[] }[]): { full: string[]; own: string[] } {
  const of = (own: boolean) => [...new Set(roles.filter((role) => (role.scope === 'OWN') === own).flatMap((role) => role.permissions))];
  const full = of(false);
  const limited = of(true);
  return { full, own: PARTNER_PERMISSIONS.filter((permission) => hasPermission(limited, permission) && !hasPermission(full, permission)) };
}

const all = (module: PermissionModule) => `${module}.*`;

/** Starting roles. The owner can edit them, delete them, or create others. */
export const DEFAULT_ROLES: { name: string; description: string; permissions: string[]; scope?: 'ALL' | 'OWN' }[] = [
  {
    name: 'Super Administrator',
    description: 'Everything, including staff, permissions and payment settings.',
    permissions: ['*'],
  },
  {
    name: 'General Admin',
    description: 'Day-to-day management of every area except staff, payment settings and security.',
    permissions: ['trips.*', 'bookings.*', 'activities.*', 'communities.*', 'gaming.*', 'places.*', 'experiences.*', 'events.*', 'catering.*', 'impact.*', 'stories.*', 'reviews.*', 'enquiries.*', 'members.view', 'members.edit', 'media.*', 'homepage.*', 'catalogue.*', 'analytics.view', 'settings.view', 'settings.edit'],
  },
  {
    name: 'Moderator',
    description: 'Reports, community and study-group moderation, gaming listings; reported messages only. Can remove a reported message and suspend the member a report is about.',
    permissions: ['reviews.*', 'reviews.act_on_reports', 'communities.view', 'communities.edit', 'gaming.view', 'gaming.edit', 'members.view', 'messages.view', 'activities.view'],
  },
  {
    name: 'Finance Manager',
    description: 'Income, expenses, donations, checking recorded payments, trip payments and financial reports. Ticket payments are recorded by Events staff.',
    permissions: [all('finance'), all('donations'), 'bookings.view', 'bookings.edit', 'events.view', 'payments.view', 'trips.view'],
  },
  {
    name: 'Travel Manager',
    description: 'Enhakkore trips, departures, applications, catering and travel enquiries.',
    permissions: [all('trips'), all('bookings'), all('catering'), all('enquiries'), all('media'), 'catalogue.view', 'members.view'],
  },
  {
    name: 'Events Manager',
    description: 'Events, ticket types, registrations and check-in.',
    permissions: [all('events'), all('media'), 'enquiries.view', 'enquiries.edit', 'catalogue.view'],
  },
  {
    name: 'Explore Manager',
    description: 'Explore listings — stays, food, venues and attractions — and hotel and restaurant enquiries.',
    permissions: [all('places'), all('enquiries'), all('partnerships'), all('media'), 'catalogue.view'],
  },
  {
    name: 'Explore Editor',
    description: 'Only the Explore page: adds, edits and publishes hotels, lodges, restaurants, bars, venues and attractions, with their photos and rooms. Nothing else in the dashboard.',
    permissions: [all('places'), 'media.view', 'media.create'],
  },
  {
    name: 'Experiences Manager',
    description: 'Experiences, events, activities, sessions and communities.',
    permissions: [all('experiences'), all('events'), all('activities'), all('communities'), all('media'), 'enquiries.view', 'enquiries.edit', 'catalogue.view'],
  },
  {
    name: 'Gaming Manager',
    description: 'Games, tournaments, esports organisers, sessions, squads, guilds, brackets and results.',
    permissions: [all('gaming'), all('media'), 'catalogue.view', 'members.view', 'reviews.view', 'reviews.edit'],
  },
  {
    name: 'Content Manager',
    description: 'Places, experiences, stories, homepage, banners, media and categories.',
    permissions: [all('places'), all('experiences'), all('stories'), all('homepage'), all('media'), all('catalogue'), 'reviews.view', 'reviews.edit'],
  },
  {
    name: 'Community Manager',
    description: 'Communities, study groups, community activities, members, stories, polls and reports.',
    permissions: [all('activities'), all('communities'), all('stories'), all('reviews'), 'members.view', 'members.edit', 'media.view', 'media.create', 'catalogue.view'],
  },
  {
    name: 'Impact Manager',
    description: 'Impact projects and updates; records donations for verification.',
    permissions: [all('impact'), 'donations.view', 'donations.create', 'donations.edit', all('media')],
  },
  {
    name: 'Customer Support',
    description: 'Enquiries, and read-only access to bookings, registrations and members.',
    // Read-only for bookings and money (Repair 4 Part C, A-16): no receipt decisions, payments or cancellations.
    permissions: [all('enquiries'), 'bookings.view', 'events.view', 'members.view', 'activities.view'],
  },
  {
    name: 'Predictions Manager',
    description: 'Runs the whole Predictions section: uploads and edits bet slips with booking codes, creates predictions from real fixtures, marks results won or lost, sees who viewed and copied slips, and manages the Predictions Community chat (members, admins, announcements, removing people).',
    permissions: [all('predictions'), 'media.view', 'media.create'],
  },
  {
    name: 'Business Partner',
    description: 'A partner business. Sees and edits only the listings assigned to them.',
    permissions: ['places.view', 'places.edit', 'experiences.view', 'experiences.edit', 'events.view', 'events.edit', 'media.view', 'media.create'],
    scope: 'OWN',
  },
  {
    name: 'Property Manager',
    description: 'A hotel or venue manager. Sees and edits only the properties assigned to them.',
    permissions: ['places.view', 'places.edit', 'media.view', 'media.create', 'enquiries.view'],
    scope: 'OWN',
  },
];

/* ------------------------------------------------------------------------- */
/* Interests (Connect)                                                        */
/* ------------------------------------------------------------------------- */

/** Suggestions offered on a member profile. Admin-managed INTEREST categories add to these. */
export const SUGGESTED_INTERESTS = [
  'Travel',
  'Safari',
  'Beaches',
  'Hiking',
  'Running',
  'Cycling',
  'Basketball',
  'Football',
  'Tennis',
  'Swimming',
  'Gaming',
  'Photography',
  'Food',
  'Music',
  'Nightlife',
  'Culture',
  'Volunteering',
  'Art',
  'Fitness',
  'Books',
];


/* ------------------------------------------------------------------------- */
/* Subcategories (the second level everywhere: globe, category pages, forms)  */
/* ------------------------------------------------------------------------- */

/** Experience subcategories per section. Category records with these names are created by the bootstrap. */
export const EXPERIENCE_SUBCATEGORIES: Record<ExperienceSection, string[]> = {
  PARTIES: ['House Parties', 'Birthday Parties', 'Concerts', 'Music Festivals', 'Awards Events', 'Nightlife', 'Social Gatherings', 'Cultural Celebrations', 'Private Events', 'Other Events'],
  SPORTS: ['Jogging and Running', 'Football', 'Basketball', 'Tennis', 'Volleyball', 'Roller Skating', 'Cycling', 'Gym and Fitness', 'Swimming', 'Sports Competitions', 'Fitness Challenges', 'Other Sports'],
  GAMING: ['Online Tournaments', 'PS & Console Gaming', 'Gaming Meetups'],
  ARTS: ['Art Exhibitions', 'Painting', 'Music', 'Dance', 'Photography', 'Creative Workshops', 'Cultural Celebrations', 'Other Creative Experiences'],
  OUTDOOR: ['Hiking', 'Camping', 'Nature Walks', 'Outdoor Challenges', 'Exploration', 'Adventure Activities', 'Other Outdoor Experiences'],
  COMMUNITIES: ['Sports Communities', 'Gaming Communities', 'Photography Communities', 'Art Communities', 'Business Communities', 'Country-based Communities', 'Social Communities', 'Travel Communities', 'Other Interest Groups'],
  LEARNING: ['Study Groups', 'Training', 'Skills Workshops', 'Language Learning', 'Creative Classes', 'Educational Events', 'Professional Development'],
  OTHER: ['Other Experiences'],
};

/** Display names for the experience sections, in the order of the brief. */
export const EXPERIENCE_SECTION_NAMES: Record<ExperienceSection, string> = {
  PARTIES: 'Events & Social',
  SPORTS: 'Sports & Fitness',
  GAMING: 'Gaming & Esports',
  ARTS: 'Arts & Culture',
  OUTDOOR: 'Outdoor & Adventure',
  COMMUNITIES: 'Communities & Meetups',
  LEARNING: 'Workshops & Learning',
  OTHER: 'Other Experiences',
};

/** Games offered for tournaments (admins can add more under Categories & games). */
export const ONLINE_GAMES = ['Free Fire', 'PUBG Mobile', 'Call of Duty Mobile', 'Delta Force', 'Mobile Legends', 'Brawl Stars', 'Fortnite', 'eFootball', 'EA FC Mobile'];
export const CONSOLE_GAMES = ['EA SPORTS FC', 'eFootball', 'Mortal Kombat', 'Tekken', 'WWE', 'NBA 2K'];

export const TRAVEL_SUBCATEGORIES = [
  { key: 'GROUP', label: 'Group Trips' },
  { key: 'PRIVATE', label: 'Private Trips' },
  { key: 'SAFARI', label: 'Safaris' },
  { key: 'BEACH', label: 'Beach & Island' },
  { key: 'HOLIDAY', label: 'Holiday Packages' },
  { key: 'INTERNATIONAL', label: 'International Travel' },
] as const;

export const IMPACT_SUBCATEGORIES = [
  { key: 'COMMUNITY', label: 'Community Projects' },
  { key: 'CHILDREN', label: 'Children’s Initiatives' },
  { key: 'VOLUNTEERING', label: 'Volunteering' },
  { key: 'DONATIONS', label: 'Donations' },
  { key: 'STORIES', label: 'Impact Stories' },
] as const;

/* ------------------------------------------------------------------------- */
/* Organisers, passes, entry checks                                           */
/* ------------------------------------------------------------------------- */

export const ORGANISER_APPLICATION_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'MORE_INFO', 'APPROVED', 'REJECTED', 'SUSPENDED', 'CLOSED'] as const;
/** CLOSED: the applicant deleted their account before a decision. It is never approved, and only such an application is closed. */
export type OrganiserApplicationStatus = (typeof ORGANISER_APPLICATION_STATUSES)[number];
export const ORGANISER_APPLICATION_LABELS: Record<OrganiserApplicationStatus, string> = {
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  MORE_INFO: 'More information required',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  CLOSED: 'Closed (account deleted)',
};

/** How entry to an activity or event is checked. NONE is the default for ordinary free activities. */
export const ENTRY_VERIFICATION = ['NONE', 'QR', 'MANUAL'] as const;
export type EntryVerification = (typeof ENTRY_VERIFICATION)[number];
export const ENTRY_VERIFICATION_LABELS: Record<EntryVerification, string> = {
  NONE: 'No verification (default)',
  QR: 'QR code — Enhakkore Pass',
  MANUAL: 'Manual — names checked at the door',
};

export const PASS_STATUS_LABELS: Record<string, string> = { VALID: 'Confirmed', CHECKED_IN: 'Checked in', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };
export const SCAN_RESULT_LABELS: Record<string, string> = {
  VALID: 'Valid — checked in',
  ALREADY_CHECKED_IN: 'Already checked in',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  NOT_FOUND: 'Not found',
  REVIEW: 'Needs review',
};

export const COMMUNITY_ACCESS = ['FREE', 'PAID', 'PRIVATE'] as const;
export const COMMUNITY_ACCESS_LABELS: Record<string, string> = { FREE: 'Free to join', PAID: 'Paid membership', PRIVATE: 'Private — apply to join' };

/** Profile fields with their own visibility. */
export const PROFILE_FIELDS = ['bio', 'interests', 'location', 'communities', 'activities'] as const;
export const VISIBILITY_LEVELS = ['PUBLIC', 'MEMBERS', 'PRIVATE'] as const;

/** Non-essential notification kinds a member can switch off. Safety, cancellation and booking notices are always sent. */
export const NOTIFICATION_GROUPS = ['Activities', 'Communities', 'Events', 'Chats', 'Travel', 'Impact', 'Predictions', 'Gaming', 'Other'] as const;

export const OPTIONAL_NOTIFICATIONS: { key: string; label: string; types: string[]; group: (typeof NOTIFICATION_GROUPS)[number] }[] = [
  { key: 'activities', label: 'Activities you joined or host', types: ['HOSTED_ACTIVITY', 'ACTIVITY_UPDATE'], group: 'Activities' },
  { key: 'community', label: 'Community announcements', types: ['COMMUNITY_ANNOUNCEMENT'], group: 'Communities' },
  { key: 'studyGroups', label: 'Study groups', types: ['STUDY_GROUP', 'SESSION_REMINDER'], group: 'Communities' },
  { key: 'invites', label: 'Invitations from members', types: ['INVITATION'], group: 'Communities' },
  { key: 'events', label: 'Event changes and reminders', types: ['EVENT_CHANGE', 'EVENT_REMINDER'], group: 'Events' },
  { key: 'messages', label: 'Private messages', types: ['DIRECT_MESSAGE', 'MESSAGE_REQUEST'], group: 'Chats' },
  { key: 'chat', label: 'Group chat messages', types: ['CHAT_MESSAGE'], group: 'Chats' },
  { key: 'friendRequests', label: 'Friend requests and new followers', types: ['FRIEND_REQUEST', 'FRIEND_ACCEPTED', 'NEW_FOLLOWER'], group: 'Chats' },
  { key: 'travel', label: 'New trips and travel updates', types: ['TRAVEL_UPDATE'], group: 'Travel' },
  { key: 'impact', label: 'Impact and WSC updates', types: ['IMPACT_UPDATE'], group: 'Impact' },
  { key: 'predictions', label: 'New bet slips and results', types: ['PREDICTION_UPDATE'], group: 'Predictions' },
  { key: 'gaming', label: 'Tournaments, guilds and matches', types: ['TOURNAMENT_UPDATE', 'GAMING_SESSION', 'GUILD_UPDATE', 'MATCH_UPDATE'], group: 'Gaming' },
  { key: 'gamingInvites', label: 'Gaming invitations', types: ['GAMING_INVITE'], group: 'Gaming' },
  { key: 'nearby', label: 'Nearby members', types: ['NEARBY'], group: 'Other' },
  { key: 'announcements', label: 'General announcements', types: ['ANNOUNCEMENT'], group: 'Other' },
];

/**
 * Before R40, “Communities and events” (key `community`) also covered event
 * changes and hosted activities. Settings saved then (no `v: 2`) keep meaning
 * the same: turning that off still turns off events and activities.
 */
export function effectiveNotificationsOff(prefs: { off?: unknown; v?: unknown }): Set<string> {
  const off = new Set(Array.isArray(prefs.off) ? prefs.off.map(String) : []);
  if (prefs.v !== 2 && off.has('community')) {
    off.add('events');
    off.add('activities');
  }
  return off;
}

/**
 * Essential notices (bookings, payments, trip changes, security alerts) cannot be
 * switched off in the app; they are listed so the settings page can say so.
 */
export const ESSENTIAL_NOTIFICATION_LABELS = ['Trips and bookings', 'Payments', 'Account security alerts'];

/** Inbox tabs: every notification type belongs to exactly one. */
export const NOTIFICATION_CATEGORY: Record<string, 'MESSAGES' | 'REQUESTS' | 'UPDATES'> = {
  DIRECT_MESSAGE: 'MESSAGES',
  CHAT_MESSAGE: 'MESSAGES',
  MESSAGE_REQUEST: 'REQUESTS',
  FRIEND_REQUEST: 'REQUESTS',
  GAMING_INVITE: 'REQUESTS',
  INVITATION: 'REQUESTS',
  NEARBY: 'REQUESTS',
};
export const notificationCategory = (type: string) => NOTIFICATION_CATEGORY[type] ?? 'UPDATES';

/** Delivery channels a member can choose. SMS / WhatsApp only appear when the team has connected them. */
export const NOTIFICATION_CHANNELS = [
  { key: 'push', label: 'Push notifications on this device' },
  { key: 'email', label: 'Email' },
  { key: 'whatsapp', label: 'WhatsApp / SMS' },
] as const;

/* ------------------------------------------------------------------------- */
/* Gaming (Phase 1G)                                                          */
/* ------------------------------------------------------------------------- */

export const TOURNAMENT_CATEGORIES = [
  { key: 'FRIENDLY', label: 'Friendly Tournament' },
  { key: 'GUILD', label: 'Guild Tournament' },
  { key: 'ESPORTS', label: 'Esports Tournament' },
  { key: 'CREATOR', label: 'Creator-hosted Tournament' },
  { key: 'OTHER', label: 'Other Tournament' },
] as const;

export const ORGANISER_TYPES = [
  { key: 'INDIVIDUAL', label: 'Individual' },
  { key: 'GUILD', label: 'Guild' },
  { key: 'SQUAD', label: 'Squad' },
  { key: 'COMMUNITY_ADMIN', label: 'Community administrator' },
  { key: 'CREATOR', label: 'Content creator' },
  { key: 'ESPORTS_ORG', label: 'Esports organisation' },
  { key: 'COMPANY', label: 'Tournament company' },
  { key: 'INSTITUTION', label: 'Institution' },
  { key: 'SPONSOR', label: 'Sponsor or brand' },
  { key: 'OTHER', label: 'Other' },
] as const;

export const BRACKET_FORMATS = [
  { key: 'SINGLE_ELIMINATION', label: 'Single elimination' },
  { key: 'DOUBLE_ELIMINATION', label: 'Double elimination' },
  { key: 'LEAGUE', label: 'League (home and away)' },
  { key: 'ROUND_ROBIN', label: 'Round-robin' },
] as const;

export const GAMING_PLATFORMS = ['Mobile', 'PlayStation', 'Xbox', 'PC', 'Nintendo Switch', 'Other'] as const;
export const PLAY_STYLES = ['Casual', 'Competitive', 'Ranked', 'Practice', 'Just for fun'] as const;
export const GAMING_SESSION_TYPES = [
  { key: 'CASUAL', label: 'Casual match' },
  { key: 'PRACTICE', label: 'Team practice' },
  { key: 'TRAINING', label: 'Training' },
  { key: 'MEETUP', label: 'Gaming meet-up' },
  { key: 'MULTIPLAYER', label: 'Multiplayer session' },
] as const;

export const ESPORTS_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Pending review',
  MORE_INFO: 'More information required',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  SUSPENDED: 'Suspended',
  EXPIRED: 'Expired',
};

/** Nearby gaming invitations: fixed launch radius and default expiry. */
export const NEARBY_RADIUS_KM = 2;
export const GAME_INVITE_DEFAULT_MINUTES = 10;

/** Member activity (Activity Centre) labels. */
export const MEMBER_ACTIVITY_LABELS: Record<string, string> = {
  JOINED_COMMUNITY: 'Joined a community',
  JOINED_GROUP: 'Joined a group',
  CREATED_GROUP: 'Created a group',
  CREATED_ACTIVITY: 'Hosted an activity',
  ACTIVITY_REGISTERED: 'Registered for an activity',
  CREATED_COMMUNITY: 'Created a community',
  JOINED_STUDY_GROUP: 'Joined a study group',
  CREATED_STUDY_GROUP: 'Created a study group',
  TOURNAMENT_REGISTERED: 'Registered for a tournament',
  TOURNAMENT_CREATED: 'Created a tournament',
  TOURNAMENT_COMPLETED: 'Completed a tournament',
  FRIEND_ADDED: 'Added a gaming friend',
  TEAM_CREATED: 'Created a team',
  TEAM_JOINED: 'Joined a team',
  EVENT_REGISTERED: 'Registered for an event',
  TRIP_JOINED: 'Joined a trip',
  SAVED: 'Saved an item',
  HOSTED_ACTIVITY: 'Hosted an activity',
  GAMING_SESSION_JOINED: 'Joined a gaming session',
  GAMING_SESSION_CREATED: 'Organised a gaming session',
};

/** Age protections. */
export const MINIMUM_AGE = 13;
export const ADULT_AGE = 18;
export function ageFrom(dateOfBirth: string | Date | null | undefined, at = new Date()): number | null {
  if (!dateOfBirth) return null;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  let age = at.getUTCFullYear() - dob.getUTCFullYear();
  const m = at.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && at.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
}

/**
 * Age safety categories (see docs/nearby/AGE_SAFETY_POLICY.md). Exactly two:
 *   UNDER16      under 16 (minors)
 *   SIXTEEN_PLUS 16 and above (platform classification)
 * plus UNKNOWN when no date of birth is on file. Always computed on the server
 * from the stored date of birth; never stored and never taken from a request.
 * Age 16 belongs to SIXTEEN_PLUS.
 */
export type AgeGroup = 'UNDER16' | 'SIXTEEN_PLUS' | 'UNKNOWN';
export const AGE_SAFETY_SPLIT = 16;
/** Oldest age accepted as a real date of birth; anything older, or in the future, counts as no valid date of birth. */
export const MAX_VALID_AGE = 120;
export function ageGroup(dateOfBirth: string | Date | null | undefined, at = new Date()): AgeGroup {
  const age = ageFrom(dateOfBirth, at);
  if (age === null || age < 0 || age > MAX_VALID_AGE) return 'UNKNOWN';
  return age < AGE_SAFETY_SPLIT ? 'UNDER16' : 'SIXTEEN_PLUS';
}
export const isMinorGroup = (g: AgeGroup) => g === 'UNDER16';
/**
 * Date-of-birth corrections (docs/nearby/AGE_SAFETY_POLICY.md). A member adds their date of
 * birth once; after that only the safety team can change it, through a reviewed request.
 * After an approved change that moves a member between categories, they are left out of
 * discovery, Nearby and new friend requests for this many days.
 */
export const AGE_CATEGORY_CHANGE_COOLDOWN_DAYS = 14;
export const DOB_CORRECTION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type DobCorrectionStatus = (typeof DOB_CORRECTION_STATUSES)[number];
/** At most this many correction requests per member in any 365 days (pending, approved or rejected). */
export const DOB_CORRECTION_MAX_PER_YEAR = 3;
/** True while a member is inside the cooldown after an approved change of age category. */
export function inAgeCategoryCooldown(changedAt: string | Date | null | undefined, at = new Date()): boolean {
  if (!changedAt) return false;
  const t = new Date(changedAt).getTime();
  if (Number.isNaN(t)) return false;
  return at.getTime() - t < AGE_CATEGORY_CHANGE_COOLDOWN_DAYS * 86_400_000;
}
/**
 * Whether two members may have a private relationship (new friend request,
 * direct messages, location sharing, private invite chats): only within the
 * same category. Unknown age is never paired with an under-16; with 16+ the
 * existing rules apply.
 */
export function canPrivatelyInteract(a: AgeGroup, b: AgeGroup): boolean {
  if (a === 'UNDER16' || b === 'UNDER16') return a === b;
  return true;
}
/** Date-of-birth bounds for a category: born after `bornAfter` (exclusive) and/or on or before `bornOnOrBefore`. */
export function ageGroupDobRange(group: Exclude<AgeGroup, 'UNKNOWN'>, at = new Date()): { bornAfter?: Date; bornOnOrBefore?: Date } {
  // Someone is 16 or older when born on or before the same calendar day 16 years ago.
  const dayEnd = (yearsAgo: number) => new Date(Date.UTC(at.getUTCFullYear() - yearsAgo, at.getUTCMonth(), at.getUTCDate(), 23, 59, 59, 999));
  const sixteenYearsAgo = dayEnd(AGE_SAFETY_SPLIT);
  // Valid dates only: not in the future, and no older than MAX_VALID_AGE (matches ageGroup()).
  return group === 'SIXTEEN_PLUS'
    ? { bornAfter: dayEnd(MAX_VALID_AGE + 1), bornOnOrBefore: sixteenYearsAgo }
    : { bornAfter: sixteenYearsAgo, bornOnOrBefore: dayEnd(0) };
}

/**
 * What members can say they are looking for in Nearby. Enhakkore is not a
 * dating platform: there is no dating or romantic intention, at any age.
 */
export const NEARBY_INTENTIONS = [
  { key: 'FRIENDS', label: 'Make friends', under16: true },
  { key: 'GAMING', label: 'Gaming partners and teams', under16: true },
  { key: 'SPORTS', label: 'Sports and fitness partners', under16: true },
  { key: 'ACTIVITIES', label: 'Activities nearby', under16: true },
  { key: 'INTERESTS', label: 'Shared interests', under16: true },
  { key: 'LEARNING', label: 'Learning and study', under16: true },
  { key: 'EXPLORING', label: 'Exploring places', under16: true },
  { key: 'COMMUNITIES', label: 'Communities', under16: true },
  { key: 'NETWORKING', label: 'Networking', under16: false },
  { key: 'TRAVEL', label: 'Travel companions', under16: false },
] as const;
export type NearbyIntention = (typeof NEARBY_INTENTIONS)[number]['key'];

/** Usernames: 3–20 characters, lowercase letters, numbers, dot and underscore. */
export const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9._]{1,18})[a-z0-9]$/;

/** Notification filters in My Notifications (Phase 1H). Each maps to the notification types it shows. */
export const NOTIFICATION_TOPICS: { key: string; label: string; types: string[] }[] = [
  { key: 'messages', label: 'Messages', types: ['DIRECT_MESSAGE', 'MESSAGE_REQUEST', 'CHAT_MESSAGE'] },
  { key: 'friends', label: 'Friend Requests', types: ['FRIEND_REQUEST', 'FRIEND_ACCEPTED', 'NEW_FOLLOWER', 'INVITATION'] },
  { key: 'gaming', label: 'Gaming', types: ['GAMING_INVITE', 'TOURNAMENT_UPDATE', 'GAMING_SESSION', 'GUILD_UPDATE', 'MATCH_UPDATE'] },
  { key: 'trips', label: 'Trips & Bookings', types: ['BOOKING_CONFIRMED', 'PAYMENT_CONFIRMED', 'PAYMENT_FAILED', 'TRIP_REMINDER', 'TRIP_UPDATE', 'TRIP_STATUS', 'ENQUIRY_RECEIVED', 'ENQUIRY_UPDATE', 'PASS_UPDATE', 'TRAVEL_UPDATE'] },
  { key: 'communities', label: 'Communities', types: ['COMMUNITY_ANNOUNCEMENT', 'NEARBY'] },
  { key: 'study', label: 'Study Groups', types: ['STUDY_GROUP', 'SESSION_REMINDER'] },
  { key: 'experiences', label: 'Experiences & Events', types: ['EVENT_CHANGE', 'REGISTRATION_RECEIVED', 'REGISTRATION_CONFIRMED', 'HOSTED_ACTIVITY', 'ORGANISER_APPROVAL', 'ORGANIZER_STATUS', 'ACTIVITY_UPDATE', 'EVENT_REMINDER'] },
  { key: 'predictions', label: 'Predictions', types: ['PREDICTION_UPDATE'] },
  { key: 'impact', label: 'Impact & Announcements', types: ['ANNOUNCEMENT', 'IMPACT_UPDATE', 'SYSTEM_ALERT', 'PARTNERSHIP_UPDATE'] },
];
