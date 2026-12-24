import { hasPermission, RESOURCES, SETTINGS_GROUPS } from '@enhakkore/shared';
import type { PublicUser } from '@enhakkore/shared';

export function can(user: PublicUser | null | undefined, permission: string): boolean {
  return !!user && !heldForTwoFactor(user, permission) && hasPermission(user.permissions ?? [], permission);
}

/**
 * Whether this right is on hold until the person switches two-step sign-in on
 * (finance, donations, payment settings, website settings, staff, security).
 * The server enforces it; this only shows the set-up notice instead of the page.
 */
export function heldForTwoFactor(user: PublicUser | null | undefined, permission: string): boolean {
  const held = user?.twoFactorHeld ?? [];
  return !!permission && held.length > 0 && (permission === '*' || held.includes(permission.split('.')[0]!));
}

/**
 * The right covers everything in its section. A partner's rights reach only its own listings, so screens about
 * everyone's (review queues, applications, imports) are not for it. The server decides; this only hides them.
 */
export function canAll(user: PublicUser | null | undefined, permission: string): boolean {
  return can(user, permission) && !(user!.ownPermissions ?? []).includes(permission);
}

/** Every right this person has is limited to their own listings: a partner business. */
export const isPartnerAccount = (user: PublicUser | null | undefined): boolean => !!user?.permissions?.length && user.permissions.every((permission) => (user.ownPermissions ?? []).includes(permission));

export interface MenuItem {
  href: string;
  label: string;
  permission: string;
  /** For the team only: not shown to someone whose right here is limited to their own listings. */
  team?: boolean;
  /** Words that find this page from the settings search box. */
  keywords?: string;
}

export interface MenuGroup {
  title: string;
  items: MenuItem[];
}

const resource = (key: string, label?: string, keywords?: string): MenuItem => {
  const def = RESOURCES.find((item) => item.key === key)!;
  return { href: `/admin/r/${key}`, label: label ?? def.plural, permission: `${def.permission}.view`, keywords };
};

/** The control centre's menu. Each item shows only to people whose role covers it. */
export const MENU: MenuGroup[] = [
  {
    title: 'Today',
    items: [
      { href: '/admin', label: 'Website overview', permission: '', keywords: 'dashboard home alerts' },
      { href: '/admin/publish', label: 'Publish content (one composer for everything)', permission: '', team: true, keywords: 'publish post create compose new experience business showcase visit vlog video activity event announcement community post impact wsc travel update predictions draft' },
      { href: '/admin/enquiries', label: 'All enquiries', permission: 'enquiries.view', keywords: 'messages support contact requests' },
      { href: '/admin/enquiries?type=ROOM', label: 'Hotel enquiries', permission: 'enquiries.view', keywords: 'rooms stays accommodation booking' },
      { href: '/admin/enquiries?type=TABLE', label: 'Restaurant reservations', permission: 'enquiries.view', keywords: 'table booking dining' },
      { href: '/admin/enquiries?type=EVENT_PLAN', label: 'Event-planning requests', permission: 'enquiries.view', team: true, keywords: 'party wedding planning quote' },
      { href: '/admin/applications', label: 'Trip applications', permission: 'bookings.view', keywords: 'bookings payments confirm participants' },
      { href: '/admin/registrations', label: 'Event registrations', permission: 'events.view', keywords: 'tickets check-in door' },
      { href: '/admin/moderation', label: 'Review queue (listings, reports, organisers, voting)', permission: '', team: true, keywords: 'review queue approve reject pending moderation reports safety block suspend remove organiser applications history place reviews' },
      { href: '/admin/content-moderation', label: 'Content moderation (word filter & held posts)', permission: 'reviews.view', keywords: 'content moderation abusive words word filter kill switch master switch on off categories held posts review queue approve reject flagged profanity insults hate threats harassment library history' },
      { href: '/admin/age-reviews', label: 'Date-of-birth corrections (age safety)', permission: 'ages.view', keywords: 'date of birth dob age birthday correction under 16 minor category review approve reject safety' },
      { href: '/admin/messages', label: 'Reported messages (restricted)', permission: 'messages.view', keywords: 'private messages dm reports safety audited' },
    ],
  },
  {
    title: 'Explore',
    items: [
      resource('places', 'Explore listings', 'hotels restaurants venues attractions businesses'),
      { href: '/admin/places-import', label: 'Add places (link, map or by hand)', permission: 'places.create', team: true, keywords: 'import openstreetmap hotels lodges guesthouses restaurants bars lounges photos commons pin google maps' },
      { href: '/admin/enquiries?type=PARTNERSHIP', label: 'Business partnerships', permission: 'enquiries.view', team: true, keywords: 'list business apply promote' },
      resource('agreements', 'Partner agreements', 'commission sponsored referral contract'),
      resource('deals', 'Local deals', 'offers'),
    ],
  },
  {
    title: 'Experiences',
    items: [
      { href: '/admin/experiences', label: 'Experiences: communities, groups & roles', permission: 'communities.view', keywords: 'national communities groups admins moderators owner roles suggestions clubs leagues teams supporters nightlife parties moderation hide report default countries' },
      resource('activities', 'Events & activities', 'basketball running jogging sessions submissions approve'),
      resource('events', 'Ticketed events', 'parties tickets'),
      resource('communities', 'Communities', 'groups meetups members announcements'),
      { href: '/admin/r/communities?kind=STUDY_GROUP', label: 'Study groups', permission: 'communities.view', keywords: 'study learning students school university moderation' },
      { href: '/admin/groups', label: 'Community & study-group moderation', permission: 'communities.view', keywords: 'restrict suspend restore private password creator contact moderation' },
      { href: '/admin/predictions', label: 'Manage Predictions (bet slips, results, analytics)', permission: 'predictions.view', keywords: 'predictions bet slips betpawa sportybet booking codes tips odds results verification settle accuracy analytics sports' },
      { href: '/admin/voting', label: 'Voting campaigns (candidates, votes, results)', permission: 'voting.view', keywords: 'voting vote campaign awards election candidates results verify publish fraud audit poll' },
      { href: '/admin/gaming', label: 'Gaming (tournaments, esports, sessions, squads)', permission: 'gaming.view', keywords: 'tournament esports organiser verification sessions squads guilds teams disputes invitations games' },
      resource('tournaments', 'Gaming & tournaments', 'free fire pubg efootball console esports'),
      resource('experiences', 'Guided experiences', 'tours cooking'),
      resource('catering', 'Catering & lunchboxes', 'food menu chef'),
      { href: '/admin/organisers', label: 'Organiser applications', permission: 'experiences.view', team: true, keywords: 'host organise organiser approve verify identity' },
      { href: '/account/scanner', label: 'Check-in scanner & passes', permission: 'events.view', keywords: 'qr pass scan entrance attendance check-in offline' },
    ],
  },
  {
    title: 'Travel & Impact',
    items: [
      resource('trips', 'Travel — trips', 'prices dates departures itinerary stage'),
      { href: '/admin/payments', label: 'Payments & receipts', permission: 'bookings.view', keywords: 'deposit receipt verify approve reject mobile money arusha' },
      { href: '/admin/chats', label: 'Group chats', permission: 'trips.view', keywords: 'chat messages group moderation archive trip event community' },
      resource('impact', 'Impact / WSC projects', 'charity wsc outreach volunteer'),
      { href: '/admin/donations', label: 'Donations', permission: 'donations.view', keywords: 'charity give selcom' },
    ],
  },
  {
    title: 'Content',
    items: [
      { href: '/admin/assistant', label: 'AI Assistant (Bethany & Ariel)', permission: '*', keywords: 'ai assistant bethany ariel report help automate' },
      { href: '/admin/nia', label: 'Nia AI (member assistant)', permission: 'nia.view', keywords: 'nia ai assistant members voice limits categories analytics' },
      { href: '/admin/settings?group=homepage', label: 'Homepage editor', permission: 'homepage.view', keywords: 'hero sections order headline' },
      resource('banners', 'Banners & announcements'),
      resource('stories', 'Community stories'),
      resource('polls', 'Polls'),
      resource('challenges', 'Local challenges'),
      { href: '/admin/media', label: 'Media library', permission: 'media.view', keywords: 'photos videos images upload logos' },
      { href: '/admin/builder', label: 'Hosting builder (what members can host)', permission: 'catalogue.view', keywords: 'hosting builder host kinds categories questions fields age approval review organisers visibility private public custom add' },
      { href: '/admin/event-categories', label: 'Event categories', permission: 'catalogue.view', keywords: 'event categories subcategories tags music business education sports arts charity technology food awards government' },
      resource('categories', 'Categories & games', 'sports gaming types sections games'),
      resource('countries', 'Countries', 'international'),
      resource('cities', 'Cities'),
    ],
  },
  {
    title: 'Money & reports',
    items: [
      { href: '/admin/finance', label: 'Finance', permission: 'finance.view', keywords: 'income expenses profit reports export csv excel' },
      resource('payment-methods', 'Payment settings', 'bank mobile money mpesa account number'),
      { href: '/admin/analytics', label: 'Reports & analytics', permission: 'analytics.view', keywords: 'popular views visitors trending statistics' },
    ],
  },
  {
    title: 'People & settings',
    items: [
      { href: '/admin/members', label: 'Member management', permission: 'members.view', keywords: 'users accounts suspend customers' },
      { href: '/admin/staff', label: 'Team & permissions', permission: 'staff.view', keywords: 'staff roles invite access' },
      { href: '/admin/announcements', label: 'Announcements', permission: 'homepage.view', keywords: 'broadcast notify members push message audience template' },
      { href: '/admin/notifications', label: 'Notification delivery', permission: 'enquiries.view', team: true, keywords: 'whatsapp email delivery sent failed' },
      { href: '/admin/settings?group=contact', label: 'Contacts & social', permission: 'settings.view', keywords: 'whatsapp phone instagram tiktok email address' },
      { href: '/admin/settings', label: 'Website settings', permission: 'settings.view', keywords: 'brand logo seo legal terms privacy navigation menu' },
      { href: '/admin/themes', label: 'Theme Management', permission: 'settings.view', keywords: 'theme colour color appearance dark light monochrome raspberry pink navy blue champagne design' },
      { href: '/admin/nearby', label: 'Enhakkore Nearby', permission: 'settings.view', keywords: 'nearby location proximity radius distance safety minors notifications' },
      { href: '/admin/settings?group=legal', label: 'Policies', permission: 'settings.view', keywords: 'terms privacy cookie gaming donation partner legal' },
      { href: '/admin/security', label: 'Security & audit', permission: 'security.view', keywords: 'sessions logins history log' },
      { href: '/admin/help', label: 'Help & manual', permission: '', keywords: 'manual guide instructions how to help pdf' },
      { href: '/admin/two-factor', label: 'My two-factor sign-in', permission: '', keywords: '2fa authenticator code security' },
    ],
  },
];

export function visibleMenu(user: PublicUser | null | undefined): MenuGroup[] {
  // Areas on hold for two-step sign-in stay in the menu; opening one shows how to switch it on.
  const shown = (item: MenuItem) => (item.team ? (item.permission ? canAll(user, item.permission) : !isPartnerAccount(user)) : !item.permission || can(user, item.permission)) || (!!item.permission && heldForTwoFactor(user, item.permission) && hasPermission(user?.permissions ?? [], item.permission));
  return MENU.map((group) => ({ ...group, items: group.items.filter(shown) })).filter(
    (group) => group.items.length > 0,
  );
}

export const SETTINGS_SEARCH = SETTINGS_GROUPS;
