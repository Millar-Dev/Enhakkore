import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_THEME, THEMES, THEME_IDS, enabledThemesFrom, modeFor, themeOrDefault, type ThemeMode } from '../../shared/src/themes';
import { contrastRatio, themes, type ThemeColors } from '../src/index';
import { palettes, raspberry } from '../src/redesign/tokens';
import { colourThemes, type ColourThemeId } from '../src/themes';

const all = Object.entries(colourThemes).flatMap(([id, modes]) => Object.entries(modes).map(([mode, colors]) => ({ id: id as ColourThemeId, mode: mode as ThemeMode, colors: colors as ThemeColors })));

/** Words: 4.5:1. Outlines and marks: 3:1. */
const WORDS: [keyof ThemeColors, keyof ThemeColors][] = [
  ...(['text', 'textMuted', 'textFaint', 'highlightText', 'danger', 'success', 'warning', 'info'] as const).flatMap((t) => (['background', 'surface', 'surfaceRaised'] as const).map((s) => [t, s] as [keyof ThemeColors, keyof ThemeColors])),
  ['text', 'surfaceField'], ['textInverse', 'surfaceInverse'], ['onPrimary', 'primary'], ['onAccent', 'accent'], ['onHeader', 'header'], ['headerAccent', 'header'],
  ['tabActive', 'tabBar'], ['tabInactive', 'tabBar'], ['onGold', 'gold'], ['onGold', 'goldPressed'], ['onHighlight', 'highlight'], ['highlightText', 'goldSoft'],
  ['success', 'successSurface'], ['warning', 'warningSurface'], ['danger', 'dangerSurface'], ['info', 'infoSurface'],
  ['onStatus', 'success'], ['onStatus', 'warning'], ['onStatus', 'danger'], ['onStatus', 'info'],
];
const MARKS: [keyof ThemeColors, keyof ThemeColors][] = (['borderControl', 'borderStrong', 'focus'] as const).flatMap((t) => (['background', 'surface', 'surfaceRaised'] as const).map((s) => [t, s] as [keyof ThemeColors, keyof ThemeColors]));

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const spread = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex));

describe('the list and the colours are the same themes', () => {
  test('every listed theme has colours for exactly the modes it names, and there are no others', () => {
    assert.deepEqual(Object.keys(colourThemes), [...THEME_IDS]);
    for (const t of THEMES) assert.deepEqual(Object.keys(colourThemes[t.id]), [...t.modes], t.id);
  });

  test('every theme sets every role', () => {
    const roles = Object.keys(themes.dark).sort();
    for (const t of all) assert.deepEqual(Object.keys(t.colors).sort(), roles, `${t.id} ${t.mode}`);
  });
});

describe('the themes from before are kept', () => {
  test('Midnight Horizon is the very same colours the app has always used', () => assert.equal(colourThemes['midnight-horizon'].dark, themes.dark));
  test('Raspberry is the redesign palette', () => {
    for (const mode of ['light', 'dark'] as const) {
      const c = colourThemes.raspberry[mode];
      assert.deepEqual([c.gold, c.background, c.text], [raspberry.base, palettes[mode].background, palettes[mode].text]);
    }
  });
  test('Champagne Night keeps its ivory, ink and gold', () => {
    const { light, dark } = colourThemes['champagne-night'];
    assert.deepEqual([light.background, light.text, light.gold], ['#f7f4ee', '#0b0e16', '#d4b07a']);
    assert.deepEqual([dark.background, dark.text, dark.gold], ['#07090f', '#f4efe6', '#e3c891']);
  });
});

describe('Monochrome', () => {
  const { light, dark } = colourThemes.monochrome;
  test('is the default', () => assert.equal(DEFAULT_THEME, 'monochrome'));
  test('light is pure white with near-black words; dark is charcoal with white words', () => {
    assert.deepEqual([light.background, light.text], ['#FFFFFF', '#0A0A0A']);
    assert.deepEqual([dark.background, dark.text], ['#161616', '#FFFFFF']);
    assert.ok(contrastRatio(dark.surface, dark.background) > 1.05);
  });
  // Brand accents only. Main buttons, lines, chips, the header and the focus ring stay black and white.
  const AMBER_ROLES = ['gold', 'goldPressed', 'goldSoft', 'highlight', 'highlightText', 'tabActive', 'headerAccent'];
  test('has no colour except red, green, the warning colour and amber for brand accents', () => {
    const coloured = ['danger', 'dangerSurface', 'success', 'successSurface', 'warning', 'warningSurface', ...AMBER_ROLES];
    for (const c of [light, dark]) for (const [role, value] of Object.entries(c)) if (value.startsWith('#') && !coloured.includes(role)) assert.equal(spread(value), 0, `${role} ${value}`);
  });
  test('the accents are the logo\'s warm amber', () => {
    for (const c of [light, dark]) for (const role of AMBER_ROLES) {
      const [r, g, b] = rgb(c[role as keyof typeof c]);
      assert.ok(r > g && g > b && r - b > 20, `${role} ${c[role as keyof typeof c]} is not a warm amber`);
    }
  });
  test('main buttons and the focus ring stay black and white', () => {
    assert.deepEqual([light.primary, light.focus, dark.primary, dark.focus], ['#0A0A0A', '#0A0A0A', '#FFFFFF', '#FFFFFF']);
  });
});

for (const { id, mode, colors } of all) {
  describe(`${id} ${mode}`, () => {
    test('everything that is read is at least 4.5:1, outlines at least 3:1', () => {
      const low = [...WORDS.map((p) => [...p, 4.5] as const), ...MARKS.map((p) => [...p, 3] as const)]
        .map(([a, b, min]) => ({ a, b, min, r: contrastRatio(colors[a], colors[b]) }))
        .filter((x) => x.r < x.min)
        .map((x) => `${x.a} ${colors[x.a]} on ${x.b} ${colors[x.b]} is ${x.r.toFixed(2)}, needs ${x.min}`);
      assert.deepEqual(low, []);
    });
    test('danger is red and success is green', () => {
      const [r, g, b] = rgb(colors.danger);
      assert.ok(r > g * 1.3 && r > b * 1.3, `danger ${colors.danger}`);
      const [r2, g2, b2] = rgb(colors.success);
      assert.ok(g2 > r2 * 1.3 && g2 > b2 * 1.15, `success ${colors.success}`);
    });
  });
}

describe('rules', () => {
  test('nothing chosen, unknown or switched off means the default', () => {
    for (const v of [null, undefined, '', 'neon', 4, {}]) assert.equal(themeOrDefault(v, THEME_IDS), DEFAULT_THEME);
    assert.equal(themeOrDefault('raspberry', THEME_IDS), 'raspberry');
    assert.equal(themeOrDefault('raspberry', ['monochrome']), DEFAULT_THEME);
  });
  test('a received list is cleaned: known themes only, always with the default', () => {
    assert.deepEqual(enabledThemesFrom(['neon', 'raspberry']), ['monochrome', 'raspberry']);
    assert.deepEqual(enabledThemesFrom([]), ['monochrome']);
    assert.deepEqual(enabledThemesFrom(undefined), [...THEME_IDS]);
  });
  test('a dark-only theme stays dark on a light phone', () => {
    assert.equal(modeFor('midnight-horizon', 'light'), 'dark');
    assert.equal(modeFor('monochrome', 'light'), 'light');
  });
});
