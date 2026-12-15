import { formatWhen, previewSessionDates, zonedDate } from '@enhakkore/shared';
import { venueText } from '../../web/src/lib/venueTime';
import { venueWhen } from '../src/core/timeZone';
import { sessionPreview, EMPTY, type Form } from '../src/features/host/form';

/**
 * Phase 6: Android and the website print the same venue time for the same
 * event, because both go through the shared helper. The website's own helper
 * (apps/web/src/lib/venueTime.ts) is loaded here next to the app's.
 */
const ZONES = ['Africa/Dar_es_Salaam', 'Africa/Lagos', 'Europe/London', 'America/New_York', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Auckland', 'Asia/Kathmandu', 'Pacific/Chatham'];
const INSTANTS = ['2026-12-19T16:00:00Z', '2027-03-14T06:59:00Z', '2027-03-28T01:00:00Z', '2027-04-04T13:30:00Z', '2027-07-01T16:00:00Z', '2027-09-25T14:00:00Z', '2027-11-07T05:30:00Z', '2027-12-31T23:59:00Z'];

describe('the same event reads the same on Android and the website', () => {
  test.each(ZONES)('%s', (zone) => {
    for (const at of INSTANTS) {
      for (const style of ['datetime', 'time', 'date', 'weekday', 'full'] as const) {
        const web = venueText(at, zone, style);
        expect(venueWhen(at, zone, { style, viewerTz: zone })).toBe(web);
        expect(web).toBe(formatWhen(at, { venueTz: zone, style }));
      }
    }
  });

  test('no zone on the record: both fall back to Dar es Salaam, labelled', () => {
    expect(venueWhen('2026-12-19T16:00:00Z', null, { viewerTz: 'Africa/Dar_es_Salaam' })).toBe(venueText('2026-12-19T16:00:00Z', null));
    expect(venueText('2026-12-19T16:00:00Z', null)).toBe('Sat 19 Dec, 19:00 GMT+3');
  });

  test('the app\'s host preview is the shared preview in every zone', () => {
    const forms: Partial<Form>[] = [
      { scheduleType: 'RECURRING', repeatEvery: 'WEEKLY', repeatDays: [0, 3], startDate: '2027-03-10', startTime: '02:30', repeatUntil: '2027-05-01' },
      { scheduleType: 'RECURRING', repeatEvery: 'FORTNIGHTLY', repeatDays: [6], startDate: '2027-09-18', startTime: '23:30', repeatUntil: '' },
      { scheduleType: 'RECURRING', repeatEvery: 'MONTHLY', repeatDays: [], startDate: '2028-01-29', startTime: '07:00', repeatUntil: '' },
    ];
    for (const zone of ZONES) {
      for (const f of forms) {
        const form = { ...EMPTY, ...f } as Form;
        const app = sessionPreview(form, zone);
        expect(app).toEqual(previewSessionDates(form, zone));
        expect(app.length).toBeGreaterThan(0);
        for (const day of app) expect(day).toBe(zonedDate(`${day}T12:00:00Z`, 'UTC'));
      }
    }
  });
});
