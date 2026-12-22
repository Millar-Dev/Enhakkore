import assert from 'node:assert/strict';
import { test } from 'node:test';
import { category, contrastRatio, horizon, soft, themes, type ThemeColors } from '../src/index';

const colors = themes.dark;

/** Text pairs every screen relies on must meet WCAG AA for body text (4.5:1). */
const textPairs: [keyof ThemeColors, keyof ThemeColors][] = [
  ['text', 'background'],
  ['text', 'surface'],
  ['text', 'surfaceRaised'],
  ['text', 'surfaceField'],
  ['textMuted', 'background'],
  ['textMuted', 'surface'],
  ['textMuted', 'surfaceRaised'],
  ['textFaint', 'background'],
  ['textFaint', 'surface'],
  ['textFaint', 'surfaceRaised'],
  ['onPrimary', 'primary'],
  ['onHeader', 'header'],
  ['headerAccent', 'header'],
  ['onAccent', 'accent'],
  ['tabActive', 'tabBar'],
  ['tabInactive', 'tabBar'],
  ['danger', 'surface'],
  ['danger', 'surfaceRaised'],
  ['onHighlight', 'highlight'],
  ['highlightText', 'surface'],
  ['onHighlight', 'gradientStart'],
  ['onHighlight', 'gradientEnd'],
  ['onGold', 'gold'],
  ['onGold', 'goldPressed'],
  ['gold', 'goldSoft'],
  ['info', 'surface'],
  ['success', 'surface'],
  ['warning', 'surface'],
  ['success', 'successSurface'],
  ['warning', 'warningSurface'],
  ['danger', 'dangerSurface'],
  ['info', 'infoSurface'],
  ['onStatus', 'success'],
  ['onStatus', 'warning'],
  ['onStatus', 'danger'],
  ['onStatus', 'info'],
];

/** Control outlines, focus rings and selected icons need 3:1 against what they sit on (WCAG 1.4.11). */
const controlPairs: [keyof ThemeColors, keyof ThemeColors][] = [
  ['borderControl', 'surface'],
  ['borderControl', 'background'],
  ['borderControl', 'surfaceRaised'],
  ['borderStrong', 'surface'],
  ['focus', 'surface'],
  ['focus', 'surfaceRaised'],
  ['gold', 'tabBar'],
];

for (const [fg, bg] of textPairs) {
  test(`${fg} on ${bg} ≥ 4.5`, () => {
    const ratio = contrastRatio(colors[fg], colors[bg]);
    assert.ok(ratio >= 4.5, `${colors[fg]} on ${colors[bg]} is ${ratio.toFixed(2)}`);
  });
}

for (const [fg, bg] of controlPairs) {
  test(`${fg} against ${bg} ≥ 3`, () => {
    const ratio = contrastRatio(colors[fg], colors[bg]);
    assert.ok(ratio >= 3, `${colors[fg]} against ${colors[bg]} is ${ratio.toFixed(2)}`);
  });
}

const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** An rgba() colour laid over an opaque one, as the eye sees it. */
const over = (rgba: string, backdrop: string) => {
  const [r, g, b, a] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
  return toHex([r, g, b].map((c, i) => c * a + rgb(backdrop)[i] * (1 - a)));
};

test('text on the photo scrim reads even over a white photo (≥ 4.5)', () => {
  const worst = over(colors.scrim, '#FFFFFF');
  const ratio = contrastRatio(colors.onImage, worst);
  assert.ok(ratio >= 4.5, `${colors.onImage} on ${worst} is ${ratio.toFixed(2)}`);
});

test('soft tints are 16% of their colour over midnight', () => {
  const sources: Record<keyof typeof soft, string> = { gold: horizon.gold, success: horizon.success, warning: horizon.warning, error: horizon.error, info: horizon.info };
  for (const key of Object.keys(soft) as (keyof typeof soft)[]) {
    const expected = toHex(rgb(sources[key]).map((c, i) => c * 0.16 + rgb(horizon.midnight)[i] * 0.84));
    assert.equal(soft[key].toLowerCase(), expected, `soft.${key}`);
  }
});

for (const [key, c] of Object.entries(category)) {
  test(`category ${key}: its "on" colour reads on its fill, ivory reads on its tint, the colour shows on cards`, () => {
    assert.ok(contrastRatio(c.on, c.color) >= 4.5, `on ${c.on} / ${c.color} is ${contrastRatio(c.on, c.color).toFixed(2)}`);
    assert.ok(contrastRatio(colors.text, c.soft) >= 4.5, `ivory on ${c.soft}`);
    assert.ok(contrastRatio(c.color, colors.surface) >= 3, `${c.color} on midnight is ${contrastRatio(c.color, colors.surface).toFixed(2)}`);
    assert.ok(contrastRatio(c.color, colors.background) >= 3, `${c.color} on obsidian`);
  });
}

test('the app is dark only: light is the same object as dark', () => {
  assert.equal(themes.light, themes.dark);
});

test('every role is a colour, and none is missing', () => {
  assert.equal(Object.keys(colors).length, 46);
  for (const [role, value] of Object.entries(colors)) {
    assert.match(value, /^(#[0-9A-Fa-f]{6}|rgba\(\d+,\d+,\d+,(0|1|0?\.\d+)\))$/, role);
  }
});
