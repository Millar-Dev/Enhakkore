import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { savedList } from '../src/services/leaguesList';
import { limitTo } from '../src/services/storage/sized';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('saved league list', () => {
  test('built once, then answered from memory', async () => {
    let builds = 0;
    const list = savedList(async () => { builds += 1; return [`v${builds}`]; }, 60_000);
    assert.deepEqual(await list.get(), ['v1']);
    assert.deepEqual(await list.get(), ['v1']);
    assert.equal(builds, 1);
  });

  test('visitors arriving together share one build', async () => {
    let builds = 0;
    const list = savedList(async () => { builds += 1; await tick(); return builds; }, 60_000);
    const answers = await Promise.all([list.get(), list.get(), list.get()]);
    assert.deepEqual(answers, [1, 1, 1]);
    assert.equal(builds, 1);
  });

  test('when old: the saved list is answered at once and a fresh one is built in the background', async () => {
    let builds = 0;
    const list = savedList(async () => { builds += 1; return builds; }, 0);
    assert.equal(await list.get(), 1);
    await tick();
    assert.equal(await list.get(), 1, 'still the saved copy, without waiting');
    await tick();
    assert.equal(await list.get(), 2, 'the fresh copy from the background build');
  });

  test('a failed rebuild keeps the saved list; a failed first build is reported', async () => {
    let fail = false;
    const list = savedList(async () => { if (fail) throw new Error('service down'); return 'good'; }, 0);
    assert.equal(await list.get(), 'good');
    fail = true;
    assert.equal(await list.get(), 'good');
    await tick();
    assert.equal(await list.get(), 'good');
    const empty = savedList(async () => { throw new Error('service down'); }, 0);
    await assert.rejects(empty.get(), /service down/);
  });
});

describe('photo reads', () => {
  test('never more than the limit at once, and every read finishes', async () => {
    const limited = limitTo(2);
    let running = 0;
    let most = 0;
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        limited(async () => {
          running += 1;
          most = Math.max(most, running);
          await tick();
          running -= 1;
          return i;
        }),
      ),
    );
    assert.deepEqual(results, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(most, 2);
  });

  test('a failed read frees its place for the next one', async () => {
    const limited = limitTo(1);
    const first = limited(async () => { throw new Error('missing'); });
    const second = limited(async () => 'ok');
    await assert.rejects(first, /missing/);
    assert.equal(await second, 'ok');
  });
});
