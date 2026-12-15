import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DEFAULT_TIMEZONE,
  formatInZone,
  isValidTimeZone,
  localToUtc,
  utcToLocalInput,
  weekendWindow,
  zoneLabel,
  zoneOffsetMinutes,
} from '../src/time';

/**
 * Phase 0 safety net for the EXISTING helpers in src/time.ts.
 *
 * These tests pin today's behaviour in the five zones members use most
 * (Tanzania, UK, US East, Japan, Australia East), around the 2026
 * daylight-saving changes, midnight, repeated hours and skipped hours.
 *
 * Where today's behaviour is wrong it is NOT changed here. Each such case has
 * two tests:
 *   - "current behaviour (KNOWN ISSUE …)": passes, and pins what the code does
 *     today so any change is deliberate;
 *   - a `todo` test asserting the desired behaviour: it runs, is reported as
 *     a todo, and does not fail the suite.
 *
 * 2026 transitions used (UTC instants):
 *   Europe/London     BST starts 29 Mar 01:00Z (01:00→02:00), ends 25 Oct 01:00Z (02:00→01:00)
 *   America/New_York  EDT starts  8 Mar 07:00Z (02:00→03:00), ends  1 Nov 06:00Z (02:00→01:00)
 *   Australia/Sydney  AEDT ends    4 Apr 16:00Z (5 Apr 03:00→02:00), starts 3 Oct 16:00Z (4 Oct 02:00→03:00)
 *   Africa/Dar_es_Salaam and Asia/Tokyo: no daylight saving (+03:00, +09:00).
 */

const DAR = 'Africa/Dar_es_Salaam';
const LON = 'Europe/London';
const NY = 'America/New_York';
const TYO = 'Asia/Tokyo';
const SYD = 'Australia/Sydney';
const ZONES = [DAR, LON, NY, TYO, SYD] as const;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const at = (s: string) => new Date(s);

describe('isValidTimeZone', () => {
  test('accepts the five member zones, UTC and the default', () => {
    for (const z of [...ZONES, 'UTC', DEFAULT_TIMEZONE]) assert.equal(isValidTimeZone(z), true, z);
    assert.equal(DEFAULT_TIMEZONE, 'Africa/Dar_es_Salaam');
  });

  test('rejects empty, null, undefined and made-up names', () => {
    for (const z of ['', null, undefined, 'Mars/Olympus', 'Africa/Atlantis', 'not a zone']) {
      assert.equal(isValidTimeZone(z), false, String(z));
    }
  });

  test('current behaviour (KNOWN ISSUE): accepts whatever Intl accepts, including non-IANA spellings', () => {
    // Node 22 / V8 accept lower case, legacy links, abbreviations and raw
    // offsets. Hermes may not accept the same set. A server that stores what
    // this accepts could store "+03:00" (a fixed offset, against the
    // architecture rules) or "eat". Phase 1 adds resolveTimeZone, which
    // normalises and rejects these; isValidTimeZone itself is unchanged.
    for (const z of ['africa/dar_es_salaam', 'utc', 'US/Eastern', 'EAT', '+03:00']) {
      assert.equal(isValidTimeZone(z), true, z);
    }
  });
});

describe('zoneOffsetMinutes', () => {
  test('fixed zones never move', () => {
    for (const s of ['2026-01-15T12:00:00Z', '2026-07-15T12:00:00Z', '2026-03-29T01:00:00Z', '2026-11-01T06:00:00Z']) {
      assert.equal(zoneOffsetMinutes(at(s), DAR), 180, s);
      assert.equal(zoneOffsetMinutes(at(s), TYO), 540, s);
    }
  });

  test('London: GMT in winter, BST from 29 Mar 01:00Z to 25 Oct 01:00Z', () => {
    assert.equal(zoneOffsetMinutes(at('2026-03-29T00:59:59Z'), LON), 0);
    assert.equal(zoneOffsetMinutes(at('2026-03-29T01:00:00Z'), LON), 60);
    assert.equal(zoneOffsetMinutes(at('2026-10-25T00:59:59Z'), LON), 60);
    assert.equal(zoneOffsetMinutes(at('2026-10-25T01:00:00Z'), LON), 0);
  });

  test('New York: EST −5 h, EDT −4 h from 8 Mar 07:00Z to 1 Nov 06:00Z', () => {
    assert.equal(zoneOffsetMinutes(at('2026-03-08T06:59:59Z'), NY), -300);
    assert.equal(zoneOffsetMinutes(at('2026-03-08T07:00:00Z'), NY), -240);
    assert.equal(zoneOffsetMinutes(at('2026-11-01T05:59:59Z'), NY), -240);
    assert.equal(zoneOffsetMinutes(at('2026-11-01T06:00:00Z'), NY), -300);
  });

  test('Sydney (southern hemisphere): AEDT +11 until 4 Apr 16:00Z, AEST +10 until 3 Oct 16:00Z', () => {
    assert.equal(zoneOffsetMinutes(at('2026-04-04T15:59:59Z'), SYD), 660);
    assert.equal(zoneOffsetMinutes(at('2026-04-04T16:00:00Z'), SYD), 600);
    assert.equal(zoneOffsetMinutes(at('2026-10-03T15:59:59Z'), SYD), 600);
    assert.equal(zoneOffsetMinutes(at('2026-10-03T16:00:00Z'), SYD), 660);
  });

  test('sub-second instants are not rounded into the next minute', () => {
    assert.equal(zoneOffsetMinutes(at('2026-03-29T00:59:59.999Z'), LON), 0);
  });
});

describe('localToUtc', () => {
  test('ordinary wall-clock times in every zone', () => {
    const cases: Array<[string, string, string]> = [
      ['2026-12-15T09:00', DAR, '2026-12-15T06:00:00.000Z'],
      ['2026-12-15T09:00', LON, '2026-12-15T09:00:00.000Z'],
      ['2026-07-15T09:00', LON, '2026-07-15T08:00:00.000Z'],
      ['2026-12-15T09:00', NY, '2026-12-15T14:00:00.000Z'],
      ['2026-07-15T09:00', NY, '2026-07-15T13:00:00.000Z'],
      ['2026-12-15T09:00', TYO, '2026-12-15T00:00:00.000Z'],
      ['2026-12-15T09:00', SYD, '2026-12-14T22:00:00.000Z'],
      ['2026-07-15T09:00', SYD, '2026-07-14T23:00:00.000Z'],
    ];
    for (const [local, zone, want] of cases) assert.equal(iso(localToUtc(local, zone)), want, `${local} ${zone}`);
  });

  test('midnight: a bare date means 00:00 local, which is the previous UTC day east of UTC', () => {
    assert.equal(iso(localToUtc('2026-12-15', DAR)), '2026-12-14T21:00:00.000Z');
    assert.equal(iso(localToUtc('2026-12-15T00:00', TYO)), '2026-12-14T15:00:00.000Z');
    assert.equal(iso(localToUtc('2026-12-15', SYD)), '2026-12-14T13:00:00.000Z');
    assert.equal(iso(localToUtc('2026-12-15', LON)), '2026-12-15T00:00:00.000Z');
    assert.equal(iso(localToUtc('2026-12-15', NY)), '2026-12-15T05:00:00.000Z');
    // 23:59:59 the night before is one second earlier.
    assert.equal(iso(localToUtc('2026-12-14T23:59:59', DAR)), '2026-12-14T20:59:59.000Z');
  });

  test('accepts a space separator and seconds; rejects non-dates', () => {
    assert.equal(iso(localToUtc('2026-12-15 07:30:15', DAR)), '2026-12-15T04:30:15.000Z');
    assert.equal(iso(localToUtc('  2026-12-15T07:30  ', DAR)), '2026-12-15T04:30:00.000Z');
    for (const bad of ['', 'tomorrow', '15/12/2026', '2026-12-15T7:30', '2026-12-15T07:30Z', '2026-12-15T07:30+03:00']) {
      assert.equal(localToUtc(bad, DAR), null, bad);
    }
  });

  test('the instants either side of each 2026 transition are exact', () => {
    // Times that exist exactly once.
    assert.equal(iso(localToUtc('2026-03-29T00:59', LON)), '2026-03-29T00:59:00.000Z');
    assert.equal(iso(localToUtc('2026-03-29T02:00', LON)), '2026-03-29T01:00:00.000Z');
    assert.equal(iso(localToUtc('2026-03-08T01:59', NY)), '2026-03-08T06:59:00.000Z');
    assert.equal(iso(localToUtc('2026-03-08T03:00', NY)), '2026-03-08T07:00:00.000Z');
    assert.equal(iso(localToUtc('2026-10-04T01:59', SYD)), '2026-10-03T15:59:00.000Z');
    assert.equal(iso(localToUtc('2026-10-04T03:00', SYD)), '2026-10-03T16:00:00.000Z');
    assert.equal(iso(localToUtc('2026-10-25T02:00', LON)), '2026-10-25T02:00:00.000Z');
    assert.equal(iso(localToUtc('2026-11-01T02:00', NY)), '2026-11-01T07:00:00.000Z');
    assert.equal(iso(localToUtc('2026-04-05T03:00', SYD)), '2026-04-04T17:00:00.000Z');
  });

  test('round trip with utcToLocalInput for every quarter hour across each transition day', () => {
    // Every instant has exactly one wall-clock reading; converting that
    // reading back must give an instant with the same reading.
    const days: Array<[string, string]> = [
      [LON, '2026-03-29'], [LON, '2026-10-25'], [NY, '2026-03-08'], [NY, '2026-11-01'],
      [SYD, '2026-04-05'], [SYD, '2026-10-04'], [DAR, '2026-12-15'], [TYO, '2026-12-15'],
    ];
    for (const [zone, day] of days) {
      const start = Date.parse(`${day}T00:00:00Z`) - 86_400_000;
      for (let t = start; t < start + 3 * 86_400_000; t += 15 * 60_000) {
        const local = utcToLocalInput(new Date(t), zone);
        const back = localToUtc(local, zone)!;
        assert.equal(utcToLocalInput(back, zone), local, `${zone} ${new Date(t).toISOString()}`);
      }
    }
  });

  describe('skipped (nonexistent) local times on spring-forward days', () => {
    test('London 29 Mar 01:30 and Sydney 4 Oct 02:30 move forward by the gap, as the doc comment says', () => {
      // 01:30 does not exist in London; 01:30Z reads 02:30 BST.
      assert.equal(iso(localToUtc('2026-03-29T01:30', LON)), '2026-03-29T01:30:00.000Z');
      assert.equal(utcToLocalInput(localToUtc('2026-03-29T01:30', LON), LON), '2026-03-29T02:30');
      // 02:30 does not exist in Sydney; 16:30Z reads 03:30 AEDT.
      assert.equal(iso(localToUtc('2026-10-04T02:30', SYD)), '2026-10-03T16:30:00.000Z');
      assert.equal(utcToLocalInput(localToUtc('2026-10-04T02:30', SYD), SYD), '2026-10-04T03:30');
    });

    test('current behaviour (KNOWN ISSUE): New York 8 Mar 02:30 moves BACKWARD to 01:30 EST', () => {
      // For zones west of UTC the two-pass estimate lands on the earlier side
      // of the gap: 06:30Z = 01:30 EST, an hour before the clocks change.
      assert.equal(iso(localToUtc('2026-03-08T02:30', NY)), '2026-03-08T06:30:00.000Z');
      assert.equal(utcToLocalInput(localToUtc('2026-03-08T02:30', NY), NY), '2026-03-08T01:30');
    });

    test('New York 8 Mar 02:30 should move forward to 03:30 EDT, like London and Sydney', {
      todo: 'localToUtc resolves gaps backward west of UTC; Phase 1 helpers use a consistent resolver, localToUtc unchanged',
    }, () => {
      assert.equal(iso(localToUtc('2026-03-08T02:30', NY)), '2026-03-08T07:30:00.000Z');
    });
  });

  describe('repeated local times on fall-back days', () => {
    test('current behaviour (KNOWN ISSUE): the occurrence chosen depends on the side of UTC', () => {
      // London 25 Oct 01:30 happens at 00:30Z (BST) and 01:30Z (GMT): the LATER one is returned.
      assert.equal(iso(localToUtc('2026-10-25T01:30', LON)), '2026-10-25T01:30:00.000Z');
      // Sydney 5 Apr 02:30 happens at 15:30Z (AEDT) and 16:30Z (AEST): the LATER one.
      assert.equal(iso(localToUtc('2026-04-05T02:30', SYD)), '2026-04-04T16:30:00.000Z');
      // New York 1 Nov 01:30 happens at 05:30Z (EDT) and 06:30Z (EST): the EARLIER one.
      assert.equal(iso(localToUtc('2026-11-01T01:30', NY)), '2026-11-01T05:30:00.000Z');
    });

    test('a repeated time should resolve to the same occurrence in every zone (earlier, as Temporal "compatible" does)', {
      todo: 'London and Sydney pick the later occurrence, New York the earlier; localToUtc unchanged in Phase 0/1',
    }, () => {
      assert.equal(iso(localToUtc('2026-10-25T01:30', LON)), '2026-10-25T00:30:00.000Z');
      assert.equal(iso(localToUtc('2026-04-05T02:30', SYD)), '2026-04-04T15:30:00.000Z');
      assert.equal(iso(localToUtc('2026-11-01T01:30', NY)), '2026-11-01T05:30:00.000Z');
    });
  });

  test('current behaviour (KNOWN ISSUE): impossible calendar values roll over instead of returning null', () => {
    // The doc comment says "Returns null for anything that is not a real date".
    assert.equal(iso(localToUtc('2026-02-31', 'UTC')), '2026-03-03T00:00:00.000Z');
    assert.equal(iso(localToUtc('2026-13-01', 'UTC')), '2027-01-01T00:00:00.000Z');
    assert.equal(iso(localToUtc('2026-01-01T25:00', 'UTC')), '2026-01-02T01:00:00.000Z');
  });

  test('impossible calendar values should return null', {
    todo: 'localToUtc accepts 31 Feb, month 13 and hour 25; Phase 1 adds isPlainDate for strict validation',
  }, () => {
    assert.equal(localToUtc('2026-02-31', 'UTC'), null);
    assert.equal(localToUtc('2026-13-01', 'UTC'), null);
    assert.equal(localToUtc('2026-01-01T25:00', 'UTC'), null);
  });

  test('an unknown zone silently falls back to UTC (not to DEFAULT_TIMEZONE)', () => {
    assert.equal(iso(localToUtc('2026-12-15T09:00', 'Bogus/Zone')), '2026-12-15T09:00:00.000Z');
  });
});

describe('utcToLocalInput', () => {
  test('the same instant reads differently in each zone, including across midnight', () => {
    const instant = '2026-12-14T22:30:00Z';
    assert.equal(utcToLocalInput(instant, DAR), '2026-12-15T01:30');
    assert.equal(utcToLocalInput(instant, LON), '2026-12-14T22:30');
    assert.equal(utcToLocalInput(instant, NY), '2026-12-14T17:30');
    assert.equal(utcToLocalInput(instant, TYO), '2026-12-15T07:30');
    assert.equal(utcToLocalInput(instant, SYD), '2026-12-15T09:30');
  });

  test('clock readings jump at spring-forward and repeat at fall-back', () => {
    assert.equal(utcToLocalInput('2026-03-29T00:59:00Z', LON), '2026-03-29T00:59');
    assert.equal(utcToLocalInput('2026-03-29T01:00:00Z', LON), '2026-03-29T02:00');
    assert.equal(utcToLocalInput('2026-10-25T00:30:00Z', LON), '2026-10-25T01:30');
    assert.equal(utcToLocalInput('2026-10-25T01:30:00Z', LON), '2026-10-25T01:30');
    assert.equal(utcToLocalInput('2026-11-01T05:30:00Z', NY), '2026-11-01T01:30');
    assert.equal(utcToLocalInput('2026-11-01T06:30:00Z', NY), '2026-11-01T01:30');
    assert.equal(utcToLocalInput('2026-04-04T15:30:00Z', SYD), '2026-04-05T02:30');
    assert.equal(utcToLocalInput('2026-04-04T16:30:00Z', SYD), '2026-04-05T02:30');
    assert.equal(utcToLocalInput('2026-10-03T15:59:00Z', SYD), '2026-10-04T01:59');
    assert.equal(utcToLocalInput('2026-10-03T16:00:00Z', SYD), '2026-10-04T03:00');
  });

  test('empty for nothing or garbage; seconds are dropped; unknown zone reads as UTC', () => {
    assert.equal(utcToLocalInput(null, DAR), '');
    assert.equal(utcToLocalInput(undefined, DAR), '');
    assert.equal(utcToLocalInput('', DAR), '');
    assert.equal(utcToLocalInput('not a date', DAR), '');
    assert.equal(utcToLocalInput(new Date('2026-12-15T06:00:59.999Z'), DAR), '2026-12-15T09:00');
    assert.equal(utcToLocalInput('2026-12-15T06:00:00Z', 'Bogus/Zone'), '2026-12-15T06:00');
  });
});

describe('zoneLabel', () => {
  test('short labels as Node ICU produces them in en-GB (GMT±n where there is no common abbreviation)', () => {
    // Note: the doc comment promises "EAT"; ICU's en-GB data gives "GMT+3".
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), DAR), 'GMT+3');
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), LON), 'GMT');
    assert.equal(zoneLabel(at('2026-07-15T12:00:00Z'), LON), 'BST');
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), NY), 'GMT-5');
    assert.equal(zoneLabel(at('2026-07-15T12:00:00Z'), NY), 'GMT-4');
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), TYO), 'GMT+9');
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), SYD), 'GMT+11');
    assert.equal(zoneLabel(at('2026-07-15T12:00:00Z'), SYD), 'GMT+10');
  });

  test('the label changes exactly at the transition instant', () => {
    assert.equal(zoneLabel(at('2026-03-29T00:59:59Z'), LON), 'GMT');
    assert.equal(zoneLabel(at('2026-03-29T01:00:00Z'), LON), 'BST');
    assert.equal(zoneLabel(at('2026-11-01T05:59:59Z'), NY), 'GMT-4');
    assert.equal(zoneLabel(at('2026-11-01T06:00:00Z'), NY), 'GMT-5');
  });

  test('an unknown zone is returned as its own label rather than throwing', () => {
    assert.equal(zoneLabel(at('2026-12-15T12:00:00Z'), 'Bogus/Zone'), 'Bogus/Zone');
  });
});

describe('formatInZone', () => {
  const instant = '2026-12-14T22:30:00Z';

  test('every style in every zone, across the local midnight', () => {
    const want: Record<string, Record<string, string>> = {
      [DAR]: { datetime: 'Tue 15 Dec, 01:30', date: '15 Dec 2026', time: '01:30', weekday: 'Tue 15 Dec', full: 'Tuesday, 15 December 2026 at 01:30' },
      [LON]: { datetime: 'Mon 14 Dec, 22:30', date: '14 Dec 2026', time: '22:30', weekday: 'Mon 14 Dec', full: 'Monday, 14 December 2026 at 22:30' },
      [NY]: { datetime: 'Mon 14 Dec, 17:30', date: '14 Dec 2026', time: '17:30', weekday: 'Mon 14 Dec', full: 'Monday, 14 December 2026 at 17:30' },
      [TYO]: { datetime: 'Tue 15 Dec, 07:30', date: '15 Dec 2026', time: '07:30', weekday: 'Tue 15 Dec', full: 'Tuesday, 15 December 2026 at 07:30' },
      [SYD]: { datetime: 'Tue 15 Dec, 09:30', date: '15 Dec 2026', time: '09:30', weekday: 'Tue 15 Dec', full: 'Tuesday, 15 December 2026 at 09:30' },
    };
    for (const zone of ZONES) {
      for (const style of ['datetime', 'date', 'time', 'weekday', 'full'] as const) {
        assert.equal(formatInZone(instant, zone, style), want[zone]![style], `${zone} ${style}`);
      }
      assert.equal(formatInZone(new Date(instant), zone), want[zone]!.datetime, `${zone} Date input`);
    }
  });

  test('midnight is 00:00 (h23), never 24:00', () => {
    assert.equal(formatInZone('2026-12-14T21:00:00Z', DAR, 'time'), '00:00');
    assert.equal(formatInZone('2026-12-14T15:00:00Z', TYO, 'datetime'), 'Tue 15 Dec, 00:00');
  });

  test('daylight saving: the same UTC hour shows different local hours either side', () => {
    assert.equal(formatInZone('2026-03-08T06:30:00Z', NY, 'time'), '01:30');
    assert.equal(formatInZone('2026-03-08T07:30:00Z', NY, 'time'), '03:30');
    assert.equal(formatInZone('2026-10-03T15:30:00Z', SYD, 'datetime'), 'Sun 4 Oct, 01:30');
    assert.equal(formatInZone('2026-10-03T16:30:00Z', SYD, 'datetime'), 'Sun 4 Oct, 03:30');
  });

  test('garbage input is empty; an unknown zone formats in UTC', () => {
    assert.equal(formatInZone('not a date', DAR), '');
    assert.equal(formatInZone('2026-12-14T22:30:00Z', 'Bogus/Zone'), 'Mon 14 Dec, 22:30');
  });
});

describe('weekendWindow', () => {
  test('midweek: the coming Friday 17:00 to Sunday 23:59:59 local, in every zone', () => {
    const now = at('2026-12-16T12:00:00Z'); // Wednesday everywhere
    const want: Record<string, [string, string]> = {
      [DAR]: ['2026-12-18T14:00:00.000Z', '2026-12-20T20:59:59.000Z'],
      [LON]: ['2026-12-18T17:00:00.000Z', '2026-12-20T23:59:59.000Z'],
      [NY]: ['2026-12-18T22:00:00.000Z', '2026-12-21T04:59:59.000Z'],
      [TYO]: ['2026-12-18T08:00:00.000Z', '2026-12-20T14:59:59.000Z'],
      [SYD]: ['2026-12-18T06:00:00.000Z', '2026-12-20T12:59:59.000Z'],
    };
    for (const zone of ZONES) {
      const w = weekendWindow(zone, now);
      assert.deepEqual([w.start.toISOString(), w.end.toISOString()], want[zone], zone);
    }
  });

  test('during the weekend the window starts now', () => {
    const now = at('2026-12-19T12:00:00Z'); // Saturday everywhere
    for (const zone of ZONES) assert.equal(weekendWindow(zone, now).start.toISOString(), now.toISOString(), zone);
  });

  test('the local weekday decides: Sunday 23:00Z is already Monday in Dar, Tokyo and Sydney', () => {
    const now = at('2026-12-20T23:00:00Z');
    assert.equal(weekendWindow(DAR, now).start.toISOString(), '2026-12-25T14:00:00.000Z');
    assert.equal(weekendWindow(TYO, now).start.toISOString(), '2026-12-25T08:00:00.000Z');
    assert.equal(weekendWindow(SYD, now).start.toISOString(), '2026-12-25T06:00:00.000Z');
    assert.equal(weekendWindow(LON, now).start.toISOString(), now.toISOString());
    assert.equal(weekendWindow(NY, now).start.toISOString(), now.toISOString());
  });

  test('weekends that contain a daylight-saving change keep local 17:00 and 23:59:59', () => {
    // London: Fri 23 Oct (BST) to Sun 25 Oct (GMT).
    const lon = weekendWindow(LON, at('2026-10-21T12:00:00Z'));
    assert.equal(lon.start.toISOString(), '2026-10-23T16:00:00.000Z');
    assert.equal(lon.end.toISOString(), '2026-10-25T23:59:59.000Z');
    // New York: Fri 6 Mar (EST) to Sun 8 Mar (EDT).
    const ny = weekendWindow(NY, at('2026-03-04T12:00:00Z'));
    assert.equal(ny.start.toISOString(), '2026-03-06T22:00:00.000Z');
    assert.equal(ny.end.toISOString(), '2026-03-09T03:59:59.000Z');
    // Sydney: Fri 2 Oct (AEST) to Sun 4 Oct (AEDT).
    const syd = weekendWindow(SYD, at('2026-09-30T12:00:00Z'));
    assert.equal(syd.start.toISOString(), '2026-10-02T07:00:00.000Z');
    assert.equal(syd.end.toISOString(), '2026-10-04T12:59:59.000Z');
  });

  test('current behaviour (KNOWN ISSUE): in the last second of Sunday the window returned is already over', () => {
    // Sunday 23:59:59.5 in Tokyo. `end` is inclusive at 23:59:59.000 rather
    // than the exclusive start of Monday, so `now` is past it and the
    // finished weekend is returned (end < now).
    const now = at('2026-12-13T14:59:59.500Z');
    const w = weekendWindow(TYO, now);
    assert.equal(w.start.toISOString(), '2026-12-11T08:00:00.000Z');
    assert.equal(w.end.toISOString(), '2026-12-13T14:59:59.000Z');
    assert.ok(w.end < now);
  });

  test('the window should never end before now', {
    todo: 'weekendWindow uses an inclusive 23:59:59 end; a half-open end (next Monday 00:00) would fix the last second',
  }, () => {
    const now = at('2026-12-13T14:59:59.500Z');
    assert.ok(weekendWindow(TYO, now).end >= now);
  });

  test('an unknown zone uses UTC', () => {
    const w = weekendWindow('Bogus/Zone', at('2026-12-16T12:00:00Z'));
    assert.equal(w.start.toISOString(), '2026-12-18T17:00:00.000Z');
  });
});
