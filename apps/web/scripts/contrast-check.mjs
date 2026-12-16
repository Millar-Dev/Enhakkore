#!/usr/bin/env node
/**
 * WCAG contrast check for the website design tokens.
 *
 * Reads the token values straight from src/app/globals.css (the light :root
 * block, the [data-theme='dark'] block and the legacy @theme names), checks
 * every text/background pair the design system promises, prints a Markdown
 * table and exits non-zero if any pair misses its target.
 *
 *   node apps/web/scripts/contrast-check.mjs          # table
 *   node apps/web/scripts/contrast-check.mjs --json   # machine-readable
 *
 * Targets: 4.5:1 for normal text (AA), 3:1 for large text, icons and control
 * outlines (AA, SC 1.4.11).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../src/app/globals.css'), 'utf8');

function block(startPattern) {
  const start = css.search(startPattern);
  if (start < 0) throw new Error(`block not found: ${startPattern}`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') { depth -= 1; if (depth === 0) return css.slice(open + 1, i); }
  }
  throw new Error('unbalanced');
}

function vars(text) {
  const out = {};
  for (const m of text.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-f]{6})\b/gi)) out[m[1]] = m[2].toLowerCase();
  return out;
}

const light = vars(block(/:root,\s*\[data-theme='light'\]\s*\{\s*color-scheme:\s*light/));
const dark = { ...light, ...vars(block(/:root\[data-theme='dark'\],\s*\[data-theme='dark'\],\s*\.bg-ds-ground\s*\{/)) };
// Legacy names now point at semantic tokens (--color-x: var(--ds-y)), so they are checked in both themes.
const legacyMap = Object.fromEntries([...block(/@theme\s*\{\s*\/\* --- Legacy colour names/).matchAll(/--(color-[a-z0-9-]+)\s*:\s*var\(--(ds-[a-z-]+)\)/g)].map((m) => [m[1], m[2]]));
light.white = '#ffffff'; dark.white = '#ffffff';

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** [foreground, background, minimum, what it is] — names are --ds-* without the prefix. */
const SEMANTIC = [
  ['ds-ink', 'ds-surface', 4.5, 'Body text on the page'],
  ['ds-ink', 'ds-surface-raised', 4.5, 'Body text on cards and bars'],
  ['ds-ink', 'ds-surface-sunken', 4.5, 'Text in wells and inputs'],
  ['ds-ink-muted', 'ds-surface', 4.5, 'Secondary text on the page'],
  ['ds-ink-muted', 'ds-surface-raised', 4.5, 'Secondary text on cards'],
  ['ds-ink-muted', 'ds-surface-sunken', 4.5, 'Secondary text in wells'],
  ['ds-primary-strong', 'ds-surface', 4.5, 'Gold as link text on the page'],
  ['ds-primary-strong', 'ds-surface-raised', 4.5, 'Gold as link text on cards'],
  ['ds-ink-soft', 'ds-surface-raised', 4.5, 'Soft body text on cards'],
  ['white', 'ds-ground', 4.5, 'White type on the always-dark navy band'],
  ['ds-surface', 'ds-success', 4.5, 'Label on a success fill'],
  ['ds-surface', 'ds-danger', 4.5, 'Label on a danger fill'],
  ['ds-primary-ink', 'ds-primary', 4.5, 'Label on a primary button'],
  ['ds-primary-ink', 'ds-primary-hover', 4.5, 'Label on a hovered primary button'],
  ['ds-primary-strong', 'ds-primary-soft', 4.5, 'Active chip / selected tab label'],
  ['ds-accent-coral-ink', 'ds-surface', 4.5, 'Coral text on the page'],
  ['ds-accent-coral-ink', 'ds-accent-coral-soft', 4.5, 'Coral badge'],
  ['ds-accent-citrus-ink', 'ds-accent-citrus-soft', 4.5, 'Citrus badge'],
  ['ds-accent-sky-ink', 'ds-accent-sky-soft', 4.5, 'Sky badge'],
  ['ds-accent-lavender-ink', 'ds-accent-lavender-soft', 4.5, 'Lavender badge'],
  ['ds-on-accent', 'ds-accent-coral', 4.5, 'Ink on a coral fill'],
  ['ds-on-accent', 'ds-accent-citrus', 4.5, 'Ink on a citrus fill'],
  ['ds-on-accent', 'ds-accent-sky', 4.5, 'Ink on a sky fill'],
  ['ds-on-accent', 'ds-accent-lavender', 4.5, 'Ink on a lavender fill'],
  ['ds-success', 'ds-surface-raised', 4.5, 'Success text'],
  ['ds-success', 'ds-success-soft', 4.5, 'Success badge'],
  ['ds-warning', 'ds-surface-raised', 4.5, 'Warning text'],
  ['ds-warning', 'ds-warning-soft', 4.5, 'Warning badge'],
  ['ds-danger', 'ds-surface-raised', 4.5, 'Error text'],
  ['ds-danger', 'ds-danger-soft', 4.5, 'Error badge'],
  ['ds-line-strong', 'ds-surface-raised', 3, 'Control outline (non-text)'],
  ['ds-focus', 'ds-surface', 3, 'Focus ring (non-text)'],
  ['ds-focus', 'ds-surface-raised', 3, 'Focus ring on cards (non-text)'],
];

/** Legacy names as older pages pair them, after the navy/gold codemod (fills carry --ds-primary-ink). */
const LEGACY = [
  ['color-ink', 'color-paper', 4.5, 'text-ink on bg-paper'],
  ['color-ink-soft', 'color-paper', 4.5, 'text-ink-soft on bg-paper'],
  ['color-ink-muted', 'color-paper', 4.5, 'text-ink-muted on bg-paper'],
  ['color-ink-muted', 'color-sand', 4.5, 'text-ink-muted on bg-sand'],
  ['color-ink-muted', 'color-cream', 4.5, 'text-ink-muted on the page'],
  ['color-acacia-700', 'color-paper', 4.5, 'Headings (text-acacia-700) on bg-paper'],
  ['color-acacia-700', 'color-sand', 4.5, 'Headings on bg-sand'],
  ['color-clay-600', 'color-paper', 4.5, 'Gold text (text-clay-600) on bg-paper'],
  ['color-clay-700', 'color-clay-50', 4.5, 'text-clay-700 on bg-clay-50'],
  ['color-safari-700', 'color-safari-50', 4.5, 'text-safari-700 on bg-safari-50'],
  ['color-danger', 'color-paper', 4.5, 'text-danger on bg-paper'],
  ['color-danger', 'color-danger-soft', 4.5, 'text-danger on bg-danger-soft'],
  ['color-warning', 'color-paper', 4.5, 'text-warning on bg-paper'],
];
const LEGACY_FILLS = [
  ['ds-primary-ink', 'color-acacia-600', 'Label on bg-acacia-600 (buttons, active chips)'],
  ['ds-primary-ink', 'color-clay-400', 'Label on bg-clay-400 (accent fill)'],
  ['ds-primary-ink', 'color-acacia-500', 'Label on bg-acacia-500'],
];

const rows = [];
for (const [theme, set] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg, min, what] of SEMANTIC) {
    const a = set[fg]; const b = set[bg];
    if (!a || !b) throw new Error(`missing token ${!a ? fg : bg} (${theme})`);
    const r = ratio(a, b);
    rows.push({ theme, fg: `--${fg}`, bg: `--${bg}`, a, b, ratio: r, min, pass: r >= min, what });
  }
}
const pick = (set, name) => set[legacyMap[name] ?? name];
for (const [theme, set] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg, min, what] of [...LEGACY, ...LEGACY_FILLS.map(([f, b, w]) => [f, b, 4.5, w])]) {
    const a = pick(set, fg); const b = pick(set, bg);
    if (!a || !b) throw new Error(`missing legacy token ${!a ? fg : bg}`);
    const r = ratio(a, b);
    rows.push({ theme: `legacy (${theme})`, fg: `--${fg}`, bg: `--${bg}`, a, b, ratio: r, min, pass: r >= min, what });
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log('| Theme | Foreground | Background | Ratio | Target | Result | Use |');
  console.log('|---|---|---|---:|---:|---|---|');
  for (const r of rows) console.log(`| ${r.theme} | \`${r.fg}\` ${r.a} | \`${r.bg}\` ${r.b} | ${r.ratio.toFixed(2)} | ${r.min} | ${r.pass ? 'pass' : '**FAIL**'} | ${r.what} |`);
  const failed = rows.filter((r) => !r.pass).length;
  console.log(`\n${rows.length} pairs checked, ${failed} failed.`);
}
process.exit(rows.every((r) => r.pass) ? 0 : 1);
