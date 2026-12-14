import type { EventDetail } from '@enhakkore/api-client';
import enArea from '@/core/i18n/locales/areas/listings.en.json';
import swArea from '@/core/i18n/locales/areas/listings.sw.json';
import { isReady } from '@/core/links';
import { LISTINGS_ROUTES } from '@/core/links/areas/listings';
import { inviteToken } from '@/features/communities/data';
import { reviewReady } from '@/features/experiences/ReviewSheet';
import { appPathFor, enhakkorePath } from '@/features/explore/appPath';
import {
  type ActivitySession,
  type ChatAccess,
  type EventWithViewer,
  type ListingPeople,
  type ListingPerson,
  chatStatusKey,
  currentTab,
  eventBarState,
  listingTabs,
  maxQuantity,
  personActions,
  registerProblem,
  sessionButton,
  tabFromParam,
} from '@/features/happenings/listing';
import { type NewStudyGroup, PLAN_TIMES, accessOf, newGroupBody, newGroupProblem, sessionProblem, sessionTimes } from '@/features/studyGroups/data';
import { type PrivateTripForm, endDateOf, privateTripBody, privateTripProblem } from '@/features/travel/privateTrip';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const keys = (obj: object, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
const placeholders = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort();

describe('listings translations', () => {
  test('Swahili has exactly the English keys, placeholders and no empty strings', () => {
    expect(keys(swArea).sort()).toEqual(keys(enArea).sort());
    const get = (o: any, path: string) => path.split('.').reduce((a, k) => a[k], o);
    for (const key of keys(enArea)) {
      expect(String(get(swArea, key)).trim()).not.toBe('');
      expect(placeholders(get(swArea, key))).toEqual(placeholders(get(enArea, key)));
    }
  });
});

const access = (extra: Partial<ChatAccess> = {}): ChatAccess => ({
  canOpen: false, conversationId: null, reason: null, history: false, enabled: true, canModerate: false, isOrganiser: false, lifecycle: 'UPCOMING', readOnly: false, settings: null, ...extra,
});

describe('listing tabs', () => {
  test('chat shows only to people the server lets in or who run it', () => {
    expect(listingTabs(null)).toEqual(['overview', 'people', 'extra']);
    expect(listingTabs(access())).toEqual(['overview', 'people', 'extra']);
    expect(listingTabs(access({ canOpen: true }))).toEqual(['overview', 'people', 'chat', 'extra']);
    expect(listingTabs(access({ canModerate: true }))).toContain('chat');
  });

  test('a tab that went away falls back to Overview', () => {
    expect(currentTab('chat', access())).toBe('overview');
    expect(currentTab('chat', access({ canOpen: true }))).toBe('chat');
    expect(currentTab('people', null)).toBe('people');
  });

  test('?tab= uses the website names', () => {
    expect(tabFromParam('chat')).toBe('chat');
    expect(tabFromParam('participants')).toBe('people');
    expect(tabFromParam('attendees')).toBe('people');
    expect(tabFromParam('recap')).toBe('extra');
    expect(tabFromParam('updates')).toBe('extra');
    expect(tabFromParam('nonsense')).toBe('overview');
    expect(tabFromParam(undefined)).toBe('overview');
  });

  test('the chat line follows the server state', () => {
    expect(chatStatusKey(access({ history: true }), 'EVENT')).toBe('history');
    expect(chatStatusKey(access({ enabled: false }), 'EVENT')).toBe('off');
    expect(chatStatusKey(access({ readOnly: true }), 'EVENT')).toBe('readOnly');
    expect(chatStatusKey(access(), 'EVENT')).toBe('forAttendees');
    expect(chatStatusKey(access(), 'ACTIVITY')).toBe('forParticipants');
  });

  test('moderation buttons only for moderators, never on the organiser', () => {
    const people: ListingPeople = { count: 2, visible: true, conversationId: 'c1', items: [] };
    const p = (extra: Partial<ListingPerson> = {}): ListingPerson => ({ id: 'u1', name: 'Amani', avatarUrl: null, ...extra });
    expect(personActions(p(), access(), people)).toEqual([]);
    expect(personActions(p(), access({ canModerate: true }), { ...people, conversationId: null })).toEqual([]);
    expect(personActions(p({ isOrganizer: true }), access({ canModerate: true, isOrganiser: true }), people)).toEqual([]);
    expect(personActions(p({ removed: true }), access({ canModerate: true }), people)).toEqual(['restore']);
    expect(personActions(p(), access({ canModerate: true }), people)).toEqual(['mute', 'remove']);
    expect(personActions(p({ silencedUntil: '2030-01-01' }), access({ canModerate: true, isOrganiser: true }), people)).toEqual(['unmute', 'moderator', 'remove']);
    expect(personActions(p({ moderator: true }), access({ canModerate: true, isOrganiser: true }), people)).toEqual(['mute', 'member', 'remove']);
  });
});

const NOW = Date.parse('2026-12-10T08:00:00Z');
const ticket = (extra: Record<string, unknown> = {}) => ({ id: 't1', name: 'Regular', price: 10000, currency: 'TZS', remaining: null, ...extra }) as unknown as NonNullable<EventDetail['tickets']>[number];
const event = (extra: Partial<EventWithViewer> = {}): EventWithViewer =>
  ({ id: 'e1', slug: 'launch', title: 'Launch', summary: null, description: null, status: 'PUBLISHED', startsAt: '2026-12-20T16:00:00Z', endsAt: null, registrationMode: 'ENHAKKORE', tickets: [ticket()], ...extra }) as EventWithViewer;
const reg = (status: string, amountDue = 0) => ({ isOrganiser: false, registration: { status, reference: 'ENH-1', amountDue } });

describe('event bottom bar', () => {
  test('shows the viewer’s own status first', () => {
    expect(eventBarState(event({ viewer: { isOrganiser: true, registration: null } }), NOW)).toBe('hosting');
    expect(eventBarState(event({ viewer: reg('CONFIRMED') }), NOW)).toBe('registered');
    expect(eventBarState(event({ viewer: reg('PENDING', 20000) }), NOW)).toBe('paymentPending');
    expect(eventBarState(event({ viewer: reg('PENDING') }), NOW)).toBe('awaiting');
  });

  test('then whether registering is possible', () => {
    expect(eventBarState(event(), NOW)).toBe('register');
    expect(eventBarState(event({ tickets: [ticket({ remaining: 0 })] }), NOW)).toBe('soldOut');
    expect(eventBarState(event({ registrationMode: 'EXTERNAL', externalUrl: 'https://tickets.example' } as Partial<EventWithViewer>), NOW)).toBe('external');
    expect(eventBarState(event({ startsAt: '2026-12-01T16:00:00Z' }), NOW)).toBe('closed');
    expect(eventBarState(event({ status: 'CANCELLED' }), NOW)).toBe('closed');
  });

  test('ticket quantity is 1 to 20 and never more than are left', () => {
    expect(maxQuantity(undefined)).toBe(1);
    expect(maxQuantity(ticket())).toBe(20);
    expect(maxQuantity(ticket({ remaining: 3 }))).toBe(3);
    expect(maxQuantity(ticket({ remaining: 0 }))).toBe(1);
  });

  test('the register form checks before sending', () => {
    const ok = { ticketId: 't1', name: 'Amani', phone: '+255 700 000 001', email: '' };
    expect(registerProblem(ok)).toBeNull();
    expect(registerProblem({ ...ok, ticketId: '' })).toBe('ticket');
    expect(registerProblem({ ...ok, name: ' A ' })).toBe('name');
    expect(registerProblem({ ...ok, phone: '123' })).toBe('phone');
    expect(registerProblem({ ...ok, email: 'not-an-email' })).toBe('email');
    expect(registerProblem({ ...ok, email: 'a@b.co' })).toBeNull();
  });

  test('activity session buttons', () => {
    const s = (extra: Partial<ActivitySession> = {}): ActivitySession => ({ id: 's1', startsAt: '2026-12-12T04:00:00Z', meetingPoint: null, route: null, status: 'SCHEDULED', notice: null, registered: 1, spacesLeft: 5, past: false, viewerRegistered: false, ...extra });
    expect(sessionButton(s())).toBe('register');
    expect(sessionButton(s({ spacesLeft: 0 }))).toBe('full');
    expect(sessionButton(s({ spacesLeft: 0, viewerRegistered: true }))).toBe('registered');
    expect(sessionButton(s({ status: 'CANCELLED', viewerRegistered: true }))).toBe('cancelled');
  });
});

describe('places, communities and links', () => {
  test('a review needs a rating and 20 characters', () => {
    expect(reviewReady(0, 'x'.repeat(30))).toBe(false);
    expect(reviewReady(5, 'too short')).toBe(false);
    expect(reviewReady(4, '  Lovely place, friendly staff.  ')).toBe(true);
  });

  test('an invitation is a whole link or the bare token', () => {
    expect(inviteToken('https://theenhakkore.com/experiences/communities/runners?invite=abcDEF12_-')).toBe('abcDEF12_-');
    expect(inviteToken('  abcDEF1234  ')).toBe('abcDEF1234');
    expect(inviteToken('short')).toBeNull();
    expect(inviteToken('has spaces in it')).toBeNull();
    expect(inviteToken('')).toBeNull();
  });

  test('listing website paths open app screens, never the website', () => {
    expect(appPathFor('/activities/morning-run')).toBe('/activities/morning-run');
    expect(appPathFor('/events/launch?tab=chat')).toBe('/events/launch');
    expect(appPathFor('/experiences/communities/arusha-runners')).toBe('/communities/arusha-runners');
    expect(appPathFor('/private-trips')).toBe('/private-trips');
    expect(appPathFor('/experiences/study-groups/new')).toBe('/study-groups/new');
    expect(appPathFor('/account/messages')).toBe('/chats');
    expect(appPathFor('https://evil.example/activities/x')).toBeNull();
    expect(appPathFor('//evil.example')).toBeNull();
    expect(appPathFor(null)).toBeNull();
  });

  test('only Enhakkore’s own addresses become paths', () => {
    expect(enhakkorePath('https://www.theenhakkore.com/events/launch?x=1')).toBe('/events/launch?x=1');
    expect(enhakkorePath('/nia')).toBe('/nia');
    expect(enhakkorePath('http://theenhakkore.com/events/launch')).toBeNull();
    expect(enhakkorePath('https://theenhakkore.com.evil.example/x')).toBeNull();
  });

  test('the new listing screens are ready routes', () => {
    for (const route of LISTINGS_ROUTES) expect(isReady(route.replace(':slug', 'calc'))).toBe(true);
    expect(isReady('/study-groups/calc/manage')).toBe(true);
  });
});

const group = (extra: Partial<NewStudyGroup> = {}): NewStudyGroup => ({
  name: 'Calculus crew', subject: 'Mathematics', topic: '', course: '', institution: '', objectives: '', summary: '', description: 'We meet weekly to work through past papers.',
  tags: ' calc, , past papers ', country: 'Tanzania', city: '', mode: 'ONLINE', schedule: '', access: 'open', password: '', rules: '', coverImage: '', contactName: 'Amani', contactPhone: '+255700000001', ...extra,
});

describe('study groups: create and manage', () => {
  test('the wizard sends people back to the step to fix', () => {
    expect(newGroupProblem(group())).toBeNull();
    expect(newGroupProblem(group({ name: 'abc' }))).toEqual({ step: 'what', key: 'name' });
    expect(newGroupProblem(group({ subject: ' ' }))).toEqual({ step: 'what', key: 'subject' });
    expect(newGroupProblem(group({ description: 'short' }))).toEqual({ step: 'about', key: 'description' });
    expect(newGroupProblem(group({ access: 'private', password: '123' }))).toEqual({ step: 'access', key: 'password' });
    expect(newGroupProblem(group({ access: 'private', password: '' }))).toBeNull();
    expect(newGroupProblem(group({ contactPhone: '12' }))).toEqual({ step: 'contact', key: 'contactPhone' });
  });

  test('the body matches what the website sends', () => {
    const body = newGroupBody(group({ access: 'approval', password: 'ignored' }));
    expect(body).toMatchObject({ kind: 'STUDY_GROUP', visibility: 'PUBLIC', joinMode: 'APPROVAL', password: '', tags: ['calc', 'past papers'] });
    expect(newGroupBody(group({ access: 'private', password: 'secret1' }))).toMatchObject({ visibility: 'PRIVATE', joinMode: 'INSTANT', password: 'secret1' });
    expect(accessOf('PRIVATE')).toBe('private');
    expect(accessOf('APPROVAL')).toBe('approval');
    expect(accessOf('FREE')).toBe('open');
  });

  test('session planning times', () => {
    expect(PLAN_TIMES[0]).toBe('06:00');
    expect(PLAN_TIMES[PLAN_TIMES.length - 1]).toBe('22:00');
    expect(PLAN_TIMES).toHaveLength(33);
    const { startsAt, endsAt } = sessionTimes(new Date(2026, 11, 20), '18:30', 90);
    expect(new Date(endsAt).getTime() - new Date(startsAt).getTime()).toBe(90 * 60_000);
    expect(new Date(startsAt).getHours()).toBe(18);
    expect(new Date(startsAt).getMinutes()).toBe(30);
  });

  test('session checks', () => {
    const now = Date.parse('2026-12-10T08:00:00Z');
    const ok = { title: 'Past papers', mode: 'ONLINE' as const, location: '', link: 'https://meet.example/abc', startsAt: '2026-12-11T08:00:00Z' };
    expect(sessionProblem(ok, now)).toBeNull();
    expect(sessionProblem({ ...ok, title: 'ab' }, now)).toBe('title');
    expect(sessionProblem({ ...ok, startsAt: '2026-12-09T08:00:00Z' }, now)).toBe('past');
    expect(sessionProblem({ ...ok, link: '' }, now)).toBe('link');
    expect(sessionProblem({ ...ok, mode: 'PHYSICAL' as never, link: '' }, now)).toBe('location');
    expect(sessionProblem({ ...ok, mode: 'PHYSICAL' as never, link: '', location: 'Library' }, now)).toBeNull();
  });
});

const trip = (extra: Partial<PrivateTripForm> = {}): PrivateTripForm => ({
  destination: 'Serengeti', startDate: '2027-01-30', nights: 3, travellers: 2, budget: '', style: 'COMFORT', accommodation: '', activities: [], notes: '', name: 'Amani', email: 'amani@example.com', phone: '', ...extra,
});

describe('private trip request', () => {
  test('end date counts nights across months', () => {
    expect(endDateOf('2027-01-30', 3)).toBe('2027-02-02');
    expect(endDateOf('', 3)).toBe('');
    expect(endDateOf('2027-01-30', null)).toBe('');
  });

  test('checks before sending', () => {
    expect(privateTripProblem(trip())).toBeNull();
    expect(privateTripProblem(trip({ destination: ' ' }))).toBe('destination');
    expect(privateTripProblem(trip({ travellers: 0 }))).toBe('travellers');
    expect(privateTripProblem(trip({ name: '' }))).toBe('name');
    expect(privateTripProblem(trip({ email: '', phone: '' }))).toBe('contact');
    expect(privateTripProblem(trip({ email: 'nope' }))).toBe('email');
    expect(privateTripProblem(trip({ email: '', phone: '12' }))).toBe('phone');
    expect(privateTripProblem(trip({ email: '', phone: '+255 700 000 001' }))).toBeNull();
  });

  test('the enquiry looks exactly like a website one', () => {
    const body = privateTripBody(trip({ activities: ['Game drives', 'Photography'], budget: '2,000,000' }));
    expect(body).toMatchObject({ type: 'PRIVATE_TRIP', subjectTitle: 'Serengeti', startDate: '2027-01-30', endDate: '2027-02-02', people: 2, website: '' });
    expect(body.details).toEqual({ Destination: 'Serengeti', Style: 'COMFORT', Budget: '2,000,000', Activities: 'Game drives, Photography' });
    expect(body.message).toBe('Private trip request: Serengeti');
  });
});
