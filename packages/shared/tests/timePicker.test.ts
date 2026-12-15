import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { TIME_ZONE_HEADER, TIME_ZONES, findTimeZone, parseTimeZone, searchTimeZones, timeZoneDisplayName, utcOffsetLabel } from '../src/time';

/** Phase 2: helpers shared by the website's and the app's time-zone pickers and the API's validation. */
const WINTER = new Date('2026-12-15T12:00:00Z');
const SUMMER = new Date('2026-07-15T12:00:00Z');
const ids = (q: string, at = WINTER) => searchTimeZones(q, TIME_ZONES, at).map((o) => o.id);

describe('parseTimeZone (strict, no fallback)', () => {
  test('valid zones come back normalised; everything else is null', () => {
    assert.equal(parseTimeZone('Europe/London'), 'Europe/London');
    assert.equal(parseTimeZone(' america/new_york '), 'America/New_York');
    assert.equal(parseTimeZone('utc'), 'UTC');
    for (const bad of ['+03:00', 'EAT', 'EST', 'GMT+3', 'Mars/Olympus', '', null, undefined, 42, 'x'.repeat(80)]) {
      assert.equal(parseTimeZone(bad), null, String(bad));
    }
    assert.equal(TIME_ZONE_HEADER, 'X-Time-Zone');
  });
});

describe('utcOffsetLabel', () => {
  test('current offset, DST-aware, with minutes when needed and a true minus sign', () => {
    assert.equal(utcOffsetLabel('Africa/Dar_es_Salaam', WINTER), 'UTC+3');
    assert.equal(utcOffsetLabel('Europe/London', WINTER), 'UTC');
    assert.equal(utcOffsetLabel('Europe/London', SUMMER), 'UTC+1');
    assert.equal(utcOffsetLabel('America/New_York', WINTER), 'UTC−5');
    assert.equal(utcOffsetLabel('America/New_York', SUMMER), 'UTC−4');
    assert.equal(utcOffsetLabel('Asia/Tokyo', WINTER), 'UTC+9');
    assert.equal(utcOffsetLabel('Australia/Sydney', WINTER), 'UTC+11');
    assert.equal(utcOffsetLabel('Australia/Sydney', SUMMER), 'UTC+10');
    assert.equal(utcOffsetLabel('Asia/Kolkata', WINTER), 'UTC+5:30');
    assert.equal(utcOffsetLabel('Asia/Kathmandu', WINTER), 'UTC+5:45');
    assert.equal(utcOffsetLabel('America/St_Johns', WINTER), 'UTC−3:30');
  });
});

describe('findTimeZone / timeZoneDisplayName', () => {
  test('listed zones show their label; others are made readable', () => {
    assert.equal(findTimeZone('africa/dar_es_salaam')?.id, 'Africa/Dar_es_Salaam');
    assert.equal(findTimeZone('Mars/Base'), undefined);
    assert.equal(findTimeZone(null), undefined);
    assert.equal(timeZoneDisplayName('Europe/London'), 'London, United Kingdom');
    assert.equal(timeZoneDisplayName('America/Argentina/Cordoba'), 'Cordoba (America/Argentina)');
    assert.equal(timeZoneDisplayName('UTC'), 'Coordinated Universal Time (UTC)');
  });
});

describe('searchTimeZones', () => {
  test('finds the five member zones by city or country', () => {
    assert.deepEqual(ids('tanzania'), ['Africa/Dar_es_Salaam']);
    assert.deepEqual(ids('london'), ['Europe/London']);
    assert.deepEqual(ids('New York'), ['America/New_York']);
    assert.deepEqual(ids('japan'), ['Asia/Tokyo']);
    assert.ok(ids('sydney').includes('Australia/Sydney'));
  });

  test('ignores case, accents, extra spaces and punctuation; matches identifiers too', () => {
    assert.deepEqual(ids('  SÃO   paulo '), ids('sao paulo'));
    assert.deepEqual(ids('sao paulo'), ['America/Sao_Paulo']);
    assert.deepEqual(ids('asia/tokyo'), ['Asia/Tokyo']);
    assert.deepEqual(ids('kyiv'), ['Europe/Kiev']);
    assert.deepEqual(ids('delhi'), ['Asia/Kolkata']);
    assert.deepEqual(ids('dar es'), ['Africa/Dar_es_Salaam']);
  });

  test('every word must match the start of a word (no accidental mid-word hits)', () => {
    assert.ok(!ids('ind').includes('Africa/Windhoek'));
    assert.ok(ids('ind').includes('Indian/Mauritius'));
    assert.deepEqual(ids('zzzz'), []);
  });

  test('offset search: utc+3 / gmt+3 / UTC-5 / UTC+5:30, following DST', () => {
    const east = ids('utc+3');
    assert.ok(east.includes('Africa/Dar_es_Salaam') && east.includes('Africa/Nairobi'));
    assert.deepEqual(ids('gmt+3'), east);
    assert.ok(ids('UTC-5').includes('America/New_York'));
    assert.ok(!ids('UTC-5', SUMMER).includes('America/New_York'));
    assert.ok(ids('UTC-4', SUMMER).includes('America/New_York'));
    assert.deepEqual(ids('UTC+5:30'), ['Asia/Kolkata', 'Asia/Colombo']);
    assert.ok(ids('utc').includes('UTC'));
    assert.ok(ids('utc').includes('Europe/London'), 'London is on UTC in winter');
  });

  test('labels starting with the query come first; otherwise East Africa first; empty query → all', () => {
    assert.equal(ids('').length, TIME_ZONES.length);
    assert.equal(ids('')[0], 'Africa/Dar_es_Salaam');
    // Labels starting with "ad" (Addis Ababa, Aden, Adelaide) rank above other word matches.
    const ad = searchTimeZones('ad', TIME_ZONES, WINTER).map((o) => o.label);
    const firstOther = ad.findIndex((label) => !label.toLowerCase().startsWith('ad'));
    assert.ok(firstOther === -1 || ad.slice(firstOther).every((label) => !label.toLowerCase().startsWith('ad')));
    assert.deepEqual(ad.slice(0, 3), ['Addis Ababa, Ethiopia', 'Aden, Yemen', 'Adelaide, Australia (SA)']);
    const africa = ids('africa');
    assert.equal(africa[0], 'Africa/Dar_es_Salaam');
  });
});
