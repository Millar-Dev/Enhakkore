import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  badgeCount, closesOnRelease, compactCount, destinations, filledIcons, hasSettled, icons, initials, liveSearch, moveInRow, namePeople, rubberBand, springs, stepSpring, summarisePeople, type Person,
} from '../src/redesign';

const people: Person[] = ['Ash', 'Bex', 'Cai', 'Dee'].map((name) => ({ id: name, name }));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('there are six main destinations, and Travel is its own', () => {
  assert.deepEqual(destinations.map((d) => d.key), ['explore', 'experiences', 'chats', 'travel', 'impact', 'predictions']);
  assert.deepEqual(destinations.map((d) => d.label), ['Explore', 'Experiences', 'Chats', 'Travel', 'Impact', 'Predictions']);
  for (const d of destinations) assert.ok(d.icon in icons, d.icon);
  assert.ok(destinations.every((d) => d.icon in filledIcons), 'each has a filled icon for the current tab');
});

test('a signed-out visitor gets the count and nobody, even if a list is passed by mistake', () => {
  const s = summarisePeople({ people, total: 12, viewer: 'visitor' });
  assert.deepEqual(s, { faces: [], more: 0, total: 12 });
  assert.equal(namePeople(s), '');
});

test('a member sees faces, their own first, and an honest count', () => {
  const s = summarisePeople({ people: [...people, { id: 'me', name: 'Zed', me: true }], total: 12, viewer: 'member' });
  assert.deepEqual(s.faces.map((p) => p.id), ['me', 'Ash', 'Bex']);
  assert.equal(s.more, 9);
  assert.equal(namePeople(s), 'You, Ash, Bex and 9 others');
});

test('the count is never made up', () => {
  assert.equal(summarisePeople({ viewer: 'member' }).total, 0);
  assert.equal(summarisePeople({ viewer: 'member', total: NaN }).total, 0);
  assert.equal(summarisePeople({ viewer: 'member', total: -3 }).total, 0);
  assert.equal(summarisePeople({ viewer: 'member', people, total: 2 }).total, 4, 'the list is longer than the count');
  const hidden = summarisePeople({ viewer: 'member', people: [], total: 7 });
  assert.deepEqual(hidden, { faces: [], more: 7, total: 7 });
  assert.equal(namePeople(hidden), '', 'nobody visible: the count alone');
});

test('names read naturally', () => {
  const name = (n: number, total = n) => namePeople(summarisePeople({ people: people.slice(0, n), total, viewer: 'member' }));
  assert.equal(name(1), 'Ash');
  assert.equal(name(2), 'Ash and Bex');
  assert.equal(name(3), 'Ash, Bex and Cai');
  assert.equal(name(3, 4), 'Ash, Bex, Cai and 1 other');
});

test('counts are short and never rounded up', () => {
  assert.deepEqual([0, 999, 1000, 1299, 1999, 12999, 1_290_000].map(compactCount), ['0', '999', '1K', '1.2K', '1.9K', '12K', '1.2M']);
  assert.deepEqual([undefined, null, 0, -1, 1, 99, 100].map(badgeCount), ['', '', '', '', '1', '99', '99+']);
});

test('initials work for one name, many, handles, accents and none', () => {
  assert.deepEqual(['Ash Sample', 'ash', '@ash', 'Ash van der Sample', 'Élodie Ñu', ' ', ''].map(initials), ['AS', 'A', 'A', 'AS', 'ÉÑ', '', '']);
});

test('arrow keys move through a row, wrap round, and follow right-to-left', () => {
  assert.equal(moveInRow('ArrowRight', 0, 3), 1);
  assert.equal(moveInRow('ArrowRight', 2, 3), 0);
  assert.equal(moveInRow('ArrowLeft', 0, 3), 2);
  assert.equal(moveInRow('ArrowRight', 1, 3, true), 0);
  assert.equal(moveInRow('Home', 2, 3), 0);
  assert.equal(moveInRow('End', 0, 3), 2);
  assert.equal(moveInRow('a', 0, 3), null);
  assert.equal(moveInRow('End', 0, 0), null);
});

const run = (from: { x: number; v: number }, to: number, kind: { stiffness: number; damping: number } = springs.sheet, step = 1 / 60) => {
  let m = from;
  let most = -Infinity;
  let n = 0;
  while (!hasSettled(m, to) && n < 600) { m = stepSpring(m, to, step, kind); most = Math.max(most, m.x); n++; }
  return { m, most, seconds: n * step };
};

test('every spring settles in well under a second, with almost no overshoot', () => {
  for (const [name, kind] of Object.entries(springs)) {
    const { m, most, seconds } = run({ x: 0, v: 0 }, 300, kind);
    assert.ok(hasSettled(m, 300) && seconds < 0.8, `${name}: ${seconds}`);
    assert.ok(most < 306, `${name} went to ${most}`);
  }
});

test('a spring turned round mid-way does not jump, and keeps its speed', () => {
  let m = { x: 0, v: 0 };
  for (let i = 0; i < 6; i++) m = stepSpring(m, 300, 1 / 60);
  assert.ok(m.x > 20 && m.v > 0);
  const next = stepSpring(m, 0, 1 / 60);
  assert.ok(Math.abs(next.x - m.x) < Math.abs(m.v) / 60 + 4, 'one frame of movement at most');
  assert.ok(hasSettled(run(m, 0).m, 0));
});

test('a slow phone or a paused tab cannot make a spring blow up', () => {
  for (const step of [0.05, 0.5, 5]) assert.ok(hasSettled(run({ x: 0, v: 0 }, 300, springs.marker, step).m, 300), String(step));
});

test('letting go of a sheet: a flick closes, a small drag comes back, a drag can be taken back', () => {
  assert.equal(closesOnRelease(60, 1500, 500), true);
  assert.equal(closesOnRelease(60, 100, 500), false);
  assert.equal(closesOnRelease(300, 0, 500), true);
  assert.equal(closesOnRelease(300, -900, 500), false);
  assert.equal(closesOnRelease(0, 5000, 500), false);
});

test('pulling past the end gives less and less, never more than the limit', () => {
  assert.equal(rubberBand(0), 0);
  assert.ok(rubberBand(40, 24) > rubberBand(20, 24) && rubberBand(9999, 24) < 24);
  assert.equal(rubberBand(-40, 24), -rubberBand(40, 24));
});

test('search waits for a pause, runs at once on Enter, and cancels the older search', async () => {
  const seen: { q: string; signal: AbortSignal }[] = [];
  const live = liveSearch((q, signal) => seen.push({ q, signal }), 30);
  for (const q of ['a', 'ar', 'aru']) live.type(q);
  assert.equal(seen.length, 0);
  await pause(60);
  assert.deepEqual(seen.map((s) => s.q), ['aru']);
  live.now('mwanza ');
  assert.deepEqual(seen.map((s) => s.q), ['aru', 'mwanza']);
  assert.deepEqual(seen.map((s) => s.signal.aborted), [true, false]);
  live.now('mwanza');
  assert.equal(seen.length, 2, 'the same words are not searched twice');
  live.type('');
  assert.equal(seen[2].q, '', 'clearing answers at once');
  live.type('dod');
  live.stop();
  await pause(60);
  assert.equal(seen.length, 3, 'nothing runs after the field has gone');
  assert.ok(seen[2].signal.aborted);
});
