import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  addLocalDays,
  dayStartIn,
  DEFAULT_TIMEZONE,
  deviceTimeZone,
  formatWhen,
  isPlainDate,
  isValidTimeZone,
  localToUtc,
  localWeekday,
  nextDayStartIn,
  resolveTimeZone,
  TIME_ZONES,
  utcToLocalInput,
  isOnLocalDay,
  recurringStarts,
  utcDaysOverlapping,
  wallClockToUtc,
  zonedDate,
} from '../src/time';

/**
 * Phase 1: local-day helpers, zone resolution, display and the zone list.
 * Five member zones plus a few zones whose midnight itself is skipped or
 * repeated by daylight saving (Santiago, Havana, Beirut), a 30-minute DST
 * (Lord Howe) and a skipped calendar day (Samoa, 30 Dec 2011).
 */

const DAR = 'Africa/Dar_es_Salaam';
const LON = 'Europe/London';
const NY = 'America/New_York';
const TYO = 'Asia/Tokyo';
const SYD = 'Australia/Sydney';
const ZONES = [DAR, LON, NY, TYO, SYD] as const;
const HOUR = 3_600_000;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const hours = (date: string, zone: string) => (nextDayStartIn(date, zone).getTime() - dayStartIn(date, zone).getTime()) / HOUR;

describe('isPlainDate', () => {
  test('real calendar dates only', () => {
    for (const ok of ['2026-12-15', '2028-02-29', '2026-01-31', '2026-04-30', '0999-01-01']) assert.equal(isPlainDate(ok), true, ok);
    for (const bad of ['2026-02-29', '2026-02-31', '2026-04-31', '2026-13-01', '2026-00-10', '2026-12-00', '2026-12-15T00:00', '15-12-2026', '2026-1-5', '', null, 20261215]) {
      assert.equal(isPlainDate(bad), false, String(bad));
    }
  });
});

describe('addLocalDays (pure calendar, no zone)', () => {
  test('month and year boundaries, leap years, negative steps', () => {
    assert.equal(addLocalDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addLocalDays('2027-01-01', -1), '2026-12-31');
    assert.equal(addLocalDays('2026-01-31', 1), '2026-02-01');
    assert.equal(addLocalDays('2026-02-28', 1), '2026-03-01');
    assert.equal(addLocalDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addLocalDays('2028-02-29', 1), '2028-03-01');
    assert.equal(addLocalDays('2026-04-30', 1), '2026-05-01');
    assert.equal(addLocalDays('2026-03-29', 0), '2026-03-29');
    assert.equal(addLocalDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addLocalDays('2026-12-15', 365), '2027-12-15');
    assert.equal(addLocalDays('2026-12-15', -7), '2026-12-08');
  });

  test('daylight-saving days are ordinary calendar days', () => {
    assert.equal(addLocalDays('2026-03-28', 1), '2026-03-29');
    assert.equal(addLocalDays('2026-03-29', 1), '2026-03-30');
    assert.equal(addLocalDays('2026-10-31', 1), '2026-11-01');
    assert.equal(addLocalDays('2026-11-01', 1), '2026-11-02');
  });

  test('throws on non-dates and fractional days', () => {
    assert.throws(() => addLocalDays('2026-02-31', 1), RangeError);
    assert.throws(() => addLocalDays('nope', 1), RangeError);
    assert.throws(() => addLocalDays('2026-12-15', 1.5), RangeError);
    assert.throws(() => addLocalDays('2026-12-15', Number.NaN), RangeError);
  });
});

describe('zonedDate', () => {
  test('the EAT edge (21:00-24:00 UTC) and other zones around UTC midnight', () => {
    const want: Record<string, Record<string, string>> = {
      '2026-12-14T12:00:00Z': { [DAR]: '2026-12-14', [LON]: '2026-12-14', [NY]: '2026-12-14', [TYO]: '2026-12-14', [SYD]: '2026-12-14' },
      '2026-12-14T20:59:59.999Z': { [DAR]: '2026-12-14', [LON]: '2026-12-14', [NY]: '2026-12-14', [TYO]: '2026-12-15', [SYD]: '2026-12-15' },
      '2026-12-14T21:00:00Z': { [DAR]: '2026-12-15', [LON]: '2026-12-14', [NY]: '2026-12-14', [TYO]: '2026-12-15', [SYD]: '2026-12-15' },
      '2026-12-14T23:59:00Z': { [DAR]: '2026-12-15', [LON]: '2026-12-14', [NY]: '2026-12-14', [TYO]: '2026-12-15', [SYD]: '2026-12-15' },
      '2026-12-15T04:59:59Z': { [DAR]: '2026-12-15', [LON]: '2026-12-15', [NY]: '2026-12-14', [TYO]: '2026-12-15', [SYD]: '2026-12-15' },
      '2026-12-15T05:00:00Z': { [DAR]: '2026-12-15', [LON]: '2026-12-15', [NY]: '2026-12-15', [TYO]: '2026-12-15', [SYD]: '2026-12-15' },
    };
    for (const [instant, byZone] of Object.entries(want)) {
      for (const zone of ZONES) assert.equal(zonedDate(instant, zone), byZone[zone], `${instant} ${zone}`);
    }
  });

  test('year boundary: New Year arrives in Sydney and Tokyo while London and New York are still in the old year', () => {
    const t = '2026-12-31T15:30:00Z';
    assert.equal(zonedDate(t, SYD), '2027-01-01');
    assert.equal(zonedDate(t, TYO), '2027-01-01');
    assert.equal(zonedDate(t, DAR), '2026-12-31');
    assert.equal(zonedDate(new Date(t), LON), '2026-12-31');
    assert.equal(zonedDate(Date.parse(t), NY), '2026-12-31');
  });

  test('around each DST change, the date follows the local clock', () => {
    assert.equal(zonedDate('2026-10-24T23:30:00Z', LON), '2026-10-25'); // 00:30 BST
    assert.equal(zonedDate('2026-11-01T03:59:00Z', NY), '2026-10-31'); // 23:59 EDT
    assert.equal(zonedDate('2026-11-01T04:00:00Z', NY), '2026-11-01');
    assert.equal(zonedDate('2026-04-04T13:00:00Z', SYD), '2026-04-05'); // 00:00 AEDT
    assert.equal(zonedDate('2026-10-03T13:59:00Z', SYD), '2026-10-03'); // 23:59 AEST
  });

  test('unknown or missing zone uses the default (Dar es Salaam); invalid instant throws', () => {
    assert.equal(zonedDate('2026-12-14T21:30:00Z', 'Bogus/Zone'), '2026-12-15');
    assert.equal(zonedDate('2026-12-14T21:30:00Z', null), '2026-12-15');
    assert.equal(zonedDate('2026-12-14T21:30:00Z', undefined), '2026-12-15');
    assert.throws(() => zonedDate('not a date', DAR), RangeError);
    assert.throws(() => zonedDate(new Date(Number.NaN), DAR), RangeError);
  });
});

describe('dayStartIn / nextDayStartIn (half-open local days)', () => {
  test('an ordinary day is 24 h in every zone, starting at local midnight', () => {
    const want: Record<string, string> = {
      [DAR]: '2026-12-14T21:00:00.000Z',
      [LON]: '2026-12-15T00:00:00.000Z',
      [NY]: '2026-12-15T05:00:00.000Z',
      [TYO]: '2026-12-14T15:00:00.000Z',
      [SYD]: '2026-12-14T13:00:00.000Z',
    };
    for (const zone of ZONES) {
      assert.equal(iso(dayStartIn('2026-12-15', zone)), want[zone], zone);
      assert.equal(hours('2026-12-15', zone), 24, zone);
      assert.equal(utcToLocalInput(dayStartIn('2026-12-15', zone), zone), '2026-12-15T00:00', zone);
    }
  });

  test('daylight-saving days are 23 or 25 hours long', () => {
    assert.equal(hours('2026-03-29', LON), 23);
    assert.equal(hours('2026-10-25', LON), 25);
    assert.equal(hours('2026-03-08', NY), 23);
    assert.equal(hours('2026-11-01', NY), 25);
    assert.equal(hours('2026-04-05', SYD), 25);
    assert.equal(hours('2026-10-04', SYD), 23);
    assert.equal(hours('2026-03-29', DAR), 24);
    assert.equal(hours('2026-11-01', TYO), 24);
  });

  test('exact boundaries on DST days', () => {
    assert.equal(iso(dayStartIn('2026-10-25', LON)), '2026-10-24T23:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-10-25', LON)), '2026-10-26T00:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-03-08', NY)), '2026-03-08T05:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-03-08', NY)), '2026-03-09T04:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-04-05', SYD)), '2026-04-04T13:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-04-05', SYD)), '2026-04-05T14:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-10-04', SYD)), '2026-10-03T14:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-10-04', SYD)), '2026-10-04T13:00:00.000Z');
  });

  test('never start + 86 400 000: next day start differs from it on DST days', () => {
    const start = dayStartIn('2026-11-01', NY).getTime();
    assert.notEqual(nextDayStartIn('2026-11-01', NY).getTime(), start + 86_400_000);
    assert.equal(zonedDate(start + 86_400_000, NY), '2026-11-01'); // still 1 Nov at 23:00 local
  });

  test('consecutive days tile time with no gap or overlap, across a year in each zone', () => {
    for (const zone of [...ZONES, 'America/Santiago', 'Australia/Lord_Howe', 'Asia/Beirut']) {
      let day = '2026-01-01';
      for (let i = 0; i < 366; i++) {
        const next = addLocalDays(day, 1);
        assert.equal(nextDayStartIn(day, zone).getTime(), dayStartIn(next, zone).getTime(), `${zone} ${day}`);
        assert.equal(zonedDate(dayStartIn(day, zone), zone), day, `${zone} ${day} start`);
        assert.equal(zonedDate(nextDayStartIn(day, zone).getTime() - 1, zone), day, `${zone} ${day} last ms`);
        day = next;
      }
    }
  });

  test('a member\'s local day membership: [start, next) includes start, excludes next', () => {
    const start = dayStartIn('2026-12-15', NY);
    const next = nextDayStartIn('2026-12-15', NY);
    const inDay = (t: number) => t >= start.getTime() && t < next.getTime();
    assert.equal(inDay(Date.parse('2026-12-15T05:00:00Z')), true);
    assert.equal(inDay(Date.parse('2026-12-16T04:59:59.999Z')), true);
    assert.equal(inDay(Date.parse('2026-12-16T05:00:00Z')), false);
    assert.equal(inDay(Date.parse('2026-12-15T04:59:59.999Z')), false);
  });

  test('midnight skipped by DST: the day starts at the jump (01:00 local)', () => {
    // Santiago 6 Sep 2026, Havana 8 Mar 2026, Beirut 29 Mar 2026: 00:00 → 01:00.
    assert.equal(iso(dayStartIn('2026-09-06', 'America/Santiago')), '2026-09-06T04:00:00.000Z');
    assert.equal(utcToLocalInput(dayStartIn('2026-09-06', 'America/Santiago'), 'America/Santiago'), '2026-09-06T01:00');
    assert.equal(hours('2026-09-06', 'America/Santiago'), 23);
    assert.equal(iso(dayStartIn('2026-03-08', 'America/Havana')), '2026-03-08T05:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-03-29', 'Asia/Beirut')), '2026-03-28T22:00:00.000Z');
  });

  test('midnight repeated by DST: the day starts at the FIRST midnight', () => {
    // Havana 1 Nov 2026: 01:00 → 00:00, so 00:00-01:00 happens twice.
    assert.equal(iso(dayStartIn('2026-11-01', 'America/Havana')), '2026-11-01T04:00:00.000Z');
    assert.equal(hours('2026-11-01', 'America/Havana'), 25);
    // Beirut 25 Oct 2026: 00:00 → 23:00 the evening before; 25 Oct begins once, at 22:00Z.
    assert.equal(iso(dayStartIn('2026-10-25', 'Asia/Beirut')), '2026-10-24T22:00:00.000Z');
  });

  test('half-hour DST (Lord Howe): 24.5 h on 5 Apr 2026', () => {
    assert.equal(hours('2026-04-05', 'Australia/Lord_Howe'), 24.5);
  });

  test('a calendar day a zone skipped entirely is an empty range (Samoa, 30 Dec 2011)', () => {
    const start = dayStartIn('2011-12-30', 'Pacific/Apia');
    assert.equal(start.getTime(), nextDayStartIn('2011-12-30', 'Pacific/Apia').getTime());
  });

  test('days 29-31 and month/year ends', () => {
    assert.equal(iso(dayStartIn('2026-01-31', TYO)), '2026-01-30T15:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-01-31', TYO)), '2026-01-31T15:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2028-02-28', NY)), '2028-02-29T05:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2028-02-29', NY)), '2028-03-01T05:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-12-31', SYD)), '2026-12-31T13:00:00.000Z');
    assert.equal(iso(nextDayStartIn('2026-12-31', DAR)), '2026-12-31T21:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-04-30', LON)), '2026-04-29T23:00:00.000Z');
  });

  test('invalid dates throw; unknown zone uses the default', () => {
    assert.throws(() => dayStartIn('2026-02-30', DAR), RangeError);
    assert.throws(() => dayStartIn('2026-12-15T00:00', DAR), RangeError);
    assert.throws(() => nextDayStartIn('2026-02-30', DAR), RangeError);
    assert.equal(iso(dayStartIn('2026-12-15', 'Bogus/Zone')), '2026-12-14T21:00:00.000Z');
    assert.equal(iso(dayStartIn('2026-12-15', null)), '2026-12-14T21:00:00.000Z');
  });

  test('same results as the existing EAT helper for Dar es Salaam (apps/api/src/lib/eatDay.ts)', () => {
    // eatDayStart(day) = `${day}T00:00:00+03:00`; eatDate(now) = UTC date of now+3h.
    for (const day of ['2026-01-01', '2026-03-29', '2026-10-25', '2026-12-15', '2026-12-31']) {
      assert.equal(dayStartIn(day, DAR).getTime(), Date.parse(`${day}T00:00:00+03:00`), day);
    }
    for (const t of ['2026-12-14T12:00:00Z', '2026-12-14T20:59:59Z', '2026-12-14T21:00:00Z', '2026-12-14T23:59:00Z']) {
      assert.equal(zonedDate(t, DAR), new Date(Date.parse(t) + 3 * HOUR).toISOString().slice(0, 10), t);
    }
  });
});

describe('wallClockToUtc', () => {
  test('skipped times move forward by the gap in every zone (localToUtc now does the same)', () => {
    assert.equal(iso(wallClockToUtc('2026-03-08T02:30', NY)), '2026-03-08T07:30:00.000Z'); // 03:30 EDT
    assert.equal(iso(wallClockToUtc('2026-03-29T01:30', LON)), '2026-03-29T01:30:00.000Z'); // 02:30 BST
    assert.equal(iso(wallClockToUtc('2026-10-04T02:30', SYD)), '2026-10-03T16:30:00.000Z'); // 03:30 AEDT
    assert.equal(utcToLocalInput(wallClockToUtc('2026-03-08T02:30', NY), NY), '2026-03-08T03:30');
  });

  test('repeated times: earlier occurrence by default, later on request, in every zone', () => {
    assert.equal(iso(wallClockToUtc('2026-10-25T01:30', LON)), '2026-10-25T00:30:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-10-25T01:30', LON, 'later')), '2026-10-25T01:30:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-11-01T01:30', NY)), '2026-11-01T05:30:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-11-01T01:30', NY, 'later')), '2026-11-01T06:30:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-04-05T02:30', SYD)), '2026-04-04T15:30:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-04-05T02:30', SYD, 'later')), '2026-04-04T16:30:00.000Z');
  });

  test('agrees with localToUtc for every time that exists exactly once', () => {
    for (const zone of ZONES) {
      for (const day of ['2026-03-08', '2026-03-29', '2026-04-05', '2026-10-04', '2026-10-25', '2026-11-01', '2026-12-15']) {
        for (let h = 0; h < 24; h++) {
          for (const m of ['00', '30']) {
            const local = `${day}T${String(h).padStart(2, '0')}:${m}`;
            const a = wallClockToUtc(local, zone, 'earlier');
            const b = wallClockToUtc(local, zone, 'later');
            const exists = utcToLocalInput(a, zone) === local;
            if (exists && a!.getTime() === b!.getTime()) assert.equal(iso(a), iso(localToUtc(local, zone)), `${zone} ${local}`);
          }
        }
      }
    }
  });

  test('strict: impossible dates and times are null', () => {
    for (const bad of ['2026-02-31', '2026-13-01', '2026-01-01T24:00', '2026-01-01T23:60', '2026-01-01T23:59:60', 'nope', '']) {
      assert.equal(wallClockToUtc(bad, DAR), null, bad);
    }
    assert.equal(iso(wallClockToUtc('2026-12-15', DAR)), '2026-12-14T21:00:00.000Z');
    assert.equal(iso(wallClockToUtc('2026-12-15 07:30:15', TYO)), '2026-12-14T22:30:15.000Z');
  });
});

describe('localWeekday', () => {
  test('a plain date is its own calendar weekday, never shifted by a zone', () => {
    assert.equal(localWeekday('2026-12-19'), 6);
    assert.equal(localWeekday('2026-12-20'), 0);
    assert.equal(localWeekday('2026-03-29'), 0);
    assert.equal(localWeekday('2028-02-29'), 2);
    // A zone passed alongside a plain date is ignored.
    assert.equal(localWeekday('2026-12-19', SYD as never), 6);
  });

  test('an instant has a weekday per zone: Sat 20:00 in New York is Sunday in Dar, Tokyo and Sydney', () => {
    const t = '2026-12-20T01:00:00Z';
    assert.equal(localWeekday(t, NY), 6);
    assert.equal(localWeekday(new Date(t), LON), 0);
    assert.equal(localWeekday(Date.parse(t), DAR), 0);
    assert.equal(localWeekday(t, TYO), 0);
    assert.equal(localWeekday(t, SYD), 0);
  });

  test('weekly occurrences built from local dates keep weekday and local time across DST', () => {
    // The Phase 3 pattern for recurring sessions: iterate local dates, rebuild each instant.
    for (const [zone, first] of [[NY, '2026-10-17'], [LON, '2026-10-17'], [SYD, '2026-09-26']] as const) {
      for (let w = 0; w < 8; w++) {
        const date = addLocalDays(first, 7 * w);
        const instant = wallClockToUtc(`${date}T20:00`, zone)!;
        assert.equal(localWeekday(instant, zone), 6, `${zone} week ${w}`);
        assert.equal(utcToLocalInput(instant, zone), `${date}T20:00`, `${zone} week ${w}`);
      }
    }
  });

  test('invalid input throws', () => {
    assert.throws(() => localWeekday('2026-02-30'), RangeError);
    assert.throws(() => localWeekday('garbage', DAR), RangeError);
  });
});

describe('resolveTimeZone', () => {
  test('the first usable candidate wins; nothing usable → Africa/Dar_es_Salaam', () => {
    assert.equal(resolveTimeZone(NY, LON), NY);
    assert.equal(resolveTimeZone(undefined, null, '', '   ', TYO), TYO);
    assert.equal(resolveTimeZone('Mars/Base', SYD), SYD);
    assert.equal(resolveTimeZone(), DEFAULT_TIMEZONE);
    assert.equal(resolveTimeZone(null, undefined, 'Bogus/Zone'), 'Africa/Dar_es_Salaam');
    assert.equal(resolveTimeZone([null, 'nope', LON], NY), LON);
  });

  test('normalises letter case and UTC spellings', () => {
    assert.equal(resolveTimeZone('africa/dar_es_salaam'), DAR);
    assert.equal(resolveTimeZone('EUROPE/LONDON'), LON);
    assert.equal(resolveTimeZone('  Asia/Tokyo  '), TYO);
    assert.equal(resolveTimeZone('asia/kolkata'), 'Asia/Kolkata');
    for (const utc of ['UTC', 'utc', 'Etc/UTC', 'GMT', 'Etc/GMT']) assert.equal(resolveTimeZone(utc), 'UTC', utc);
  });

  test('keeps a correctly written IANA alias as written', () => {
    assert.equal(resolveTimeZone('US/Eastern'), 'US/Eastern');
    assert.equal(resolveTimeZone('Asia/Calcutta'), 'Asia/Calcutta');
  });

  test('rejects fixed offsets, abbreviations and junk that isValidTimeZone lets through', () => {
    for (const bad of ['+03:00', '-05:00', 'EAT', 'EST', 'est', 'BST', 'x'.repeat(80), 'Africa/../etc', '../../etc/passwd']) {
      assert.equal(resolveTimeZone(bad), DEFAULT_TIMEZONE, bad);
    }
    assert.equal(isValidTimeZone('EAT'), true, 'the older check still accepts it (unchanged)');
    assert.equal(resolveTimeZone('+03:00', NY), NY);
  });

  test('non-string candidates are skipped safely', () => {
    assert.equal(resolveTimeZone(42 as never, {} as never, LON), LON);
  });
});

describe('deviceTimeZone', () => {
  const shared = path.resolve(__dirname, '../src/time.ts');
  const inProcess = (tz: string) =>
    spawnSync(process.execPath, ['--import', 'tsx', '-e', `import('${shared.replace(/\\/g, '/')}').then(m => process.stdout.write(m.deviceTimeZone()))`], {
      env: { ...process.env, TZ: tz },
      encoding: 'utf8',
    }).stdout;

  test('returns the process / device zone', () => {
    assert.equal(inProcess('Asia/Tokyo'), 'Asia/Tokyo');
    assert.equal(inProcess('America/New_York'), 'America/New_York');
    assert.equal(inProcess('UTC'), 'UTC');
  });

  test('always returns a usable zone', () => {
    assert.equal(isValidTimeZone(deviceTimeZone()), true);
  });

  test('falls back to Dar es Salaam when the engine cannot tell (missing value, odd value, throwing Intl)', () => {
    const original = Intl.DateTimeFormat;
    const fake = (zone: unknown, throws = false) => {
      const F = function () {
        if (throws) throw new Error('no Intl');
        return { resolvedOptions: () => ({ timeZone: zone }) };
      } as unknown as typeof Intl.DateTimeFormat;
      (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = F;
    };
    try {
      fake(undefined);
      assert.equal(deviceTimeZone(), DEFAULT_TIMEZONE);
      fake('');
      assert.equal(deviceTimeZone(), DEFAULT_TIMEZONE);
      fake('+03:00');
      assert.equal(deviceTimeZone(), DEFAULT_TIMEZONE);
      fake(null, true);
      assert.equal(deviceTimeZone(), DEFAULT_TIMEZONE);
    } finally {
      (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = original;
    }
    assert.equal(isValidTimeZone(deviceTimeZone()), true);
  });
});

describe('formatWhen', () => {
  const sat16z = '2026-12-19T16:00:00Z';

  test('personal items: member time only, no label', () => {
    assert.equal(formatWhen(sat16z, { viewerTz: LON }), 'Sat 19 Dec, 16:00');
    assert.equal(formatWhen(sat16z, { viewerTz: NY }), 'Sat 19 Dec, 11:00');
    assert.equal(formatWhen(sat16z, { viewerTz: TYO }), 'Sun 20 Dec, 01:00');
    assert.equal(formatWhen(sat16z, { viewerTz: SYD, style: 'time' }), '03:00');
    assert.equal(formatWhen(sat16z, { viewerTz: DAR, showZone: true }), 'Sat 19 Dec, 19:00 GMT+3');
  });

  test('no zone at all: Dar es Salaam (keeps Tanzanian behaviour)', () => {
    assert.equal(formatWhen(sat16z), 'Sat 19 Dec, 19:00');
    assert.equal(formatWhen(sat16z, { viewerTz: 'Bogus/Zone' }), 'Sat 19 Dec, 19:00');
  });

  test('venue-bound items: venue time + label, plus member time when it differs', () => {
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: LON }), 'Sat 19 Dec, 19:00 GMT+3 (16:00 your time)');
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: NY }), 'Sat 19 Dec, 19:00 GMT+3 (11:00 your time)');
    assert.equal(formatWhen(sat16z, { venueTz: LON, viewerTz: SYD }), 'Sat 19 Dec, 16:00 GMT (Sun 20 Dec, 03:00 your time)');
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: DAR }), 'Sat 19 Dec, 19:00 GMT+3');
    // Same offset, different zone name: nothing to add.
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: 'Africa/Nairobi' }), 'Sat 19 Dec, 19:00 GMT+3');
    assert.equal(formatWhen(sat16z, { venueTz: DAR }), 'Sat 19 Dec, 19:00 GMT+3');
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: LON, showViewerTime: false }), 'Sat 19 Dec, 19:00 GMT+3');
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: LON, viewerLabel: 'kwako' }), 'Sat 19 Dec, 19:00 GMT+3 (16:00 kwako)');
    assert.equal(formatWhen(sat16z, { venueTz: DAR, viewerTz: LON, showZone: false }), 'Sat 19 Dec, 19:00 (16:00 your time)');
  });

  test('the member\'s day is shown when it differs from the venue\'s', () => {
    const t = '2026-12-19T03:00:00Z'; // Sat 06:00 in Dar = Fri 22:00 in New York
    assert.equal(formatWhen(t, { venueTz: DAR, viewerTz: NY }), 'Sat 19 Dec, 06:00 GMT+3 (Fri 18 Dec, 22:00 your time)');
    assert.equal(formatWhen(t, { venueTz: DAR, viewerTz: NY, style: 'date' }), '19 Dec 2026 (18 Dec 2026 your time)');
    assert.equal(formatWhen(t, { venueTz: DAR, viewerTz: LON, style: 'date' }), '19 Dec 2026');
    assert.equal(formatWhen(t, { venueTz: DAR, viewerTz: NY, style: 'weekday' }), 'Sat 19 Dec (Fri 18 Dec your time)');
  });

  test('DST: London venue in summer vs winter, viewer in Sydney', () => {
    assert.equal(formatWhen('2026-07-04T14:00:00Z', { venueTz: LON, viewerTz: SYD }), 'Sat 4 Jul, 15:00 BST (Sun 5 Jul, 00:00 your time)');
    assert.equal(formatWhen('2026-12-05T14:00:00Z', { venueTz: LON, viewerTz: SYD }), 'Sat 5 Dec, 14:00 GMT (Sun 6 Dec, 01:00 your time)');
    // Repeated hour: the two 01:30s in New York read differently by label.
    assert.equal(formatWhen('2026-11-01T05:30:00Z', { venueTz: NY, style: 'time' }), '01:30 GMT-4');
    assert.equal(formatWhen('2026-11-01T06:30:00Z', { venueTz: NY, style: 'time' }), '01:30 GMT-5');
  });

  test('locale and full style; invalid input is empty; same output as formatInZone for the base text', () => {
    assert.equal(formatWhen(sat16z, { viewerTz: TYO, locale: 'sw-TZ' }), 'Jumapili, 20 Des, 01:00');
    assert.equal(formatWhen(sat16z, { viewerTz: TYO, locale: 'not-a-locale!!' }), 'Sun 20 Dec, 01:00');
    assert.equal(formatWhen(sat16z, { viewerTz: LON, style: 'full' }), 'Saturday, 19 December 2026 at 16:00');
    assert.equal(formatWhen('nope', { viewerTz: LON }), '');
    assert.equal(formatWhen(Number.NaN, { viewerTz: LON }), '');
  });
});

describe('TIME_ZONES', () => {
  test('every entry is a valid, unique zone with a label and region', () => {
    const ids = new Set<string>();
    for (const option of TIME_ZONES) {
      assert.equal(isValidTimeZone(option.id), true, option.id);
      assert.equal(resolveTimeZone(option.id), option.id, `${option.id} resolves to itself`);
      assert.ok(option.label.trim().length > 1, option.id);
      assert.ok(option.region, option.id);
      assert.equal(ids.has(option.id), false, `duplicate ${option.id}`);
      ids.add(option.id);
    }
  });

  test('broad worldwide coverage, including the default and the five member zones', () => {
    assert.ok(TIME_ZONES.length >= 150, `only ${TIME_ZONES.length}`);
    for (const zone of [...ZONES, DEFAULT_TIMEZONE, 'UTC']) assert.ok(TIME_ZONES.some((o) => o.id === zone), zone);
    const regions = new Set(TIME_ZONES.map((o) => o.region));
    for (const r of ['Africa', 'Europe', 'Americas', 'Asia', 'Middle East', 'Oceania']) assert.ok(regions.has(r as never), r);
    // Every whole-hour offset from UTC-10 to UTC+13 in December is represented.
    const offsets = new Set(TIME_ZONES.map((o) => Math.round((Date.parse(`${utcToLocalInput('2026-12-15T12:00:00Z', o.id)}:00Z`) - Date.parse('2026-12-15T12:00:00Z')) / 60_000)));
    for (let h = -10; h <= 13; h++) assert.ok(offsets.has(h * 60), `UTC${h >= 0 ? '+' : ''}${h}`);
  });

  test('uses long-established spellings that older Android ICU data accepts', () => {
    const ids = TIME_ZONES.map((o) => o.id);
    for (const newer of ['Europe/Kyiv', 'America/Nuuk', 'Pacific/Kanton', 'Asia/Yangon', 'America/Ciudad_Juarez']) assert.equal(ids.includes(newer), false, newer);
  });

  test('searchable by country or city in the label', () => {
    const find = (q: string) => TIME_ZONES.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())).map((o) => o.id);
    assert.deepEqual(find('tanzania'), [DAR]);
    assert.deepEqual(find('japan'), [TYO]);
    assert.ok(find('united kingdom').includes(LON));
    assert.ok(find('sydney').includes(SYD));
    assert.ok(find('new york').includes(NY));
  });
});

/* ------------------------- recurring schedules (Phase 3) ------------------------- */

describe('recurringStarts', () => {
  const FIVE = ['Africa/Dar_es_Salaam', 'Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney'];
  const wall = (d: Date, zone: string) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

  test('weekly Saturday 20:00 stays Saturday 20:00 local in every zone, across DST changes', () => {
    for (const zone of FIVE) {
      // Saturday 3 Oct 2026, 20:00 local: covers Sydney (4 Oct), London (25 Oct) and New York (1 Nov) changes.
      const first = wallClockToUtc('2026-10-03T20:00', zone)!;
      const out = recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'WEEKLY', repeatDays: [6], maxSessions: 8 });
      assert.equal(out.length, 8, zone);
      for (const d of out) assert.match(wall(d, zone), /^Sat, \d\d\/\d\d\/2026, 20:00$/, `${zone} ${d.toISOString()}`);
      for (let i = 1; i < out.length; i++) assert.equal(zonedDate(out[i]!, zone), addLocalDays(zonedDate(out[i - 1]!, zone), 7), zone);
    }
  });

  test('an evening session west of UTC keeps its local weekday (old EAT generator moved it to Sunday)', () => {
    const first = wallClockToUtc('2026-12-19T20:00', 'America/New_York')!; // Sat 20:00 = Sun 04:00 EAT
    const out = recurringStarts({ startsAt: first, timeZone: 'America/New_York', repeatEvery: 'WEEKLY', repeatDays: [6], maxSessions: 3 });
    assert.deepEqual(out.map((d) => d.toISOString()), ['2026-12-20T01:00:00.000Z', '2026-12-27T01:00:00.000Z', '2027-01-03T01:00:00.000Z']);
  });

  test('fortnightly on Tue and Thu counts weeks from the first week', () => {
    const zone = 'Europe/London';
    const first = wallClockToUtc('2026-03-17T07:00', zone)!; // Tuesday; BST starts 29 Mar
    const out = recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'FORTNIGHTLY', repeatDays: [2, 4], maxSessions: 6 });
    assert.deepEqual(out.map((d) => zonedDate(d, zone)), ['2026-03-17', '2026-03-19', '2026-03-31', '2026-04-02', '2026-04-14', '2026-04-16']);
    for (const d of out) assert.match(wall(d, zone), /07:00$/);
  });

  test('a first date on an unchosen weekday is not a session', () => {
    const first = wallClockToUtc('2026-12-16T09:00', 'Asia/Tokyo')!; // Wednesday
    const out = recurringStarts({ startsAt: first, timeZone: 'Asia/Tokyo', repeatEvery: 'WEEKLY', repeatDays: [6], maxSessions: 2 });
    assert.deepEqual(out.map((d) => zonedDate(d, 'Asia/Tokyo')), ['2026-12-19', '2026-12-26']);
  });

  test('monthly on the 31st skips months without a 31st; the 29th skips February in non-leap years', () => {
    for (const zone of FIVE) {
      const out31 = recurringStarts({ startsAt: wallClockToUtc('2027-01-31T18:30', zone)!, timeZone: zone, repeatEvery: 'MONTHLY', maxSessions: 4 });
      assert.deepEqual(out31.map((d) => zonedDate(d, zone)), ['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31'], zone);
      for (const d of out31) assert.match(wall(d, zone), /18:30$/, zone);
      const out29 = recurringStarts({ startsAt: wallClockToUtc('2027-01-29T08:00', zone)!, timeZone: zone, repeatEvery: 'MONTHLY', maxSessions: 3 });
      assert.deepEqual(out29.map((d) => zonedDate(d, zone)), ['2027-01-29', '2027-03-29', '2027-04-29'], zone);
      const leap = recurringStarts({ startsAt: wallClockToUtc('2028-01-29T08:00', zone)!, timeZone: zone, repeatEvery: 'MONTHLY', maxSessions: 2 });
      assert.deepEqual(leap.map((d) => zonedDate(d, zone)), ['2028-01-29', '2028-02-29'], zone);
    }
  });

  test('a session time skipped by DST moves forward by the gap; a repeated one takes the earlier occurrence', () => {
    const ny = recurringStarts({ startsAt: wallClockToUtc('2026-03-01T02:30', 'America/New_York')!, timeZone: 'America/New_York', repeatEvery: 'WEEKLY', repeatDays: [0], maxSessions: 3 });
    assert.deepEqual(ny.map((d) => d.toISOString()), ['2026-03-01T07:30:00.000Z', '2026-03-08T07:30:00.000Z', '2026-03-15T06:30:00.000Z']);
    const lon = recurringStarts({ startsAt: wallClockToUtc('2026-10-18T01:30', 'Europe/London')!, timeZone: 'Europe/London', repeatEvery: 'WEEKLY', repeatDays: [0], maxSessions: 2 });
    assert.deepEqual(lon.map((d) => d.toISOString()), ['2026-10-18T00:30:00.000Z', '2026-10-25T00:30:00.000Z']);
  });

  test('repeatUntil is inclusive, the horizon and the session cap apply, custom dates are sorted and unique', () => {
    const zone = 'Africa/Dar_es_Salaam';
    const first = wallClockToUtc('2026-12-05T06:30', zone)!;
    const until = wallClockToUtc('2026-12-26T06:30', zone)!;
    assert.equal(recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'WEEKLY', repeatDays: [6], repeatUntil: until }).length, 4);
    const all = recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'WEEKLY', repeatDays: [6] });
    assert.equal(all.length, 27); // 183 local days
    assert.equal(recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'WEEKLY', repeatDays: [0, 1, 2, 3, 4, 5, 6] }).length, 60);
    const custom = recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'CUSTOM', customDates: ['2026-12-20T10:00:00Z', '2026-12-10T10:00:00Z', '2026-12-20T10:00:00Z'] });
    assert.deepEqual(custom.map((d) => d.toISOString()), ['2026-12-10T10:00:00.000Z', '2026-12-20T10:00:00.000Z']);
    assert.deepEqual(recurringStarts({ startsAt: first, timeZone: zone, repeatEvery: 'WEEKLY', repeatDays: [] }), []);
  });
});

describe('utcDaysOverlapping / isOnLocalDay', () => {
  test('east of UTC: the day before and the day; west: the day and the day after; UTC: one day', () => {
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Africa/Dar_es_Salaam'), ['2026-12-14', '2026-12-15']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Asia/Tokyo'), ['2026-12-14', '2026-12-15']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Australia/Sydney'), ['2026-12-14', '2026-12-15']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'America/New_York'), ['2026-12-15', '2026-12-16']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Europe/London'), ['2026-12-15']);
    assert.deepEqual(utcDaysOverlapping('2026-07-15', 'Europe/London'), ['2026-07-14', '2026-07-15']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Pacific/Kiritimati'), ['2026-12-14', '2026-12-15']);
    assert.deepEqual(utcDaysOverlapping('2026-12-15', 'Etc/GMT+12'), ['2026-12-15', '2026-12-16']);
  });

  test('never more than two UTC days, and every zone together needs at most three (provider requests do not grow per zone)', () => {
    const union = new Set<string>();
    for (const option of TIME_ZONES) {
      const days = utcDaysOverlapping('2026-03-29', option.id);
      assert.ok(days.length >= 1 && days.length <= 2, option.id);
      days.forEach((d) => union.add(d));
    }
    assert.deepEqual([...union].sort(), ['2026-03-28', '2026-03-29', '2026-03-30']);
  });

  test('isOnLocalDay is half-open around local midnight and UTC midnight', () => {
    assert.equal(isOnLocalDay('2026-12-14T21:00:00Z', '2026-12-15', 'Africa/Dar_es_Salaam'), true);
    assert.equal(isOnLocalDay('2026-12-14T20:59:59.999Z', '2026-12-15', 'Africa/Dar_es_Salaam'), false);
    assert.equal(isOnLocalDay('2026-12-16T04:59:59.999Z', '2026-12-15', 'America/New_York'), true);
    assert.equal(isOnLocalDay('2026-12-16T05:00:00Z', '2026-12-15', 'America/New_York'), false);
    assert.equal(isOnLocalDay('2026-12-15T00:00:00Z', '2026-12-15', 'Europe/London'), true);
  });
});
