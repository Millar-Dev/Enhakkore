/**
 * Typed calls for the existing API, grouped by area. Each feature of the app
 * adds its own group here as it is built, always matching an endpoint that
 * already exists on the server (the server stays the source of truth).
 */
import type { AuthResponse, HeldPostReply, MoneyBack, MyHeldPost, MyHeldPostsPage, NotificationDto, PublicUser, ThemeId, ThemeState } from '@enhakkore/shared';
import { query, type ApiClient } from './client';

export interface SessionResponse {
  user: PublicUser;
  organizer: unknown | null;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  dateOfBirth: string; // YYYY-MM-DD
  acceptedTerms: true;
  country?: string;
  city?: string;
  username?: string;
  phone?: string;
}

export interface AppConfig {
  minimumVersion: { ios: string; android: string };
  latestVersion: string;
  features: string[];
  maintenance: string | null;
}

/* -------------------------------- Experiences ------------------------------- */

/** The four kinds of place in Experiences, as the website names them. */
export type PlaceSection = 'FOOD' | 'STAYS' | 'VENUES' | 'ATTRACTIONS';

/** A place card inside GET /public/xp/showcase. */
export interface ShowcasePlace {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  image: string | null;
  href: string;
  category: string | null;
  where: string;
  sponsored: boolean;
  submittedByBusiness: boolean;
  visitedAt: string | null;
}

export interface ShowcaseVideo {
  url: string;
  title: string;
  poster: string | null;
  addedAt: string;
  place: { slug: string; name: string; href: string; where: string; sponsored: boolean };
}

export interface Showcase {
  country: string | null;
  sections: { key: string; count: number }[];
  visits: ShowcasePlace[];
  featured?: ShowcasePlace[];
  videos: ShowcaseVideo[];
}

/** One row of GET /public/places (only the fields the app reads). */
export interface PlaceRow {
  id: string;
  slug: string;
  name: string;
  summary?: string | null;
  coverImage?: string | null;
  sponsored?: boolean;
  infoSource?: string;
  visitedAt?: string | null;
  area?: string | null;
  category?: { name: string } | null;
  city?: { name: string } | null;
  country?: { name: string } | null;
}

export interface PlacesQuery {
  country?: string;
  section?: PlaceSection;
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: 'recent';
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** GET /public/places/:slug. `place` carries the listing's own fields as stored. */
export interface PlaceDetail {
  place: Record<string, unknown> & { id: string; slug: string; name: string };
  photos?: string[];
  photoSource?: 'OWN' | 'GOOGLE' | null;
  photoCredits?: { name: string; uri: string | null }[];
  rating: { average: number; count: number } | null;
  reviews: { id: string; rating: number; body: string; createdAt: string; author: { name: string; country: string | null } }[];
  deals: (Record<string, unknown> & { id: string; title?: string; description?: string })[];
}

/* -------------------------------- Communities -------------------------------- */

/** A community or group tile, as /public/xp/communities/:slug returns it. */
export interface CommunityTile {
  id: string;
  slug: string;
  name: string;
  summary: string | null;
  image: string | null;
  logo?: string | null;
  official: boolean;
  accessType?: string;
  chatEnabled?: boolean;
  featured: boolean;
  category: string | null;
  section: string | null;
  country: string | null;
  region?: string | null;
  members: number;
  groups: number;
  href: string;
  mine?: boolean;
  kind?: string;
  institution?: string | null;
}

/** GET /public/xp/communities/:slug: the same data the website's community page shows. */
export interface CommunityDetail {
  community: CommunityTile & { description: string | null; rules: string | null; kind: string; chatEnabled: boolean; scope: string; accessType?: string; noGroups?: boolean };
  parent: CommunityTile | null;
  club: { name: string; slug: string; logoUrl: string | null; verified: boolean } | null;
  groups: (CommunityTile & { mine: boolean })[];
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  team: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }[];
  activities: { id: string; slug: string; title: string; href: string; image: string | null; startsAt: string | null; where: string | null; host: string | null; joined: number; capacity: number | null }[];
  viewer: { isMember: boolean; status: string | null; role: string | null; inParent: boolean; canManage: boolean; canModerate: boolean; isStaff: boolean } | null;
}

export interface CommunityPerson { id: string; name: string; username: string | null; avatarUrl: string | null; city?: string | null; role: string }
export interface JoinResult { joined: boolean; status?: string; message?: string; chatId?: string | null }

/* ---------------------------- Activities and events --------------------------- */

interface Ref { id?: string; name: string; slug?: string; icon?: string | null }

/** An activity as GET /public/activities/:slug returns it (only the fields the app shows). */
export interface ActivityListing {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  coverImage: string | null;
  gallery?: string[];
  category?: Ref | null;
  city?: Ref | null;
  country?: Ref | null;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  timezone?: string;
  recurrence?: string | null;
  meetingPoint?: string | null;
  capacity?: number | null;
  price?: number | null;
  currency?: string | null;
  joinMode?: string;
  chatEnabled?: boolean;
  requirements?: string | null;
  equipment?: string | null;
  eligibility?: string | null;
  rules?: string | null;
  cancellationTerms?: string | null;
  organiserName?: string | null;
}

export interface ActivityDetail {
  activity: ActivityListing;
  approvedCount: number;
  viewer: { requestStatus: string | null; isOrganiser: boolean; onlineDetails: string | null } | null;
  host?: { group: { name: string; slug: string; parent: { name: string; slug: string } | null } | null; organiser: { name: string; username: string | null; avatarUrl: string | null } | null };
}

export interface ActivityJoinResult { status: 'APPROVED' | 'WAITLIST' | 'REQUESTED' | string; joined: boolean; message?: string; chatId?: string | null }

/** An event as GET /public/events/:slug returns it (only the fields the app shows). */
export interface EventDetail {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  coverImage?: string | null;
  poster?: string | null;
  gallery?: string[];
  category?: Ref | null;
  city?: Ref | null;
  country?: Ref | null;
  status: string;
  startsAt: string;
  endsAt: string | null;
  timezone?: string;
  venue?: string | null;
  address?: string | null;
  dressCode?: string | null;
  ageRestriction?: string | null;
  remaining?: number | null;
  host?: string;
  hostName?: string | null;
  registrationMode?: string;
  externalUrl?: string | null;
  chatEnabled?: boolean;
  tickets?: { id: string; name: string; description: string | null; price: number; currency: string; remaining: number | null }[];
}

export type ReportTarget = 'USER' | 'ACTIVITY' | 'PLACE' | 'EVENT' | 'STORY' | 'REVIEW' | 'COMMUNITY' | 'MESSAGE' | 'TRIP' | 'RECAP' | 'RECAP_COMMENT';

/* ---------------------------------- Recaps ---------------------------------- */

export const RECAP_REACTIONS = ['❤️', '🔥', '👏', '😂', '😮'] as const;
export type RecapReaction = (typeof RECAP_REACTIONS)[number];

/** An activity recap: photos or short videos from someone who took part. */
export interface Recap {
  id: string;
  caption: string;
  media: { url: string; kind: 'IMAGE' | 'VIDEO' }[];
  createdAt: string;
  /** Its page on the website, with the activity's address when that is private. Missing from older servers. */
  href?: string;
  status: string;
  /** Verified by a checked-in pass or the organiser; never just signing up. */
  attended: boolean;
  author: { name: string; username: string | null; avatarUrl: string | null };
  activity: { id: string; slug: string; title: string; startsAt: string | null; coverImage: string | null; href: string };
  community: { slug: string; name: string } | null;
  reactions: Record<string, number>;
  mine: string[];
  comments: number;
  canDelete: boolean;
  /** Someone else's published recap: the viewer may report it. Missing from older servers. */
  canReport?: boolean;
  /** Hidden by a moderator and the viewer moderates recaps: it can be put back. Missing from older servers. */
  canRestore?: boolean;
}

export interface RecapPage {
  items: Recap[];
  hasMore: boolean;
  next: string | null;
}

export interface RecapFilter {
  activity?: string;
  user?: string;
  community?: string;
}

export interface RecapComment {
  id: string;
  body: string;
  createdAt: string;
  author: { name: string; username: string | null; avatarUrl: string | null };
  canDelete: boolean;
  /** Someone else's comment: the viewer may report it. Missing from older servers. */
  canReport?: boolean;
}

/* ---------------------------------- Members --------------------------------- */

/** GET /public/u/:username: only what the member shows to everyone (never phone or email). */
export interface MemberCard {
  id?: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  coverImage: string | null;
  country: string | null;
  city: string | null;
  headline: string | null;
  bio: string | null;
  interests: string[];
  memberSince: string;
}

/** A member as listed by /social/friends and /social/follows. */
export interface SocialPerson {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  city: string | null;
  country: string | null;
  headline: string | null;
}

export interface FriendRow {
  id: string;
  status: 'PENDING' | 'ACCEPTED';
  since: string;
  member: SocialPerson;
  distance: string | null;
}

/** GET /social/friends */
export interface FriendsList {
  friends: FriendRow[];
  incoming: FriendRow[];
  outgoing: FriendRow[];
}

/** GET /social/follows: `mutual` means you follow each other. */
export interface FollowsList {
  following: (SocialPerson & { mutual: boolean })[];
  followers: (SocialPerson & { mutual: boolean })[];
}

/** GET /social/relationship/:userId: how the viewer and the member are connected. */
export interface Relationship {
  following: boolean;
  followsYou: boolean;
  friend: boolean;
  friendRequest: { id: string; incoming: boolean } | null;
  blocked: boolean;
  canMessage: boolean;
  conversation: { id: string } | null;
}

/* ---------------------------------- Explore --------------------------------- */

export type ExploreTab = 'activities' | 'communities' | 'events';

/** One trip in GET /public/trips (the Travel list). */
export interface TripListing {
  slug: string;
  title: string;
  subtitle: string | null;
  summary: string;
  destinationLabel: string | null;
  durationDays: number;
  durationNights: number;
  basePrice: number;
  currency: string;
  priceTiers: { label: string; amount: number; currency: string; note?: string }[];
  heroImage: string;
  isPast: boolean;
  nextDeparture: { startDate: string; endDate: string; seatsLeft: number; bookable: boolean; price: number } | null;
  departures: { startDate: string; endDate: string }[];
}

export interface TripDeparture {
  id: string;
  startDate: string;
  endDate: string;
  seatsLeft: number;
  bookable: boolean;
  price: number;
  bookingDeadline: string | null;
  past: boolean;
  capacity: number;
}

/** GET /public/trips/:slug — the trip page. */
export interface TripDetail extends Omit<TripListing, 'departures' | 'nextDeparture'> {
  id: string;
  description: string;
  departureCity: string | null;
  meetingPoint: string | null;
  depositAmount?: number | null;
  accommodation: string | null;
  transport: string | null;
  minParticipants: number | null;
  maxParticipants?: number | null;
  stage?: string;
  includes: string[];
  excludes: string[];
  toConfirm: string[];
  requirements: string[];
  paymentInstructions: string | null;
  cancellationPolicy: string | null;
  galleryItems: { src: string; alt?: string; credit?: string }[];
  videoUrl: string | null;
  departures: TripDeparture[];
  itinerary: { dayNumber: number; title: string; label: string | null; summary: string | null; accommodation: string | null; stops: { name: string; detail?: string; provisional?: boolean }[] }[];
}

/** The parts of GET /public/site the app reads (contact numbers and WhatsApp messages). */
export interface PublicSite {
  settings: {
    contact: { numbers: { display: string; digits: string; whatsapp?: boolean }[]; routing?: Record<string, string> };
    whatsapp: Record<string, string>;
    brand?: { wscLogoUrl?: string };
    impact?: { wscIntro?: string; donationUse?: string; donationIntro?: string; donationAccountConfirmed?: boolean };
  };
  /** Enabled payment accounts; donation accounts carry the "DONATIONS" scope. */
  paymentMethods?: PaymentAccount[];
}

export interface PaymentAccount {
  id: string;
  name: string;
  kind: string;
  provider: string | null;
  accountName: string | null;
  accountNumber: string | null;
  extraDetails: string | null;
  instructions: string | null;
  referenceFormat: string | null;
  currencies: string[];
  scopes: string[];
  isDefault: boolean;
}

/** An enquiry as POST /community/enquiries takes it (the same form the website sends). */
export interface EnquiryInput {
  type: string;
  subjectType?: string;
  subjectId?: string;
  subjectTitle?: string;
  name: string;
  phone?: string;
  email?: string;
  message: string;
  details?: Record<string, string>;
}

/**
 * Predictions, as the app shows them. The API also sends odds, bookmakers and
 * booking codes for the website; the app's types leave those out on purpose
 * (store rules: no betting companion features), so they are never shown.
 */
export interface PredictionMatch {
  id: string;
  league: { name: string | null; logo: string | null; round: string | null };
  home: { name: string; logo: string | null };
  away: { name: string; logo: string | null };
  kickoffAt: string;
  venue: string | null;
  status: string;
  score: { home: number | null; away: number | null };
}
export type PredictionStatus = 'PENDING' | 'WON' | 'LOST' | 'VOID' | 'POSTPONED' | 'UNDER_REVIEW' | string;
export interface PredictionPick {
  id: string;
  marketLabel: string;
  label: string;
  analysis: string | null;
  status: PredictionStatus;
  settledAt: string | null;
  match: PredictionMatch | null;
}
export interface PredictionsFeed {
  matches: { match: PredictionMatch; selections: PredictionPick[] }[];
  record: { won: number; lost: number; void: number; pending: number; accuracy: number | null };
  leagues: string[];
}
export interface PredictionMatchDetail { match: PredictionMatch; selections: (PredictionPick & { post: { id: string; kind: string; title: string } })[] }
export interface PredictionsCommunity { community: { id: string; slug: string; name: string } | null; joined?: boolean }

/** Teams & Clubs (live sports data). When the data service is not connected or fails, the API answers available:false with a reason; nothing is invented. */
export interface SportsUnavailable { available: false; connected?: boolean; reason?: string }
export interface SportsLeague {
  slug: string; name: string; shortName: string | null; level: string; country: string | null; logo: string | null;
  countryName?: string | null; seasonLabel?: string | null; season?: number | string | null;
  /** From the server's coverage check: how much the provider holds (null until checked). */
  coverage?: 'complete' | 'partial' | 'none' | 'error' | null;
}
export interface SportsFixture {
  id: number | string;
  date: string;
  status: string;
  statusText: string;
  minute: number | null;
  live: boolean;
  finished: boolean;
  league: { id: number | string; name: string; logo: string | null; slug: string | null; round: string | null };
  home: { id: number | string; name: string; logo: string | null };
  away: { id: number | string; name: string; logo: string | null };
  score: { home: number | string | null; away: number | string | null };
  venue: string | null;
}
export interface SportsStandingRow { rank: number; team: { id: number | string; name: string; logo: string | null }; played: number; won: number; drawn: number; lost: number; goalDifference: number; points: number; form: string | null }
export type SportsAnswer<T> = ({ available: true } & T) | SportsUnavailable;
export interface SportsTeamRef { id: number | string; name: string; logo: string | null }
export interface SportsLeagueOverview {
  league: { slug: string; name: string; shortName?: string | null; country?: string | null; logo: string | null; seasonLabel?: string | null; season?: number | string | null };
  upcoming: SportsFixture[];
  results: SportsFixture[];
  teams: (SportsTeamRef & { country?: string | null })[];
  standings: { name: string; rows: SportsStandingRow[] }[];
  /** Whether the provider holds this competition at all. */
  covered?: boolean;
  /** The season shown, the competition's current one, and every season the provider holds (newest first). */
  season?: string | null;
  currentSeason?: string | null;
  seasons?: string[];
  /** True when the current season has nothing yet and the previous one is shown instead. */
  showingPrevious?: boolean;
  teamsSource?: 'official' | 'table' | 'fixtures' | null;
  /** Per part: data, nothing published, or the provider could not be read. */
  sections?: Record<'table' | 'fixtures' | 'results' | 'teams', 'ok' | 'empty' | 'error'>;
}
export interface SportsTeamPage {
  team: { id: number | string; name: string; logo: string | null; country: string | null; founded: number | null; venue: string | null };
  competitions: { id: number | string; name: string; logo: string | null; slug: string | null }[];
  upcoming: SportsFixture[];
  results: SportsFixture[];
  squad: { id: number | string; name: string; age: number | null; number: number | null; position: string; photo: string | null }[];
}
export interface SportsMatchEvent { minute: number | null; extra: number | null; teamId: number | string; team: string; player: string | null; assist: string | null; type: string; detail: string }
export interface SportsLineupPlayer { name: string; number: number | null; pos: string | null; photo: string | null }
export interface SportsMatchPage {
  sport?: string;
  fixture: SportsFixture;
  events: SportsMatchEvent[];
  lineups: { teamId: number | string; team: string; logo: string | null; formation: string | null; coach: string | null; startXI: SportsLineupPlayer[]; substitutes: SportsLineupPlayer[] }[];
  statistics: { teamId: number | string; team: string; items: { type: string; value: number | string | null }[] }[];
  h2h: SportsFixture[];
  form: { home: SportsFixture[]; away: SportsFixture[] };
  table: { name: string; rows: SportsStandingRow[] }[];
  info: { referee: string | null; spectators: number | null; season: string | null; city: string | null };
}

/** Settings → Privacy switches (GET/PUT /social/me; only these two are used by the app). */
export interface PrivacySwitches { readReceipts: boolean; friendLocation: boolean }
export interface BlockedMember { userId: string; name: string; createdAt: string }
export interface SignedInDevice { id: string; userAgent: string | null; createdAt: string; lastSeenAt: string; current: boolean }

/** One Impact project, exactly as GET /public/impact returns it. Funding totals appear only once verified funding is switched on. */
export interface ImpactProject {
  id: string;
  slug: string;
  title: string;
  category: string;
  status: string;
  summary: string;
  description: string;
  beneficiaryGroup: string | null;
  location: string;
  partnerName: string | null;
  partnerNote: string | null;
  heroImage: string;
  gallery: string[];
  videoUrl: string | null;
  beneficiaries: number | null;
  startedAt: string | null;
  completedAt: string | null;
  funding?: { goal: number | null; raised: number; currency: string; contributors: number };
}

export interface ImpactUpdate { id: string; title: string; body: string; images: string[]; milestone: boolean; publishedAt: string }
export interface ImpactProjectDetail extends ImpactProject { updates: ImpactUpdate[] }

/** One card in Explore, exactly as GET /public/xp/explore returns it. */
export interface ExploreCard {
  type: 'ACTIVITY' | 'GATHERING' | 'EVENT' | 'COMMUNITY';
  id: string;
  slug: string;
  title: string;
  /** The website path for this item, e.g. "/activities/morning-run". */
  href: string;
  image: string | null;
  summary: string | null;
  category: string | null;
  chip: string;
  city: string | null;
  country: string | null;
  where: string | null;
  startsAt: string | null;
  recurring: boolean;
  count: number;
  countLabel: string;
  capacity: number | null;
  host: string | null;
  registration: 'OPEN' | 'FULL' | 'CLOSED' | null;
  official: boolean;
  global: boolean;
}

export interface ExplorePage {
  total: number;
  all: number;
  page: number;
  hasMore: boolean;
  chips: { key: string; label: string; count: number }[];
  cities: { name: string; count: number }[];
  items: ExploreCard[];
}

export interface ExploreQuery {
  tab: ExploreTab;
  /** ISO country code; omitted for every country. */
  country?: string;
  cat?: string;
  city?: string;
  q?: string;
  /** YYYY-MM-DD */
  from?: string;
  /** Events: include past ones. */
  when?: 'all';
  /** Activities: dated sessions only, soonest first. */
  view?: 'upcoming';
  page?: number;
}

/** What a heart can save from Explore (gatherings cannot be saved). */
export type SaveType = 'ACTIVITY' | 'EVENT' | 'COMMUNITY' | 'PLACE' | 'TRIP' | 'EXPERIENCE' | 'COUNTRY' | 'CITY';

/* ----------------------------------- Chats ---------------------------------- */

export interface ChatPerson { id: string; name: string; username: string | null; avatarUrl: string | null }

/** One private conversation in GET /messages. */
export interface DirectSummary {
  id: string;
  member: ChatPerson & { available: boolean };
  requestStatus: 'PENDING' | 'ACCEPTED' | 'DECLINED';
  incomingRequest: boolean;
  waitingForThem: boolean;
  muted: boolean;
  archived: boolean;
  unread: number;
  lastMessage: { mine: boolean; preview: string; createdAt: string } | null;
  updatedAt: string;
}

/** One group chat in GET /experience-chats. `id` is null until someone opens it. */
export interface GroupSummary {
  id: string | null;
  subjectType: string;
  subjectId: string;
  category: string;
  section: string | null;
  gaming: boolean;
  image: string | null;
  archived: boolean;
  title: string;
  href: string;
  unreadCount: number;
  lastMessage: { body: string; createdAt: string; kind?: string; author: { id: string; name: string } } | null;
  /** Activities and events: UPCOMING | ONGOING | COMPLETED | CANCELLED | ARCHIVED. */
  lifecycle?: string | null;
  startsAt?: string | null;
  readOnly?: boolean;
  /** The last sender as the chat shows them: @username, or first name. */
  lastAuthor?: string | null;
}

export interface ChatReaction { emoji: string; count: number; mine: boolean }

/** A private message as GET /messages/:id returns it. */
export interface DirectMessage {
  id: string;
  clientId?: string | null;
  authorId: string;
  mine: boolean;
  kind: string;
  body: string;
  attachments: string[];
  createdAt: string;
  removed: boolean;
  replyTo: { id: string; authorId: string; body: string; kind: string } | null;
  reactions: ChatReaction[];
}

export interface DirectThread {
  id: string;
  member: ChatPerson & { available: boolean };
  requestStatus: 'PENDING' | 'ACCEPTED' | 'DECLINED';
  incomingRequest: boolean;
  canSend: boolean;
  muted: boolean;
  blocked: boolean;
  otherReadAt: string | null;
  /** Age safety: an adult–minor chat is kept readable but closed for new messages. */
  ageRestricted?: boolean;
  items: DirectMessage[];
  hasMore: boolean;
}

/** A group message as GET /experience-chats/:id/messages returns it. */
export interface GroupMessage {
  id: string;
  clientId?: string | null;
  body: string;
  kind: string;
  attachments: string[];
  pinned: boolean;
  createdAt: string;
  author: { id: string; name: string; username?: string | null; avatarUrl: string | null; isOrganizer: boolean };
  replyTo?: { id: string; body: string; author: string } | null;
  reactions?: ChatReaction[];
}

export interface GroupDetails {
  id: string;
  subjectType: string;
  title: string;
  image: string | null;
  kindLabel: string;
  href: string;
  canPost: boolean;
  enabled: boolean;
  muted: boolean;
  memberCount: number;
  historyUntil: string | null;
}

/**
 * Where a page of history starts. Messages are ordered by (time, id), so
 * `beforeId` (older) and `afterId` (catch-up) never skip or repeat a message,
 * even when several share the same millisecond.
 */
export type HistoryCursor = { beforeId?: string; afterId?: string; limit?: number };

export interface SendInput {
  body: string;
  /** Chosen on this phone. Sending again with the same id never makes a second message. */
  clientId: string;
  replyToId?: string;
  /** 'TEXT' when left out. A photo is 'IMAGE' with its uploaded address in `attachments`. */
  kind?: 'TEXT' | 'IMAGE';
  /** Addresses returned by an upload (CHAT_MEDIA); the server refuses any other address. */
  attachments?: string[];
}

/** The notification centre's tabs, as on the website. */
export type NotificationTab = 'all' | 'unread' | 'messages' | 'requests' | 'updates' | 'archived';

export interface NotificationItem extends NotificationDto {
  category: 'MESSAGES' | 'REQUESTS' | 'UPDATES' | string;
  archived: boolean;
}

export interface NotificationPage {
  items: NotificationItem[];
  unread: number;
  counts: { unread: number; messages: number; requests: number; updates: number };
  hasMore: boolean;
}

/** What a member can change about themselves from the app. */
export type ProfilePatch = Partial<
  Pick<PublicUser, 'name' | 'country' | 'city' | 'bio' | 'interests' | 'locale' | 'headline' | 'username'> & {
    profileVisibility: 'MEMBERS' | 'HIDDEN';
    /** YYYY-MM-DD. Members can change it themselves; never shown to others. */
    dateOfBirth: string;
  }
>;

export type ProfileChannels = { push?: boolean; email?: boolean };

/** Enhakkore Nearby. Responses never contain anyone's coordinates: only distance bands. */
export interface NearbyCard {
  matchId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  band: 'LT250' | 'LT500' | 'LT1000' | 'NEARBY' | string;
  sharedInterests: string[];
  interests: string[];
  since: string;
}

export interface NearbySettings {
  status: 'OFF' | 'ACTIVE' | 'PAUSED';
  invisible: boolean;
  autoDetect: boolean;
  radiusM: number;
  notify: boolean;
  sharedInterestAlerts: boolean;
  showPhoto: boolean;
  showUsername: boolean;
  showInterests: boolean;
  consentedAt: string | null;
  locationPermission: 'GRANTED' | 'DENIED' | 'PROMPT' | 'UNSUPPORTED' | 'UNKNOWN' | string;
  updatedAt: string | null;
}

export interface NearbyState {
  config: { enabled: boolean; autoDetect: boolean; manualDiscovery: boolean; cards: boolean; push: boolean; radiusChoices: number[]; freshnessSec: number; minUpdateIntervalSec: number };
  consentVersion: string;
  eligible: boolean;
  reason: string | null;
  settings: NearbySettings;
  location: { updatedAt: string; expiresAt: string } | null;
  matches: NearbyCard[];
}

export type NearbySettingsPatch = Partial<Omit<NearbySettings, 'consentedAt' | 'updatedAt'>> & { consent?: true };

/* ------------------------------- Study groups ------------------------------ */

/** One of the member's groups, from /community/groups/inbox. */
export interface StudyGroupInboxItem {
  id: string;
  slug: string;
  name: string;
  kind: string;
  subject: string | null;
  coverImage: string | null;
  private: boolean;
  role: 'ADMIN' | 'MODERATOR' | 'MEMBER' | string;
  memberCount: number;
  conversationId: string | null;
  lastMessage: { preview: string; author: string; createdAt: string } | null;
  unread: number;
  updatedAt: string;
}

/** A study group card in the public directory. */
export interface StudyGroupCard {
  id: string;
  slug: string;
  name: string;
  summary?: string | null;
  coverImage?: string | null;
  memberCount?: number;
  accessType?: string;
  subject?: string | null;
  topic?: string | null;
  institution?: string | null;
  city?: { name: string } | null;
  country?: { name: string } | null;
}

export interface StudyGroupDetail {
  community: StudyGroupCard & {
    kind?: string;
    description?: string | null;
    rules?: string | null;
    mode?: 'IN_PERSON' | 'ONLINE' | 'BOTH' | string | null;
    schedule?: string | null;
    chatEnabled?: boolean;
    hasPassword?: boolean;
    restricted?: boolean;
  };
  locked: boolean;
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  organisers: { name: string; role: string }[];
  members: { id: string; name: string; username: string | null; avatarUrl: string | null; role: string }[];
  viewer: { isMember: boolean; status: 'ACTIVE' | 'PENDING' | 'DECLINED' | string | null; role: string | null } | null;
}

export type RsvpStatus = 'GOING' | 'MAYBE' | 'NOT_GOING';

export interface StudySession {
  id: string;
  title: string;
  description: string | null;
  mode: 'ONLINE' | 'PHYSICAL' | 'HYBRID';
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  link: string | null;
  going: number;
  maybe: number;
  myRsvp: RsvpStatus | null;
}

export interface StudyResource {
  id: string;
  kind: 'NOTE' | 'FILE' | 'LINK';
  title: string;
  body: string | null;
  url: string | null;
  createdAt: string;
  mine: boolean;
  author: string;
}

export interface GroupJoinResult {
  joined: boolean;
  status: 'ACTIVE' | 'PENDING';
  message?: string;
  chatId?: string;
}

/* ----------------------------------- Nia ----------------------------------- */

export interface NiaConfig {
  enabled: boolean;
  text: boolean;
  voice: boolean;
  /** False when answers come from Enhakkore search only (no AI model connected). */
  aiConnected: boolean;
  categories: { key: string; label: string }[];
  /** Whether the member's conversations are kept. */
  history: boolean;
  dailyLimit: number;
  usedToday: number;
}

export interface NiaResult {
  type: string;
  id: string;
  title: string;
  subtitle: string | null;
  link: string;
  image: string | null;
  /** A reversible action Nia offers; the member confirms it. */
  action?: { kind: 'SAVE' | 'JOIN_GROUP'; itemType?: string; itemId?: string; slug?: string; label: string } | null;
}

export interface NiaGuide {
  title: string;
  link: string;
  help: string;
}

export interface NiaTurn {
  role: 'USER' | 'NIA';
  content: string;
}

export interface NiaAnswer {
  conversationId: string | null;
  reply: string;
  results: NiaResult[];
  guide: NiaGuide[];
  ai: boolean;
  usedToday: number | null;
  dailyLimit: number | null;
}

export interface NiaConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface NiaConversation {
  id: string;
  title: string;
  messages: { id: string; role: 'USER' | 'NIA'; content: string; results: NiaResult[]; createdAt: string }[];
}

/* --------------------------- Managing a community -------------------------- */

export type CommunityRole = 'OWNER' | 'ADMIN' | 'MODERATOR' | 'MEMBER';
export type RoleChange = 'ADMIN' | 'MODERATOR' | 'MEMBER' | 'REMOVE';

/** A member as the community's managers see them. */
export interface ManagedMember {
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  role: CommunityRole | string;
  status: 'ACTIVE' | 'PENDING' | 'DECLINED' | string;
  joinedAt: string;
}

export interface JoinRequest {
  userId: string;
  message: string | null;
  requestedAt: string;
  member: { name: string; avatarUrl: string | null; city: string | null };
}

/** Permission to upload one file: where to send it and the fields to send with it. */
export interface UploadTicket {
  provider: 'cloudinary' | 'local';
  uploadUrl: string;
  fields: Record<string, string>;
  /** Headers for our own API (local storage only): the upload ticket. Never sent to an outside provider. */
  headers?: Record<string, string>;
  assetId: string;
  maxBytes: number;
  accept: string[];
}
/** What the storage provider replied, reported back so the API can check it. */
export interface UploadClaim {
  kind: string;
  assetId: string;
  version: string;
  signature: string;
  format?: string;
  bytes?: number;
}
export interface StoredUpload {
  assetId: string;
  url: string | null;
  format: string;
  bytes: number;
}
export interface NewRecap {
  activityId: string;
  caption: string;
  media: { url: string; kind: 'IMAGE' | 'VIDEO' }[];
  shareToCommunity: boolean;
  /** The same key on a retry keeps one recap, however many times it is sent. */
  clientKey: string;
}

/** One hotel, restaurant, venue or place reservation (Account Centre → My Reservations). */
export interface ReservationRow {
  reference: string;
  type: 'ROOM' | 'TABLE' | 'VENUE' | 'PLACE' | string;
  typeLabel: string;
  title: string;
  image: string | null;
  location: string | null;
  listingHref: string | null;
  startDate: string | null;
  endDate: string | null;
  time: string | null;
  guests: number | null;
  state: 'PENDING' | 'CONFIRMED' | 'DECLINED' | 'CANCELLED' | 'COMPLETED' | string;
  statusLabel: string;
  decisionReason: string | null;
  createdAt: string;
}
/** One booking request: a trip application, an enquiry or a custom trip request. */
export interface BookingRequestRow {
  id: string;
  reference: string | null;
  kind: string;
  kindLabel: string;
  title: string;
  image: string | null;
  location: string | null;
  submittedAt: string;
  requestedStart: string | null;
  requestedEnd: string | null;
  people: number | null;
  state: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'CLOSED' | string;
  stateLabel: string;
  statusDetail?: string;
  decidedAt: string | null;
  decisionReason: string | null;
  result: { label: string; href: string } | null;
  href: string;
}
/** One accepted trip booking (Account Centre → My Trips). */
export interface MyTripRow {
  reference: string;
  title: string;
  image: string | null;
  destination: string | null;
  startDate: string;
  endDate: string;
  travellers: number;
  status: string;
  statusLabel: string;
  phase: 'UPCOMING' | 'COMPLETED' | 'CANCELLED';
  outstanding: number;
  /** Money coming back on this booking, if any ever was. */
  moneyBack?: MoneyBack | null;
  currency: string;
  href: string;
  tripHref: string;
}
/** A pass the member holds: shown at the door as a QR code, or checked by name. */
export interface MemberPass {
  id: string;
  reference: string;
  title: string;
  holderName: string;
  startsAt: string | null;
  location: string | null;
  listingType: string;
  status: 'VALID' | 'CHECKED_IN' | 'CANCELLED' | 'EXPIRED' | string;
  checkedInAt: string | null;
  /** The text to draw as a QR code; null when the pass is not valid or is checked by name. */
  qrValue: string | null;
  verification: 'QR' | 'MANUAL';
  image?: string | null;
}

/** A listing the signed-in member may check people in for (organiser or team). */
export interface ScannableListing {
  type: 'EVENT' | 'ACTIVITY' | 'TRIP' | 'PLACE';
  id: string;
  title: string;
  startsAt: string | null;
  verification: string;
}
/** What the scanner sees about a pass: no phone, email or identity details. */
export interface ScannedPass {
  id: string;
  reference: string;
  holderName: string;
  username: string | null;
  title: string;
  startsAt: string | null;
  status: string;
  checkedInAt: string | null;
}
export type ScanResult = 'VALID' | 'ALREADY_CHECKED_IN' | 'CANCELLED' | 'EXPIRED' | 'NOT_FOUND' | 'REVIEW';
export interface ScanOutcome {
  result: ScanResult;
  pass: ScannedPass | null;
}
/** A signed, 12-hour list for checking people in without signal: hashed tokens and short names only. */
export interface OfflineBundle {
  listingType: string;
  listingId: string;
  salt: string;
  issuedAt: string;
  expiresAt: string;
  entries: { h: string; ref: string; name: string; status: string }[];
  signature: string;
}
export interface QueuedScan {
  code: string;
  scannedAt: string;
}

/* ---------------------------------- Gaming --------------------------------- */

export interface GamingGameTile {
  id: string;
  name: string;
  slug: string;
  group: string | null;
  coverImage: string | null;
  supportsGuilds: boolean;
  featured?: boolean;
  enabled?: boolean;
  players?: number;
  guilds?: number;
}
export interface GamingGuildCard {
  slug: string;
  name: string;
  logoUrl: string | null;
  verified: boolean;
  game: { name: string; slug: string } | null;
  modes: string[];
  members: number;
  foundedOn: string | null;
  recruiting: boolean;
  city: string | null;
  country: string | null;
  points: number | null;
  position: number | null;
}
export interface GamingMatchSide {
  name: string;
  slug?: string;
  logoUrl?: string | null;
  avatarUrl?: string | null;
}
export interface GamingMatchCard {
  id: string;
  kind: 'PLAYER' | 'GUILD';
  status: string;
  game: { name: string; slug: string } | null;
  modeLabel: string | null;
  scheduledAt: string | null;
  home: GamingMatchSide | null;
  away: GamingMatchSide | null;
  published: boolean;
  streamUrl: string | null;
  resultStatus: string;
  homeScore: number | null;
  awayScore: number | null;
}
export interface GamingCommunityCard {
  slug: string;
  name: string;
  summary: string | null;
  coverImage: string | null;
  members: number;
  groups?: number;
  official?: boolean;
  joinMode?: 'APPROVAL' | 'INSTANT' | string;
  place?: string | null;
  game: { name: string; slug: string; group?: string | null } | null;
}
export interface GamingSessionCard {
  slug: string;
  title: string;
  game?: string;
  platform: string;
  startsAt: string;
  capacity: number;
  players: number;
  mode?: string;
}
export interface GamingTournamentCard {
  slug: string;
  title: string;
  game?: { name: string; slug: string } | null;
  category: string;
  format?: string;
  status: string;
  startsAt: string | null;
  coverImage: string | null;
  entries: number;
  slots: number | null;
}
export interface GamingLeaderRow {
  position: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  guild: { name: string; slug: string; logoUrl?: string | null; game?: { name: string } | null };
}
/** Tournaments and leaderboards open when the gaming communities reach the threshold. */
export interface GamingUnlock {
  members: number;
  threshold: number;
  unlocked: boolean;
}
export interface GamingHub {
  stats: { players: number; verifiedGuilds: number };
  unlock?: GamingUnlock;
  games: GamingGameTile[];
  tournaments: GamingTournamentCard[];
  guilds: GamingGuildCard[];
  communities: GamingCommunityCard[];
  guildMatches: GamingMatchCard[];
  sessions: GamingSessionCard[];
  leaderboard: GamingLeaderRow[];
}
export interface GamingGame {
  game: GamingGameTile & { description: string | null; modes: { key: string; label: string }[]; playerIdLabel: string; players: number };
  tournaments: GamingTournamentCard[];
  guilds: GamingGuildCard[];
  communities: GamingCommunityCard[];
  guildMatches: GamingMatchCard[];
  sessions: GamingSessionCard[];
  leaderboard: GamingLeaderRow[];
}
export interface GamingCommunities {
  game: { name: string; slug: string; id: string } | null;
  genres: string[];
  unlock?: GamingUnlock;
  items: GamingCommunityCard[];
}

/** A trip booking made by application, as its owner sees it. */
export interface TripApplication {
  reference: string;
  status: 'APPLIED' | 'PENDING_PAYMENT' | 'CONFIRMED' | 'COMPLETED' | 'DECLINED' | 'CANCELLED' | 'REFUNDED' | string;
  /** Closed with a refund that a second person has not checked yet: not to be shown as "Refunded". Until then `status` is CANCELLED. */
  refundPending?: boolean;
  /** What is still due, worked out by the server (0 on a closed booking). */
  outstanding?: number;
  /** Money coming back on this booking (staff-checked figures), and the server's sentence on where it stands once the booking is closed. */
  moneyBack?: MoneyBack | null;
  moneyBackLabel?: string | null;
  paymentStatus: string;
  travellers: { fullName: string }[];
  priceTier: string | null;
  totalAmount: number;
  amountPaid: number;
  currency: string;
  createdAt: string;
  cancelReason: string | null;
  trip: { title: string; slug: string; heroImage: string | null; cancellationPolicy: string | null };
  departure: { startDate: string; endDate: string };
  /** The departure's private group, once the booking is confirmed. */
  groupId: string | null;
}
/** Amounts are minor units of `currency`. */
export interface TripPaymentSummary {
  total: number;
  deposit: number | null;
  balanceAfterDeposit: number | null;
  paid: number;
  outstanding: number;
  depositOutstanding: number | null;
  currency: string;
  /** The trip's deposit is in another currency than this booking, so the full price is due instead. */
  fullPaymentRequired?: boolean;
}
export interface PaymentMethodInfo { name: string; kind: string; provider: string | null; accountName: string | null; accountNumber: string | null; instructions: string | null; referenceFormat: string | null; currencies: string[] }
/** What a member is told before deleting their account. */
export interface BeforeDeletion { owed: { currency: string; amount: number }[]; owedOnTicket: boolean; paidTickets: number; paidTrips: number }

export interface PaymentReceiptRow { reference: string; amount: number; currency: string; methodName: string; transactionRef: string | null; status: 'SUBMITTED' | 'UNDER_VERIFICATION' | 'APPROVED' | 'REJECTED' | string; reviewNote: string | null; createdAt: string }
/** How to pay for a trip booking, and the receipts already sent. */
export interface TripPaymentInfo {
  reference: string;
  status: string;
  paymentStatus: string;
  paymentStatusLabel: string;
  refundPending?: boolean;
  moneyBack?: MoneyBack | null;
  summary: TripPaymentSummary;
  mobileMoney: { available: boolean; provider: string; note: string | null };
  methods: PaymentMethodInfo[];
  receipts: PaymentReceiptRow[];
}
export interface NewReceipt {
  /** Minor units of `currency` (cents for dollars, whole shillings). */
  amount: number;
  /** The booking's currency. */
  currency: string;
  methodName: string;
  payerPhone?: string;
  transactionRef?: string;
  fileAssetId?: string;
  fileFormat?: string;
  acceptedTerms: true;
}

/** Applying for places on a departure (POST /community/trips/apply). */
export interface TripApplicationInput {
  departureId: string;
  travellers: { fullName: string; notes?: string }[];
  priceTier: string | null;
  contactPhone: string;
  notes?: string;
}

export function endpoints(client: ApiClient) {
  return {
    health: () => client.get<{ status: string; version: string }>('/health', { token: null }),
    appConfig: () => client.get<AppConfig>('/app/config', { token: null }),

    /** Colour themes. Which ones can be chosen is set in the control centre, for the website and the app together. */
    themes: {
      available: () => client.get<ThemeState>('/public/themes', { token: null }),
      /** The same, with this member's own choice (`mine`). */
      mine: () => client.get<ThemeState>('/me/theme'),
      choose: (theme: ThemeId) => client.put<ThemeState>('/me/theme', { theme }),
    },

    auth: {
      /** `code` is the 6-digit authenticator code when the API answers `two_factor_required`. */
      login: (email: string, password: string, code?: string) =>
        client.post<AuthResponse>('/auth/login', { email, password, remember: true, ...(code ? { code } : {}) }, { token: null }),
      register: (input: RegisterInput) => client.post<AuthResponse>('/auth/register', input, { token: null }),
      session: () => client.get<SessionResponse>('/auth/session'),
      logout: () => client.post<{ ok: true }>('/auth/logout'),
      renew: () => client.post<{ token: string; expiresAt: string | null }>('/auth/session/renew'),
      forgotPassword: (email: string) =>
        client.post<{ ok: true; message: string; emailConnected: boolean }>('/auth/forgot-password', { email }, { token: null }),
      /** `totpCode`: the authenticator code, required when the account has two-factor sign-in on (API answers two_factor_required). */
      resetWithCode: (email: string, code: string, password: string, totpCode?: string) =>
        client.post<AuthResponse>('/auth/reset-password/code', { email, code, password, ...(totpCode ? { totpCode } : {}) }, { token: null }),
      /**
       * Step-up (POST /auth/reauth): the password, plus the authenticator code when the API answers
       * `two_factor_required`. Returns a 10-minute token for the `X-Reauth` header. The session token
       * is passed explicitly so a wrong code (answered 401) is not mistaken for a signed-out session.
       */
      reauth: (input: { password: string; code?: string }, sessionToken: string | null) =>
        client.post<{ reauthToken: string; expiresAt: string }>('/auth/reauth', input, { token: sessionToken }),
      /** Emails a fresh 6-digit code to the signed-in member's address (one a minute, five an hour). */
      sendEmailCode: () =>
        client.post<{ ok: true; alreadyVerified?: boolean; expiresInMinutes?: number; emailConnected?: boolean }>('/auth/email/send-code', {}),
      /** Confirms the address with the code from the latest email. */
      verifyEmail: (code: string) => client.post<{ ok: true; emailVerified: true; emailVerifiedAt: string }>('/auth/email/verify', { code }),
      usernameAvailable: (username: string) =>
        client.get<{ username: string; available: boolean; reason: string | null }>(`/public/username-available${query({ u: username })}`, { token: null }),
    },

    explore: {
      list: (input: ExploreQuery) => client.get<ExplorePage>(`/public/xp/explore${query({ ...input })}`, { token: null }),
      countries: () => client.get<{ code: string; name: string }[]>('/public/countries', { token: null }),
    },

    experiences: {
      showcase: (country?: string) => client.get<Showcase>(`/public/xp/showcase${query(country ? { country } : {})}`, { token: null }),
      places: (input: PlacesQuery) => client.get<Paged<PlaceRow>>(`/public/places${query({ ...input })}`, { token: null }),
      place: (slug: string) => client.get<PlaceDetail>(`/public/places/${encodeURIComponent(slug)}`, { token: null }),
    },

    travel: {
      trips: (when: 'upcoming' | 'past') => client.get<{ items: TripListing[] }>(`/public/trips${query(when === 'past' ? { when } : {})}`, { token: null }),
      trip: (slug: string) => client.get<TripDetail>(`/public/trips/${encodeURIComponent(slug)}`, { token: null }),
      apply: (input: TripApplicationInput) => client.post<{ reference: string }>('/community/trips/apply', input),
    },

    settings: {
      privacy: () => client.get<PrivacySwitches>('/social/me'),
      setPrivacy: (patch: Partial<PrivacySwitches>) => client.put<unknown>('/social/me', patch),
      blocked: () => client.get<BlockedMember[]>('/community/blocks'),
      unblock: (userId: string) => client.delete<unknown>(`/community/blocks/${encodeURIComponent(userId)}`),
      devices: () => client.get<{ items: SignedInDevice[] }>('/me/sessions'),
      /**
       * Signs out one other device, or every other device with "others". Needs step-up (the API answers
       * `reauth_required` unless this is a recent sign-in): pass the `X-Reauth` header from auth.reauth.
       */
      signOutDevice: (id: string, headers?: Record<string, string>) => client.post<unknown>(`/me/sessions/${encodeURIComponent(id)}/revoke`, {}, headers ? { headers } : undefined),
    },

    predictions: {
      feed: (tab: 'today' | 'upcoming' | 'live' | 'results', league?: string) =>
        client.get<PredictionsFeed>(`/public/predictions/feed${query({ tab, ...(league ? { league } : {}) })}`),
      match: (id: string) => client.get<PredictionMatchDetail>(`/public/predictions/match/${encodeURIComponent(id)}`),
      community: () => client.get<PredictionsCommunity>('/public/predictions/community'),
      join: (slug: string) => client.post<unknown>(`/community/communities/${encodeURIComponent(slug)}/join`, {}),
    },

    /** Teams & Clubs: live scores, fixtures and results by day, league tables. Public and read-only. */
    sports: {
      leagues: () => client.get<{ available: boolean; connected?: boolean; items: SportsLeague[] }>('/public/sports/leagues'),
      live: () => client.get<SportsAnswer<{ items: SportsFixture[] }>>('/public/sports/live'),
      fixtures: (date: string, league?: string) =>
        client.get<SportsAnswer<{ date: string; items: SportsFixture[] }>>(`/public/sports/fixtures${query({ date, ...(league ? { league } : {}) })}`),
      standings: (slug: string) =>
        client.get<SportsAnswer<{ groups: { name: string; rows: SportsStandingRow[] }[] }>>(`/public/sports/standings/${encodeURIComponent(slug)}`),
      league: (slug: string, season?: string | null) => client.get<SportsAnswer<SportsLeagueOverview>>(`/public/sports/leagues/${encodeURIComponent(slug)}${season ? query({ season }) : ''}`),
      team: (id: string | number) => client.get<SportsAnswer<SportsTeamPage>>(`/public/sports/teams/${encodeURIComponent(String(id))}`),
      search: (q: string) => client.get<SportsAnswer<{ teams: (SportsTeamRef & { country: string | null })[] }>>(`/public/sports/search${query({ q })}`),
      match: (id: string | number) => client.get<SportsAnswer<SportsMatchPage>>(`/public/sports/match/${encodeURIComponent(String(id))}`),
    },

    impact: {
      projects: () => client.get<ImpactProject[]>('/public/impact', { token: null }),
      project: (slug: string) => client.get<ImpactProjectDetail>(`/public/impact/${encodeURIComponent(slug)}`, { token: null }),
    },

    site: () => client.get<PublicSite>('/public/site', { token: null }),

    /** Sends an enquiry (volunteering, trip requests…); signed in when a session exists so it shows in the Account Centre. */
    communities: {
      get: (slug: string) => client.get<CommunityDetail>(`/public/xp/communities/${encodeURIComponent(slug)}`),
      join: (slug: string) => client.post<JoinResult>(`/community/xp/communities/${encodeURIComponent(slug)}/join`, {}),
      leave: (slug: string) => client.post<unknown>(`/community/xp/communities/${encodeURIComponent(slug)}/leave`, {}),
      people: (slug: string) => client.get<{ items: CommunityPerson[] }>(`/community/xp/communities/${encodeURIComponent(slug)}/people`),
      notifications: (slug: string) => client.get<{ on: boolean }>(`/community/xp/communities/${encodeURIComponent(slug)}/notifications`),
      setNotifications: (slug: string, on: boolean) => client.post<unknown>(`/community/xp/communities/${encodeURIComponent(slug)}/notifications`, { on }),

      /* For owners, admins and moderators; the server checks every change. */
      members: (slug: string) => client.get<{ items: ManagedMember[] }>(`/community/xp/communities/${encodeURIComponent(slug)}/members`),
      setRole: (slug: string, userId: string, role: RoleChange) => client.post<{ ok: true }>(`/community/xp/communities/${encodeURIComponent(slug)}/roles`, { userId, role }),
      /** Adds a member by username, like "Add participant". */
      addMember: (slug: string, username: string) => client.post<{ userId: string; name: string }>(`/community/xp/communities/${encodeURIComponent(slug)}/add`, { username }),
      /** A held announcement (abusive-word moderation) returns a HeldPostReply instead. */
      announce: (slug: string, input: { title: string; body: string }) => client.post<{ id: string } | HeldPostReply>(`/community/xp/communities/${encodeURIComponent(slug)}/announcements`, input),
      setChat: (slug: string, enabled: boolean) => client.post<{ chatEnabled: boolean }>(`/community/xp/communities/${encodeURIComponent(slug)}/chat`, { enabled }),
      requests: (slug: string) => client.get<{ items: JoinRequest[] }>(`/community/groups/${encodeURIComponent(slug)}/requests`),
      answerRequest: (slug: string, userId: string, accept: boolean) =>
        client.post<{ ok: true; status: string }>(`/community/groups/${encodeURIComponent(slug)}/requests/${encodeURIComponent(userId)}`, { accept }),
    },
    activities: {
      get: (slug: string) => client.get<ActivityDetail>(`/public/activities/${encodeURIComponent(slug)}`),
      join: (slug: string) => client.post<ActivityJoinResult>(`/community/activities/${encodeURIComponent(slug)}/join`, {}),
      leave: (slug: string) => client.post<{ ok: true }>(`/community/activities/${encodeURIComponent(slug)}/leave`, {}),
    },
    events: {
      get: (slug: string) => client.get<EventDetail>(`/public/events/${encodeURIComponent(slug)}`),
    },
    /** Report a listing or a member to the community team (as the website's Report button). */
    /** `activity` is the activity's address when a recap was opened through a private activity's link. */
    report: (targetType: ReportTarget, targetId: string, reason: string, activity?: string) => client.post<{ ok: true; message: string; alreadyReported?: boolean }>('/community/reports', { targetType, targetId, reason, ...(activity ? { activity } : {}) }),
    /** Activity recaps, the same feed and actions as the website. */
    nia: {
      config: () => client.get<NiaConfig>('/nia/config'),
      /** `history` carries the recent turns when the conversation is not stored. */
      ask: (message: string, conversationId: string | null, history: NiaTurn[] = []) =>
        client.post<NiaAnswer>('/nia/ask', { message, conversationId, history }),
      conversations: () => client.get<{ items: NiaConversationSummary[] }>('/nia/conversations'),
      conversation: (id: string) => client.get<NiaConversation>(`/nia/conversations/${encodeURIComponent(id)}`),
      rename: (id: string, title: string) => client.patch<{ ok: true }>(`/nia/conversations/${encodeURIComponent(id)}`, { title }),
      remove: (id: string) => client.delete<{ ok: true }>(`/nia/conversations/${encodeURIComponent(id)}`),
      clear: () => client.delete<{ ok: true; removed: number }>('/nia/conversations'),
      /** Off stops saving; `deleteExisting` also removes what is stored. */
      setHistory: (enabled: boolean, deleteExisting = false) => client.put<{ ok: true; history: boolean }>('/nia/history', { enabled, deleteExisting }),
    },

    studyGroups: {
      /** The member's study groups with their chat's last message and unread count. */
      mine: (q?: string) => client.get<{ items: StudyGroupInboxItem[] }>(`/community/groups/inbox${query({ kind: 'STUDY_GROUP', q: q || undefined })}`),
      discover: (q?: string) => client.get<{ items: StudyGroupCard[] }>(`/public/communities${query({ kind: 'STUDY_GROUP', q: q || undefined })}`),
      /** Private groups return only their basics (locked) to non-members. */
      get: (slug: string) => client.get<StudyGroupDetail>(`/public/communities/${encodeURIComponent(slug)}`),
      /** Open groups: in at once. Approval groups: a request. Private groups: the password. */
      join: (slug: string, input: { password?: string; message?: string } = {}) =>
        client.post<GroupJoinResult>(`/community/groups/${encodeURIComponent(slug)}/join`, input),
      leave: (slug: string) => client.post<{ joined: false }>(`/community/communities/${encodeURIComponent(slug)}/leave`),
      sessions: (slug: string) => client.get<{ items: StudySession[] }>(`/community/groups/${encodeURIComponent(slug)}/sessions`),
      rsvp: (slug: string, sessionId: string, status: RsvpStatus) =>
        client.post<{ ok: true; status: RsvpStatus }>(`/community/groups/${encodeURIComponent(slug)}/sessions/${encodeURIComponent(sessionId)}/rsvp`, { status }),
      resources: (slug: string) => client.get<{ items: StudyResource[] }>(`/community/groups/${encodeURIComponent(slug)}/resources`),
      /** A note or a link (files are shared from the website). */
      addResource: (slug: string, input: { kind: 'NOTE' | 'LINK'; title: string; body?: string; url?: string }) =>
        client.post<{ id: string } | HeldPostReply>(`/community/groups/${encodeURIComponent(slug)}/resources`, input),
      removeResource: (slug: string, id: string) => client.delete<{ ok: true }>(`/community/groups/${encodeURIComponent(slug)}/resources/${encodeURIComponent(id)}`),
    },

    /** The member's bookings, as on the website's Account Centre. */
    bookings: {
      reservations: () => client.get<{ items: ReservationRow[] }>('/account/reservations'),
      requests: () => client.get<{ items: BookingRequestRow[]; counts: { pending: number; processed: number } }>('/account/requests'),
      trips: () => client.get<{ items: MyTripRow[] }>('/account/trips'),
      application: (reference: string) => client.get<TripApplication>(`/community/applications/${encodeURIComponent(reference)}`),
      payment: (reference: string) => client.get<TripPaymentInfo>(`/community/applications/${encodeURIComponent(reference)}/payment`),
      sendReceipt: (reference: string, input: NewReceipt) =>
        client.post<{ reference: string; status: string; paymentStatus: string }>(`/community/applications/${encodeURIComponent(reference)}/receipts`, input),
      withdraw: (reference: string) => client.post<{ ok: true }>(`/community/applications/${encodeURIComponent(reference)}/withdraw`),
    },
    passes: {
      mine: () => client.get<{ items: MemberPass[] }>('/passes/mine'),
      get: (reference: string) => client.get<MemberPass>(`/passes/mine/${encodeURIComponent(reference)}`),
    },
    /** The Gaming Hub's public pages, the same as the website's. */
    gaming: {
      hub: () => client.get<GamingHub>('/public/gaming/hub', { token: null }),
      game: (slug: string) => client.get<GamingGame>(`/public/gaming/games/${encodeURIComponent(slug)}`, { token: null }),
      communities: (filters: { game?: string; genre?: string; q?: string } = {}) => {
        const qs = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
        return client.get<GamingCommunities>(`/public/gaming/communities${qs ? `?${qs}` : ''}`, { token: null });
      },
    },
    /** The check-in scanner, for staff and for approved organisers of their own listings. */
    scanner: {
      listings: () => client.get<{ items: ScannableListing[] }>('/passes/scannable'),
      verify: (input: { listingType: string; listingId: string; code: string; checkIn?: boolean }) => client.post<ScanOutcome>('/passes/verify', input),
      checkIn: (passId: string) => client.post<ScanOutcome>(`/passes/${encodeURIComponent(passId)}/check-in`),
      attendees: (type: string, id: string, q = '') =>
        client.get<{ counts: { total: number; checkedIn: number; cancelled: number }; items: ScannedPass[] }>(
          `/passes/listing/${encodeURIComponent(type)}/${encodeURIComponent(id)}${q ? `?q=${encodeURIComponent(q)}` : ''}`,
        ),
      offline: (type: string, id: string) => client.get<OfflineBundle>(`/passes/listing/${encodeURIComponent(type)}/${encodeURIComponent(id)}/offline`),
      sync: (input: { listingType: string; listingId: string; scans: QueuedScan[] }) =>
        client.post<{ results: (ScanOutcome & { code: string; scannedAt: string })[] }>('/passes/offline-sync', input),
    },
    /** Uploading a file: ask for a ticket, send the file to the ticket's address, then confirm. */
    uploads: {
      ticket: (kind: string, contentType: string, bytes: number) => client.post<UploadTicket>('/uploads/ticket', { kind, contentType, bytes }),
      confirm: (claim: UploadClaim) => client.post<StoredUpload>('/uploads/confirm', claim),
    },
    recaps: {
      /** A held recap (abusive-word moderation) returns a HeldPostReply instead. */
      create: (input: NewRecap) => client.post<(Recap & { replayed?: boolean }) | HeldPostReply>('/recaps', input, { timeoutMs: 60_000 }),
      list: (filter: RecapFilter & { before?: string; limit?: number } = {}) => client.get<RecapPage>(`/recaps${query({ ...filter })}`),
      /** `activity` is the activity's slug or id: it opens a private activity's recap for someone who has that link. */
      get: (id: string, activity?: string) => client.get<Recap>(`/recaps/${encodeURIComponent(id)}${query({ activity })}`),
      eligibility: (activityId: string) => client.get<{ canPost: boolean; attended: boolean; reason: string | null }>(`/recaps/eligibility/${encodeURIComponent(activityId)}`),
      react: (id: string, emoji: RecapReaction, activity?: string) => client.post<{ reactions: Record<string, number>; mine: string[] }>(`/recaps/${encodeURIComponent(id)}/reactions${query({ activity })}`, { emoji }),
      remove: (id: string) => client.delete<unknown>(`/recaps/${encodeURIComponent(id)}`),
      /** Moderators: put back a recap a moderator hid. */
      restore: (id: string) => client.post<unknown>(`/recaps/${encodeURIComponent(id)}/restore`, {}),
      comments: (id: string, activity?: string) => client.get<RecapComment[]>(`/recaps/${encodeURIComponent(id)}/comments${query({ activity })}`),
      comment: (id: string, body: string, activity?: string) => client.post<RecapComment | HeldPostReply>(`/recaps/${encodeURIComponent(id)}/comments${query({ activity })}`, { body }),
      removeComment: (id: string, commentId: string) => client.delete<unknown>(`/recaps/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`),
    },
    members: {
      card: (username: string) => client.get<MemberCard>(`/public/u/${encodeURIComponent(username)}`),
      /** Signed-in lookup by id (used by follower notifications, which link to /members/:id). */
      byId: (id: string) => client.get<MemberCard>(`/community/members/${encodeURIComponent(id)}`),
      friends: () => client.get<FriendsList>('/social/friends'),
      follows: () => client.get<FollowsList>('/social/follows'),
      declineFriend: (requestId: string) => client.post<unknown>(`/social/friends/${encodeURIComponent(requestId)}/respond`, { accept: false }),
      /** Remove a friend, or cancel a request you sent. */
      removeFriend: (connectionId: string) => client.delete<unknown>(`/social/friends/${encodeURIComponent(connectionId)}`),
      relationship: (userId: string) => client.get<Relationship>(`/social/relationship/${encodeURIComponent(userId)}`),
      follow: (userId: string) => client.post<unknown>(`/social/follows/${encodeURIComponent(userId)}`),
      unfollow: (userId: string) => client.delete<unknown>(`/social/follows/${encodeURIComponent(userId)}`),
      addFriend: (userId: string) => client.post<unknown>('/social/friends', { userId }),
      acceptFriend: (requestId: string) => client.post<unknown>(`/social/friends/${encodeURIComponent(requestId)}/respond`, { accept: true }),
      /** Opens (or starts) the private conversation with a member. */
      message: (userId: string) => client.post<{ id: string }>('/messages/start', { userId }),
    },
    enquiry: (input: EnquiryInput) => client.post<{ reference: string; message?: string; duplicate?: boolean }>('/community/enquiries', input),

    saved: {
      /** "TYPE:id" for everything the member has saved. */
      ids: () => client.get<string[]>('/community/saved/ids'),
      /** Saves, or removes if already saved. */
      toggle: (itemType: SaveType, itemId: string) => client.post<{ saved: boolean }>('/community/saved', { itemType, itemId }),
    },

    chats: {
      /** Private conversations: "all" (the inbox) or "requests" (waiting for an answer). */
      direct: (box: 'all' | 'requests' = 'all') =>
        client.get<{ items: DirectSummary[]; counts: { requests: number; unread: number } }>(`/messages${query({ box })}`),
      groups: () => client.get<{ items: GroupSummary[] }>('/experience-chats'),
      summary: () => client.get<{ unread: number; requests: number; friendRequests?: number }>('/messages/summary'),

      directThread: (id: string, cursor: HistoryCursor = {}) => client.get<DirectThread>(`/messages/${encodeURIComponent(id)}${query({ ...cursor })}`),
      sendDirect: (id: string, input: SendInput) =>
        client.post<DirectMessage & { replayed?: boolean }>(`/messages/${encodeURIComponent(id)}/messages`, { kind: 'TEXT', ...input }),
      respond: (id: string, accept: boolean) => client.post<{ ok?: boolean }>(`/messages/${encodeURIComponent(id)}/respond`, { accept }),
      markRead: (id: string) => client.post<{ ok?: boolean }>(`/messages/${encodeURIComponent(id)}/read`),

      /** Opens (creating on first use) the chat for an activity, event, community… */
      /** Report a private chat, or one message in it; `block` also blocks the other member. */
      reportDirect: (threadId: string, input: { messageId?: string; reason: string; block: boolean }) =>
        client.post<{ ok: true; message: string }>(`/messages/${encodeURIComponent(threadId)}/report`, input),
      /** Report one message in a group, community or activity chat. */
      reportGroup: (chatId: string, messageId: string, reason: string) =>
        client.post<{ reported: true }>(`/experience-chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}/report`, { reason }),
      /** Block a member: no messages or contact either way. Undone in Settings → Blocked. */
      block: (userId: string) => client.post<unknown>('/community/blocks', { userId }),
      openGroup: (subjectType: string, subjectId: string) => client.post<{ id: string }>('/experience-chats/open', { subjectType, subjectId }),
      group: (id: string) => client.get<GroupDetails>(`/experience-chats/${encodeURIComponent(id)}`),
      groupHistory: (id: string, cursor: HistoryCursor = {}) =>
        client.get<{ items: GroupMessage[]; hasMore: boolean }>(`/experience-chats/${encodeURIComponent(id)}/messages${query({ ...cursor })}`),
      sendGroup: (id: string, input: SendInput) =>
        client.post<GroupMessage & { replayed?: boolean }>(`/experience-chats/${encodeURIComponent(id)}/messages`, { kind: 'TEXT', ...input }),
    },

    nearby: {
      state: () => client.get<NearbyState>('/nearby'),
      save: (patch: NearbySettingsPatch) => client.put<Omit<NearbyState, 'matches'>>('/nearby/settings', patch),
      turnOff: () => client.delete<Omit<NearbyState, 'matches'>>('/nearby'),
      sendLocation: (lat: number, lng: number, accuracy: number) =>
        client.post<{ stored: boolean; throttled: boolean; reason?: string; matches?: NearbyCard[] }>('/nearby/location', { lat, lng, accuracy }),
      dismiss: (matchId: string) => client.post<{ ok: true }>(`/nearby/matches/${encodeURIComponent(matchId)}/dismiss`),
      report: (matchId: string, reason: string, block: boolean) =>
        client.post<{ ok: true; message: string }>(`/nearby/matches/${encodeURIComponent(matchId)}/report`, { reason, block }),
      follow: (userId: string) => client.post<unknown>(`/social/follows/${encodeURIComponent(userId)}`),
      block: (userId: string) => client.post<unknown>('/community/blocks', { userId }),
    },

    me: {
      update: (patch: ProfilePatch) => client.patch<PublicUser>('/me', patch),
      notifications: (input: { tab?: NotificationTab; q?: string; before?: string; limit?: number } = {}) =>
        client.get<NotificationPage>(`/me/notifications${query({ ...input })}`),
      markRead: (ids: string[] | undefined, read = true) => client.post<{ ok: true }>('/me/notifications/read', { ids, read }),
      archiveNotifications: (ids: string[] | undefined, archive = true) => client.post<{ ok: true }>('/me/notifications/archive', { ids, archive }),
      deleteNotifications: (ids: string[]) => client.post<{ ok: true; removed: number }>('/me/notifications/delete', { ids }),
      usernameAvailable: (username: string) =>
        client.get<{ username: string; available: boolean; reason: string | null }>(`/me/username-available${query({ u: username })}`),
      setChannels: (channels: ProfileChannels) => client.patch<Record<string, unknown>>('/me/notification-prefs/channels', channels),
      registerDevice: (token: string, platform: 'IOS' | 'ANDROID', extra: { locale?: string; appVersion?: string } = {}) =>
        client.post<{ ok: true }>('/me/devices', { token, platform, ...extra }),
      removeDevice: (token: string) => client.post<{ ok: true }>('/me/devices/remove', { token }),
      /** What stays owed or booked, read before deleting: amounts per currency, never added together. */
      beforeDeleteAccount: () => client.get<BeforeDeletion>('/me/delete-account/summary'),
      /** `code`: the authenticator code, required when two-step sign-in is on (API answers two_factor_required). */
      deleteAccount: (password: string, code?: string) =>
        client.post<{ ok: true }>('/me/delete-account', { password, confirm: 'DELETE', ...(code ? { code } : {}) }),
      /** The member's own posts held for a moderator, with their status. */
      heldPosts: (status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN') => client.get<MyHeldPostsPage>(`/me/held-posts${query({ status })}`),
      withdrawHeldPost: (id: string) => client.post<MyHeldPost>(`/me/held-posts/${encodeURIComponent(id)}/withdraw`, {}),
    },
  };
}

export type Endpoints = ReturnType<typeof endpoints>;
