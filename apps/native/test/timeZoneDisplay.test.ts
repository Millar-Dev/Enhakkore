import { HOST_OPTIONS, recurringStarts, zonedDate } from '@enhakkore/shared';
import { venueWhen, yourTimeNote } from '../src/core/timeZone';
import { bubbleTime, inboxTime } from '../src/features/chats/format';
import { formatWhen } from '../src/features/explore/data';
import { EMPTY, publishBody, sessionPreview, type ConfigOption, type Form } from '../src/features/host/form';
import { weekDays } from '../src/features/predictions/clubs';

/**
 * Phase 4 on the phone, in the five member zones: venue times with the member's
 * own time beside them, personal times (chats) on the member's clock, day strips
 * on the member's calendar, and host previews equal to what the server saves.
 */
const ZONES = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'];

describe('venue time + your time', () => {
  const at = '2026-12-19T16:00:00.000Z'; // 19:00 in Dar es Salaam
  test('the venue clock with its label, plus the member\'s own time when it differs', () => {
    expect(venueWhen(at, 'Africa/Dar_es_Salaam', { viewerTz: 'Africa/Dar_es_Salaam' })).toBe('Sat 19 Dec, 19:00 GMT+3');
    expect(venueWhen(at, 'Africa/Dar_es_Salaam', { viewerTz: 'Europe/London' })).toBe('Sat 19 Dec, 19:00 GMT+3 (16:00 your time)');
    expect(venueWhen(at, 'Africa/Dar_es_Salaam', { viewerTz: 'America/New_York' })).toBe('Sat 19 Dec, 19:00 GMT+3 (11:00 your time)');
    expect(venueWhen(at, 'Africa/Dar_es_Salaam', { viewerTz: 'Asia/Tokyo' })).toBe('Sat 19 Dec, 19:00 GMT+3 (Sun 20 Dec, 01:00 your time)');
    expect(venueWhen(at, 'Africa/Dar_es_Salaam', { viewerTz: 'Australia/Sydney' })).toBe('Sat 19 Dec, 19:00 GMT+3 (Sun 20 Dec, 03:00 your time)');
    expect(venueWhen(at, null, { viewerTz: 'Africa/Dar_es_Salaam' })).toBe('Sat 19 Dec, 19:00 GMT+3');
  });
  test('Swahili label and the Explore card formatter use the same rule', () => {
    expect(yourTimeNote(at, 'Africa/Dar_es_Salaam', { viewerTz: 'Europe/London', yourTime: 'saa yako' })).toBe('16:00 saa yako');
    expect(yourTimeNote(at, 'Europe/London', { viewerTz: 'Europe/London' })).toBe('');
    expect(formatWhen(at, 'en-GB', 'Asia/Tokyo')).toMatch(/^Sun 20 Dec, 01:00 GMT\+9/);
  });
  test('across a daylight-saving change the venue keeps its own clock', () => {
    // A London venue at 09:00 local on both sides of 28 Mar 2027, seen from Dar es Salaam.
    expect(venueWhen('2027-03-27T09:00:00Z', 'Europe/London', { viewerTz: 'Africa/Dar_es_Salaam' })).toBe('Sat 27 Mar, 09:00 GMT (12:00 your time)');
    expect(venueWhen('2027-03-28T08:00:00Z', 'Europe/London', { viewerTz: 'Africa/Dar_es_Salaam' })).toBe('Sun 28 Mar, 09:00 BST (11:00 your time)');
  });
});

describe('chat times on the member\'s clock', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  test('a message at UTC midnight is "today" or "yesterday" depending on the zone', () => {
    const iso = '2026-12-20T00:30:00.000Z';
    expect(inboxTime(iso, 'en-GB', now, 'Europe/London')).toBe('00:30');
    expect(inboxTime(iso, 'en-GB', now, 'Africa/Dar_es_Salaam')).toBe('03:30');
    expect(inboxTime(iso, 'en-GB', now, 'Asia/Tokyo')).toBe('09:30');
    expect(inboxTime(iso, 'en-GB', now, 'Australia/Sydney')).toBe('11:30');
    expect(inboxTime(iso, 'en-GB', now, 'America/New_York')).toBe('Sat'); // 19:30 the evening before
    for (const zone of ZONES) expect(bubbleTime(iso, 'en-GB', zone)).toBe(new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone }));
  });
});

describe('day strips on the member\'s calendar', () => {
  test('today is the member\'s local date at UTC midnight and around local midnight', () => {
    const utcMidnight = new Date('2026-12-20T00:00:00Z');
    expect(weekDays(utcMidnight, 'America/New_York').map((d) => d.value)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
    expect(weekDays(utcMidnight, 'Asia/Tokyo')[3]!.value).toBe('2026-12-20');
    for (const zone of ZONES) {
      const days = weekDays(utcMidnight, zone);
      expect(days[3]!.value).toBe(zonedDate(utcMidnight, zone));
      expect(days[3]!.offset).toBe(0);
      // `date` reads back as the same calendar day in UTC (used for the weekday label).
      expect(days.map((d) => d.date.toISOString().slice(0, 10))).toEqual(days.map((d) => d.value));
    }
    // One minute before / after Sydney's local midnight.
    expect(weekDays(new Date('2026-12-20T12:59:00Z'), 'Australia/Sydney')[3]!.value).toBe('2026-12-20');
    expect(weekDays(new Date('2026-12-20T13:01:00Z'), 'Australia/Sydney')[3]!.value).toBe('2026-12-21');
  });
  test('no day is skipped or repeated across a DST change', () => {
    for (const [zone, at] of [['Europe/London', '2027-03-28T12:00:00Z'], ['America/New_York', '2027-03-14T12:00:00Z'], ['Australia/Sydney', '2027-04-04T12:00:00Z']] as const) {
      const values = weekDays(new Date(at), zone).map((d) => d.value);
      for (let i = 1; i < values.length; i++) expect(Date.parse(`${values[i]}T00:00:00Z`) - Date.parse(`${values[i - 1]}T00:00:00Z`)).toBe(86_400_000);
    }
  });
});

describe('host preview equals the sessions the server saves', () => {
  const option = (() => {
    const base = HOST_OPTIONS.find((o) => o.key === 'running')!;
    return { ...base, categoryId: 'cat1', alwaysReviewed: false, fields: [] } as ConfigOption;
  })();
  const forms: Form[] = [
    { ...EMPTY, optionKey: 'running', destination: 'ACTIVITY', title: 'Evening run', description: 'An easy evening run for every level.', countryId: 'tz', meetingPoint: 'Gate', scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [6], startDate: '2027-02-20', startTime: '20:00', repeatUntil: '2027-04-24', customDates: [] },
    { ...EMPTY, optionKey: 'running', destination: 'ACTIVITY', title: 'Early run', description: 'An easy early run for every level.', countryId: 'tz', meetingPoint: 'Gate', scheduleType: 'RECURRING', repeatEvery: 'FORTNIGHTLY', repeatDays: [0, 3], startDate: '2027-03-07', startTime: '00:30', repeatUntil: '', customDates: [] },
    { ...EMPTY, optionKey: 'running', destination: 'ACTIVITY', title: 'Month end', description: 'A run on the last day of long months.', countryId: 'tz', meetingPoint: 'Gate', scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', repeatDays: [], startDate: '2027-01-31', startTime: '07:00', repeatUntil: '2027-12-31', customDates: [] },
    { ...EMPTY, optionKey: 'running', destination: 'ACTIVITY', title: 'Picked days', description: 'A run on a few picked days only.', countryId: 'tz', meetingPoint: 'Gate', scheduleType: 'RECURRING', repeatEvery: 'CUSTOM', repeatDays: [], startDate: '2027-03-14', startTime: '02:30', repeatUntil: '', customDates: ['2027-04-04', '2027-03-14', '2027-03-28'] },
  ];
  for (const zone of ZONES) {
    test(zone, () => {
      for (const f of forms) {
        // Exactly what the phone sends, run through the server's rule (sessionDates = recurringStarts, 60 / 183 days).
        const body = publishBody(f, option, zone, null).schedule as { startsAt: string; repeatEvery?: string; repeatDays?: number[]; repeatUntil?: string; customDates?: string[] };
        const server = recurringStarts({ startsAt: body.startsAt, timeZone: zone, repeatEvery: body.repeatEvery, repeatDays: body.repeatDays, repeatUntil: body.repeatUntil || undefined, customDates: body.customDates, maxSessions: 60, horizonDays: 183 });
        expect(server.length).toBeGreaterThan(0);
        expect(sessionPreview(f, zone)).toEqual(server.map((d) => zonedDate(d, zone)));
      }
    });
  }
  test('weekly Saturday 20:00 in New York stays on Saturdays across the DST change', () => {
    expect(sessionPreview(forms[0]!, 'America/New_York').slice(2, 6)).toEqual(['2027-03-06', '2027-03-13', '2027-03-20', '2027-03-27']);
  });
});
