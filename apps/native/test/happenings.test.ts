import type { ActivityDetail, EventDetail } from '@enhakkore/api-client';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { resolveIncoming } from '../src/core/links';
import { activityEnded, eventRegistration, inZone, joinState, priceLabel } from '../src/features/happenings/data';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const NOW = Date.parse('2026-12-10T08:00:00Z');
const activity = (extra: Partial<ActivityDetail['activity']> = {}, rest: Partial<ActivityDetail> = {}): ActivityDetail => ({
  activity: { id: 'a1', slug: 'morning-run', title: 'Morning run', summary: null, description: null, coverImage: null, status: 'PUBLISHED', startsAt: '2026-12-12T04:00:00Z', endsAt: null, capacity: 10, joinMode: 'INSTANT', ...extra },
  approvedCount: 3,
  viewer: { requestStatus: null, isOrganiser: false, onlineDetails: null },
  ...rest,
});
const event = (extra: Partial<EventDetail> = {}): EventDetail => ({ id: 'e1', slug: 'launch', title: 'Launch night', summary: null, description: null, status: 'PUBLISHED', startsAt: '2026-12-20T16:00:00Z', endsAt: null, registrationMode: 'ENHAKKORE', ...extra });

describe('activities and events in the app', () => {
  test('website links open the app screens', () => {
    expect(resolveIncoming('https://theenhakkore.com/activities/morning-run')).toBe('/activities/morning-run');
    expect(resolveIncoming('https://theenhakkore.com/events/launch')).toBe('/events/launch');
  });

  test('the join button follows the website rules', () => {
    expect(joinState(activity(), NOW)).toBe('join');
    expect(joinState(activity({ joinMode: 'APPROVAL' }), NOW)).toBe('request');
    expect(joinState(activity({}, { approvedCount: 10 }), NOW)).toBe('waitlistJoin');
    expect(joinState(activity({}, { viewer: { requestStatus: 'APPROVED', isOrganiser: false, onlineDetails: null } }), NOW)).toBe('going');
    expect(joinState(activity({}, { viewer: { requestStatus: null, isOrganiser: true, onlineDetails: null } }), NOW)).toBe('organiser');
    expect(joinState(activity({ startsAt: '2026-12-01T04:00:00Z' }), NOW)).toBe('closed');
    expect(joinState(activity({ status: 'CANCELLED' }), NOW)).toBe('closed');
  });

  test('a repeating activity without a date never ends on its own', () => {
    expect(activityEnded(activity({ startsAt: null, recurrence: 'Every Saturday' }).activity, NOW)).toBe(false);
  });

  test('event tickets come from the website or the organiser; past events are closed', () => {
    expect(eventRegistration(event(), NOW)).toBe('website');
    expect(eventRegistration(event({ registrationMode: 'EXTERNAL', externalUrl: 'https://tickets.example' }), NOW)).toBe('external');
    expect(eventRegistration(event({ startsAt: '2026-11-01T16:00:00Z' }), NOW)).toBe('closed');
    expect(eventRegistration(event({ registrationMode: 'NONE' }), NOW)).toBe('none');
  });

  test('times show in the place’s own zone; free is free', () => {
    expect(inZone('2026-12-12T04:00:00Z', 'Africa/Dar_es_Salaam', { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('07:00');
    expect(priceLabel(0, 'TZS')).toBe('Free');
    expect(priceLabel(null, 'TZS')).toBeNull();
  });

  test('every text is in English and Swahili', () => {
    expect(Object.keys(sw.happening).sort()).toEqual(Object.keys(en.happening).sort());
  });
});
