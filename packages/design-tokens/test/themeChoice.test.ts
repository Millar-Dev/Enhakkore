import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { themeBootScript, themeChoiceFrom, themeChoices, themeFor, themeKeys } from '../src/redesign/index';

test('nothing saved, or anything unknown, follows the device', () => {
  for (const bad of [undefined, null, '', 'system', 'DARK', 'blue', 1, {}]) assert.equal(themeChoiceFrom(bad), 'system');
  assert.deepEqual(themeChoices.map(themeChoiceFrom), ['light', 'dark', 'system']);
});

test('Light and Dark win over the device; System is the device', () => {
  assert.deepEqual(themeChoices.map((c) => [themeFor(c, false), themeFor(c, true)]), [['light', 'light'], ['dark', 'dark'], ['light', 'dark']]);
});

test('the script the website runs before its first paint sets only a known choice, and never throws', () => {
  const run = (getItem: (key: string) => string | null) => {
    const dataset: Record<string, string> = {};
    vm.runInNewContext(themeBootScript, { localStorage: { getItem }, document: { documentElement: { dataset } } });
    return dataset.theme;
  };
  const saved = (value: string | null) => run((key) => (key === themeKeys.web ? value : null));
  assert.deepEqual(['light', 'dark', 'system', 'x"onload=1', '', null].map(saved), ['light', 'dark', undefined, undefined, undefined, undefined]);
  assert.equal(run(() => { throw new Error('blocked'); }), undefined);
  assert.ok(!themeBootScript.includes('<'), 'it is written into the page as it is');
});
