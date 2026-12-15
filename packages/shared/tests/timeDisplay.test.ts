import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  formatWhen,
  localDayStrip,
  previewSessionDates,
  recurrenceFromForm,
  recurringStarts,
  venueZoneOf,
  viewerTimeNote,
  zonedDate,
} from '../src/time';

/** Phase 4: display helpers shared by the website, Android and push texts. */
const DAR = 'Africa/Dar_es_Salaam';
const LON = 'Europe/London';
const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';
const SYD = 'Australia/Sydney';
const ZONES = [DAR, LON, NY, TOKYO, SYD];

describe('viewerTimeNote', () => {
  const at = new Date('2026-12-19T16:00:00Z'); // 19:00 Dar
  test('the member\'s own clock, only when it differs from the venue\'s', () => {
    assert.equal(viewerTimeNote(at, DAR, LON), '16:00 your time');
    assert.equal(viewerTimeNote(at, DAR, DAR), '');
    assert.equal(viewerTimeNote(at, DAR, 'Africa/Nairobi'), '', 'same clock, different zone id');
    assert.equal(viewerTimeNote(at, DAR, null), '');
    assert.equal(viewerTimeNote(at, null, LON), '');
    assert.equal(viewerTimeNote(at, DAR, 'Not/AZone'), '');
  });
  test('repeats the day when it is another date for the member (local and UTC midnight)', () => {
    assert.equal(viewerTimeNote(at, DAR, TOKYO), 'Sun 20 Dec, 01:00 your time');
    assert.equal(viewerTimeNote(new Date('2026-12-20T00:30:00Z'), LON, NY), 'Sat 19 Dec, 19:30 your time');
    assert.equal(viewerTimeNote(new Date('2026-12-19T13:30:00Z'), SYD, LON), 'Sat 19 Dec, 13:30 your time');
  });
  test('date-only styles speak up only when the day differs', () => {
    assert.equal(viewerTimeNote(at, DAR, LON, { dateOnly: 'weekday' }), '');
    assert.equal(viewerTimeNote(at, DAR, TOKYO, { dateOnly: 'weekday' }), 'Sun 20 Dec your time');
  });
  test('across daylight-saving changes the note follows each zone\'s own clock', () => {
    // 28 Mar 2027 London springs forward at 01:00 UTC; Dar never changes.
    assert.equal(viewerTimeNote(new Date('2027-03-28T00:30:00Z'), DAR, LON), '00:30 your time');
    assert.equal(viewerTimeNote(new Date('2027-03-28T01:30:00Z'), DAR, LON), '02:30 your time');
    // 14 Mar 2027 New York springs forward.
    assert.equal(viewerTimeNote(new Date('2027-03-14T12:00:00Z'), LON, NY), '08:00 your time');
    assert.equal(viewerTimeNote(new Date('2027-03-13T12:00:00Z'), LON, NY), '07:00 your time');
  });
  test('formatWhen uses the same note', () => {
    assert.equal(formatWhen(at, { venueTz: DAR, viewerTz: LON }), 'Sat 19 Dec, 19:00 GMT+3 (16:00 your time)');
    assert.equal(formatWhen(at, { venueTz: DAR, viewerTz: TOKYO }), 'Sat 19 Dec, 19:00 GMT+3 (Sun 20 Dec, 01:00 your time)');
    assert.equal(formatWhen(at, { venueTz: DAR, viewerTz: DAR }), 'Sat 19 Dec, 19:00 GMT+3');
  });
});

describe('venueZoneOf', () => {
  test('own → city → country (UTC = unknown) → Dar es Salaam', () => {
    assert.equal(venueZoneOf({ timezone: TOKYO, city: { timezone: LON }, country: { timezone: NY } }), TOKYO);
    assert.equal(venueZoneOf({ city: { timezone: LON }, country: { timezone: NY } }), LON);
    assert.equal(venueZoneOf({ city: { timezone: null }, country: { timezone: NY } }), NY);
    assert.equal(venueZoneOf({ country: { timezone: 'UTC' } }), DAR);
    assert.equal(venueZoneOf({ timeZone: SYD }), SYD);
    assert.equal(venueZoneOf({ timezone: 'EAT' }), DAR, 'abbreviations are not zones');
    assert.equal(venueZoneOf(null), DAR);
  });
});

describe('localDayStrip', () => {
  test('today is the member\'s local date, in every zone, at UTC midnight and local midnight', () => {
    const utcMidnight = new Date('2026-12-20T00:00:00Z');
    assert.deepEqual(localDayStrip(NY, -1, 3, utcMidnight), ['2026-12-18', '2026-12-19', '2026-12-20']);
    assert.deepEqual(localDayStrip(TOKYO, -1, 3, utcMidnight), ['2026-12-19', '2026-12-20', '2026-12-21']);
    for (const zone of ZONES) {
      const strip = localDayStrip(zone, -2, 7, utcMidnight);
      assert.equal(strip.length, 7);
      assert.equal(strip[2], zonedDate(utcMidnight, zone), zone);
    }
  });
  test('never skips or repeats a day across a DST change', () => {
    for (const [zone, at] of [[LON, '2027-03-27T12:00:00Z'], [NY, '2027-03-13T12:00:00Z'], [SYD, '2027-04-03T12:00:00Z'], [LON, '2027-10-30T23:30:00Z']] as const) {
      const strip = localDayStrip(zone, -3, 8, new Date(at));
      for (let i = 1; i < strip.length; i++) assert.equal(Date.parse(`${strip[i]}T00:00:00Z`) - Date.parse(`${strip[i - 1]}T00:00:00Z`), 86_400_000, `${zone} ${strip.join(',')}`);
    }
  });
});

describe('previewSessionDates (host previews) equals the server\'s recurringStarts', () => {
  const forms = [
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [6], startDate: '2027-02-20', startTime: '20:00', repeatUntil: '2027-04-24', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [0, 3], startDate: '2027-03-01', startTime: '00:30', repeatUntil: '', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'FORTNIGHTLY', repeatDays: [1, 5], startDate: '2027-03-08', startTime: '23:30', repeatUntil: '2027-05-30', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', repeatDays: [], startDate: '2027-01-31', startTime: '18:30', repeatUntil: '2027-12-31', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [0], startDate: '2027-03-28', startTime: '01:30', repeatUntil: '2027-04-30', customDates: [] },
    { scheduleType: 'RECURRING', repeatEvery: 'CUSTOM', repeatDays: [], startDate: '2027-03-14', startTime: '02:30', repeatUntil: '', customDates: ['2027-03-28', '2027-03-14', '2027-04-04'] },
  ];
  for (const zone of ZONES) {
    test(zone, () => {
      for (const form of forms) {
        const input = recurrenceFromForm(form, zone)!;
        const server = recurringStarts({ ...input, maxSessions: 60, horizonDays: 183 }).map((d) => zonedDate(d, zone));
        assert.deepEqual(previewSessionDates(form, zone), server, `${form.repeatEvery} ${form.startDate}`);
        assert.ok(server.length > 0, `${form.repeatEvery} has sessions`);
      }
    });
  }
  test('weekly Saturday 20:00 in New York stays Saturday across DST; monthly 31st skips', () => {
    assert.deepEqual(previewSessionDates(forms[0], NY).slice(2, 6), ['2027-03-06', '2027-03-13', '2027-03-20', '2027-03-27']);
    assert.deepEqual(previewSessionDates(forms[3], LON), ['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31'], '183-day horizon ends 2 Aug');
    assert.deepEqual(previewSessionDates({ ...forms[0], scheduleType: 'ONE_TIME' }, NY), []);
    assert.deepEqual(previewSessionDates({ ...forms[0], startDate: '' }, NY), []);
  });
});
