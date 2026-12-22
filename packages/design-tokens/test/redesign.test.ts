import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { contrastRatio } from '../src/index';
import {
  MARK_PAIRS, TEXT_PAIRS, contrastFailures, corner, filledIcons, holdToDelete, icons, palettes, raspberry, redesignCss, spacing, springs, target, typeRoles, type TypeRole,
} from '../src/redesign';

const HEX = /^#[0-9A-F]{6}$/;

for (const theme of ['light', 'dark'] as const) {
  const p = palettes[theme];
  for (const [min, pairs] of [[4.5, TEXT_PAIRS], [3, MARK_PAIRS]] as const) {
    for (const [fg, bg] of pairs) {
      test(`${theme}: ${fg} on ${bg} ≥ ${min}`, () => {
        const ratio = contrastRatio(p[fg], p[bg]);
        assert.ok(ratio >= min, `${p[fg]} on ${p[bg]} is ${ratio.toFixed(2)}`);
      });
    }
  }
}

test('contrastFailures reports nothing', () => {
  assert.deepEqual([...contrastFailures('light'), ...contrastFailures('dark')], []);
});

test('raspberry is the same in both themes, and is never a text colour', () => {
  assert.equal(palettes.light.accent, palettes.dark.accent);
  assert.equal(palettes.light.accentPressed, palettes.dark.accentPressed);
  assert.equal(palettes.light.accent, raspberry.base);
  assert.ok(!TEXT_PAIRS.some(([fg]) => fg === 'accent' || fg === 'accentPressed'));
});

test('light is pure white and dark is a neutral charcoal', () => {
  for (const k of ['background', 'surface', 'raised'] as const) assert.equal(palettes.light[k], '#FFFFFF');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(palettes.dark.background.slice(i, i + 2), 16));
  assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 6 && Math.max(r, g, b) <= 0x20);
});

test('the rejected beige, gold and orange do not come back as grounds or accents', () => {
  for (const p of Object.values(palettes)) {
    for (const k of ['background', 'surface', 'raised', 'quiet', 'fill', 'segment', 'text', 'control'] as const) {
      assert.match(p[k], HEX);
      const c = [1, 3, 5].map((i) => parseInt(p[k].slice(i, i + 2), 16));
      assert.ok(Math.max(...c) - Math.min(...c) <= 12, `${k} ${p[k]} is not neutral`);
    }
  }
});

test('both themes define exactly the same roles', () => {
  assert.deepEqual(Object.keys(palettes.light), Object.keys(palettes.dark));
});

test('nothing is smaller than 13, except the six tab labels', () => {
  for (const [k, r] of Object.entries(typeRoles) as [string, TypeRole][]) {
    assert.ok(r.size >= (k === 'tab' ? 12 : 13), `${k} is ${r.size}`);
    assert.ok(r.weight >= 200 && r.weight <= 900 && r.width >= 75 && r.width <= 125);
  }
});

test('spacing steps by 4, touch areas are at least 44, and deleting needs a one-second hold', () => {
  assert.ok(Object.entries(spacing).every(([k, v]) => v === Number(k) * 4));
  assert.ok(target.min >= 44 && target.button >= target.min);
  assert.equal(new Set(Object.values(corner)).size, 4);
  assert.equal(holdToDelete, 1000);
});

test('springs settle quickly with almost no bounce', () => {
  for (const [k, s] of Object.entries(springs)) {
    const ratio = s.damping / (2 * Math.sqrt(s.stiffness));
    assert.ok(ratio >= 0.85 && ratio <= 1.05, `${k} has damping ratio ${ratio.toFixed(2)}`);
  }
});

test('icons are plain paths, and every filled icon has an outline', () => {
  for (const [k, d] of [...Object.entries(icons), ...Object.entries(filledIcons)]) assert.match(d, /^M[\d\s.,a-zA-Z-]+$/, k);
  assert.ok(Object.keys(filledIcons).every((k) => k in icons));
});

test('the website stylesheet is up to date with the tokens', () => {
  const css = readFileSync(new URL('../../../apps/web/src/app/redesign.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(css, redesignCss(), 'Run "npm run redesign:css" in packages/design-tokens.');
});

test('the website has every font file the stylesheet names', () => {
  const urls = [...redesignCss().matchAll(/url\((\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.equal(urls.length, 3);
  for (const u of urls) assert.equal(readFileSync(new URL(`../../../apps/web/public${u}`, import.meta.url)).toString('latin1', 0, 4), 'wOF2');
});
