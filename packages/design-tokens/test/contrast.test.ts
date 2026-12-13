import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contrastRatio, themes } from '../src/index';

/** Text pairs every screen relies on must meet WCAG AA (4.5:1 body text). */
const pairs: [keyof (typeof themes)['light'], keyof (typeof themes)['light'], number][] = [
  ['text', 'background', 4.5],
  ['text', 'surface', 4.5],
  ['textMuted', 'surface', 4.5],
  ['onPrimary', 'primary', 4.5],
  ['onHeader', 'header', 4.5],
  ['onAccent', 'accent', 4.5],
  ['tabActive', 'tabBar', 4.5],
  ['danger', 'surface', 4.5],
  ['onHighlight', 'highlight', 4.5],
  ['highlightText', 'surface', 4.5],
  ['textMuted', 'background', 4.5],
  ['onHighlight', 'gradientStart', 4.5],
  ['onHighlight', 'gradientEnd', 4.5],
];

for (const name of ['light', 'dark'] as const) {
  for (const [fg, bg, min] of pairs) {
    test(`${name}: ${fg} on ${bg} ≥ ${min}`, () => {
      const ratio = contrastRatio(themes[name][fg], themes[name][bg]);
      assert.ok(ratio >= min, `${themes[name][fg]} on ${themes[name][bg]} is ${ratio.toFixed(2)}`);
    });
  }
}
