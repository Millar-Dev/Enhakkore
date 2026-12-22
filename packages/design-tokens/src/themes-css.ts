import type { ThemeColors, ThemeName } from './index';
import { colourThemes, type ColourThemeId } from './themes';

/**
 * The website's colour themes as CSS variables: apps/web/src/app/themes.css.
 * What each role is for is explained in apps/web/postcss/theme-roles.cjs.
 *
 * Champagne Night in light mode is not here on purpose. It is the website's own
 * colours, and with no variables set every rule falls back to them.
 */

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a: string, b: string, share: number) => `#${rgb(a).map((v, i) => Math.round(v * (1 - share) + rgb(b)[i] * share).toString(16).padStart(2, '0')).join('')}`;
type Roles = Record<string, string>;

/** Words, lines and controls on a page or card. */
function onPage(c: ThemeColors, light: boolean): Roles {
  return {
    ink: c.text, soft: mix(c.text, c.textMuted, 0.35), muted: c.textMuted, faint: c.textFaint,
    acc: c.highlightText, fill: c.gold, on: c.onGold, white: '#FFFFFF',
    line: c.border, line2: mix(c.border, c.borderControl, 0.35), hair: light ? 'rgb(0 0 0 / 0.09)' : 'rgb(255 255 255 / 0.12)', dline: c.text, knock: c.surface,
    ok: c.success, bad: c.danger, warn: c.warning, info: c.info,
    // Dark controls stay dark on a light page and turn light on a dark one.
    solid: c.primary, son: c.onPrimary, pill: c.primary, pon: c.onPrimary,
  };
}

/** The same on a band that is dark in both modes: the theme's dark colours. */
function onBand(d: ThemeColors): Roles {
  return {
    ...onPage(d, false), acc: d.headerAccent, dline: d.border, knock: d.text,
    solid: d.gold, son: d.onGold, pill: d.surfaceRaised, pon: d.text,
  };
}

const vars = (prefix: string, roles: Roles) => Object.entries(roles).map(([k, v]) => `--${prefix}-${k}: ${v};`).join(' ');

function block(id: ColourThemeId, mode: ThemeName): string {
  const light = mode === 'light';
  const modes = colourThemes[id] as Partial<Record<ThemeName, ThemeColors>>;
  const c = modes[mode]!;
  const d = modes.dark!;
  const l = onPage(c, light);
  const band = onBand(d);
  return [
    `color-scheme: ${mode};`,
    `--page: ${c.background}; --surface: ${c.surface}; --tint: ${c.surfaceRaised}; --atint: ${c.goldSoft}; --track: ${light ? mix(c.border, c.borderControl, 0.2) : c.skeletonHighlight}; --mid: ${c.borderControl}; --field: ${c.borderControl};`,
    `--n0: ${d.background}; --n1: ${d.surface}; --n2: ${d.surfaceRaised}; --n3: ${mix(d.surfaceRaised, d.borderControl, 0.3)};`,
    `--ok-tint: ${c.successSurface}; --bad-tint: ${c.dangerSurface}; --warn-tint: ${c.warningSurface};`,
    `--t-ok-line: ${mix(c.successSurface, c.success, 0.3)}; --t-bad-line: ${mix(c.dangerSurface, c.danger, 0.3)}; --t-warn-line: ${mix(c.warningSurface, c.warning, 0.3)};`,
    // Soft light around gold buttons. Black and white have none.
    `--glow: ${id === 'monochrome' ? '#000000' : c.gold};`,
    // Red and green fills with white words: the same two in every theme.
    '--bad-fill: #C81E1E; --ok-fill: #15753A; --r-on: #FFFFFF;',
    vars('l', l),
    vars('d', band),
    ...Object.keys(l).map((k) => `--t-${k}: var(--l-${k});`),
  ].join('\n  ');
}

/** A bar or header marked `th-bar` is part of the page: white with dark words in light mode, not a dark band. */
function bar(id: ColourThemeId): string {
  const c = (colourThemes[id] as Partial<Record<ThemeName, ThemeColors>>).light!;
  const l = { ...onPage(c, true), white: c.text, knock: c.surface };
  return [
    `--n0: ${c.surface}; --n1: ${c.surface}; --n2: ${c.surfaceRaised}; --n3: ${c.surfaceRaised};`,
    vars('d', l),
    ...Object.keys(l).map((k) => `--t-${k}: var(--d-${k});`),
  ].join('\n  ');
}

export function themesCss(): string {
  const out = [
    '/* Made by packages/design-tokens (npm run themes:css). Do not edit: change src/themes.ts there. */',
  ];
  const rule = (selector: string, body: string) => `${selector} {\n  ${body}\n}`;
  const roles = Object.keys(onPage(colourThemes.monochrome.light, true));
  // For words over a dark picture or drawing that is a separate element behind them.
  out.push(rule('.th-dark', roles.map((k) => `--t-${k}: var(--d-${k});`).join('\n  ')));
  const system = (css: string) => `@media (prefers-color-scheme: dark) {\n${css}\n}`;
  // A white tile for a logo or club crest made for white paper.
  out.push(rule('.th-paper', 'background-color: #FFFFFF;'));
  // The words an empty box shows: half strength is too pale. (Champagne Night in light mode keeps its own.)
  const hint = 'color: color-mix(in srgb, currentcolor 66%, transparent);';
  out.push(rule(":root:is(:not([data-palette='champagne-night']), [data-theme='dark']) ::placeholder", hint));
  out.push(system(rule(":root:not([data-theme='light']) ::placeholder", hint)));
  for (const id of Object.keys(colourThemes) as ColourThemeId[]) {
    const modes = colourThemes[id] as Partial<Record<ThemeName, ThemeColors>>;
    const root = `:root[data-palette='${id}']`;
    if (!modes.light) {
      out.push(rule(root, block(id, 'dark')));
      continue;
    }
    if (id !== 'champagne-night') {
      out.push(rule(`${root}:not([data-theme='dark'])`, block(id, 'light')));
      out.push(rule(`${root}:not([data-theme='dark']) .th-bar`, bar(id)));
      // A search field in it would be white on white.
      out.push(rule(`${root}:not([data-theme='dark']) .th-bar :is(form, label).bg-white`, `box-shadow: inset 0 0 0 1px ${onPage(modes.light, true).line2};`));
    }
    out.push(rule(`${root}[data-theme='dark']`, block(id, 'dark')));
    // "System" sets no data-theme: the device decides. (Dark first, so its bars must be set back.)
    const sys = `${root}:not([data-theme='light'], [data-theme='dark'])`;
    out.push(system(`${rule(sys, block(id, 'dark'))}\n${rule(`${sys} .th-bar`, [
      '--n0: ' + modes.dark!.background + '; --n1: ' + modes.dark!.surface + '; --n2: ' + modes.dark!.surfaceRaised + ';',
      vars('d', onBand(modes.dark!)),
      ...Object.keys(onBand(modes.dark!)).map((k) => `--t-${k}: var(--d-${k});`),
    ].join('\n  '))}`));
  }
  return `${out.join('\n\n')}\n`;
}
