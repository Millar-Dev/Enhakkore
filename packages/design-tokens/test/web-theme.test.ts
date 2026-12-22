import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { THEME_IDS } from '../../shared/src/themes';
import { themesCss } from '../src/themes-css';
import { GUEST, colourBootScript, colourKeys, newest, settle } from '../src/web-theme';

const answer = (enabled: readonly string[], mine?: string | null, version = 1) => ({ enabled: [...enabled] as never, default: 'monochrome' as const, version, ...(mine === undefined ? {} : { mine: mine as never }) });

/** Runs the page's first script as a browser would. */
function boot(page: { enabled: string[]; version: number } | null, saved: Record<string, string> | 'refused') {
  const dataset: Record<string, string> = { palette: 'monochrome' };
  const kept = saved === 'refused' ? {} : { ...saved };
  const localStorage = saved === 'refused'
    ? { getItem() { throw new Error('no storage'); }, setItem() { throw new Error('no storage'); } }
    : { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; } };
  vm.runInNewContext(colourBootScript(page as never), { localStorage, document: { documentElement: { dataset } } });
  return { dataset, kept };
}

describe('the script before the first paint', () => {
  const all = { enabled: [...THEME_IDS] as string[], version: 2 };
  test('new visitors, unknown values and blocked storage get Monochrome', () => {
    for (const saved of [{}, { [colourKeys.theme]: 'neon' }, { [colourKeys.theme]: '"><script>' }, 'refused'] as const) assert.equal(boot(all, saved as never).dataset.palette, 'monochrome');
  });
  test('a saved theme and mode are there from the first frame', () => {
    assert.deepEqual(boot(all, { [colourKeys.theme]: 'raspberry', 'enhakkore.theme': 'dark' }).dataset, { palette: 'raspberry', theme: 'dark' });
  });
  test('a theme that is switched off is not shown even once', () => {
    assert.equal(boot({ enabled: ['monochrome'], version: 3 }, { [colourKeys.theme]: 'raspberry' }).dataset.palette, 'monochrome');
  });
  test('the newer list wins: a page kept from before the change, or a browser that has not heard', () => {
    const off = JSON.stringify({ enabled: ['monochrome'], version: 3 });
    assert.equal(boot(all, { [colourKeys.theme]: 'raspberry', [colourKeys.list]: off }).dataset.palette, 'monochrome');
    const on = JSON.stringify({ enabled: THEME_IDS, version: 2 });
    const r = boot({ enabled: ['monochrome'], version: 3 }, { [colourKeys.theme]: 'raspberry', [colourKeys.list]: on });
    assert.equal(r.dataset.palette, 'monochrome');
    assert.deepEqual(JSON.parse(r.kept[colourKeys.list]!), { enabled: ['monochrome'], version: 3 });
  });
  test('damaged storage does not stop it', () => {
    assert.equal(boot(all, { [colourKeys.theme]: 'raspberry', [colourKeys.list]: '{oops' }).dataset.palette, 'raspberry');
    assert.equal(boot(null, { [colourKeys.theme]: 'raspberry', [colourKeys.list]: '{"enabled":5,"version":9}' }).dataset.palette, 'raspberry');
  });
  test('it is safe to write into a page', () => assert.ok(!colourBootScript(all as never).includes('<')));
});

describe('after the API has answered', () => {
  const all = [...THEME_IDS];
  const at = (local: unknown, unsent: string | null, userId: string | null) => ({ local, unsent, userId });
  test('signed out: this device, while its theme is available', () => {
    assert.deepEqual(settle(at('raspberry', GUEST, null), answer(all)), { show: 'raspberry', send: null });
    assert.deepEqual(settle(at('raspberry', GUEST, null), answer(['monochrome'])), { show: 'monochrome', send: null });
    assert.deepEqual(settle(at(null, null, null), answer(all)), { show: 'monochrome', send: null });
  });
  test('the account decides on every device', () => {
    assert.deepEqual(settle(at('monochrome', null, 'u1'), answer(all, 'raspberry')), { show: 'raspberry', send: null });
    assert.deepEqual(settle(at('champagne-night', GUEST, 'u1'), answer(all, 'raspberry')), { show: 'raspberry', send: null });
  });
  test('a choice the account does not have yet is sent', () => {
    assert.deepEqual(settle(at('raspberry', 'u1', 'u1'), answer(all, 'champagne-night')), { show: 'raspberry', send: 'raspberry' });
    assert.deepEqual(settle(at('raspberry', GUEST, 'u1'), answer(all, null)), { show: 'raspberry', send: 'raspberry' });
  });
  test("somebody else's choice on the same browser is neither shown nor saved for the next person", () => {
    assert.deepEqual(settle(at('raspberry', null, 'u2'), answer(all, null)), { show: 'monochrome', send: null });
    assert.deepEqual(settle(at('raspberry', 'u1', 'u2'), answer(all, null)), { show: 'monochrome', send: null });
  });
  test('switched off while in use: Monochrome, also saved on the account', () => {
    assert.deepEqual(settle(at('raspberry', 'u1', 'u1'), answer(['monochrome'], 'monochrome')), { show: 'monochrome', send: 'monochrome' });
    assert.deepEqual(settle(at('raspberry', null, 'u1'), answer(['monochrome'], 'monochrome')), { show: 'monochrome', send: null });
  });
  test('lists from different moments', () => {
    assert.equal(newest(null, null), null);
    assert.equal(newest({ enabled: ['monochrome'], version: 5 }, { enabled: THEME_IDS, version: 4 })!.version, 5);
    assert.deepEqual(newest(null, { enabled: ['raspberry', 'x'], version: 1 }), { enabled: ['monochrome', 'raspberry'], version: 1 });
  });
});

test('the website stylesheet is the one made from these colours', () => {
  const css = readFileSync(new URL('../../../apps/web/src/app/themes.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(css, themesCss(), 'Run "npm run themes:css" in packages/design-tokens.');
});
