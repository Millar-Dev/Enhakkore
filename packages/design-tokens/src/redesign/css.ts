import { corner, fades, palettes, spacing, springs, target, typeRoles, type RedesignTheme, type TypeRole } from './tokens';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const colours = (t: RedesignTheme, pad: string) =>
  [`${pad}color-scheme: ${t};`, ...Object.entries(palettes[t]).map(([k, v]) => `${pad}--en-${kebab(k)}: ${v};`)].join('\n');

const SUBSETS = [
  ['vietnamese', 'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB'],
  ['latin-ext', 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF'],
  ['latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD'],
] as const;

/** The website's copy of the tokens. Written to apps/web/src/app/redesign.css by `npm run redesign:css`. */
export function redesignCss(): string {
  const faces = SUBSETS.map(([n, r]) => `@font-face {
  font-family: "Mona Sans";
  font-style: normal;
  font-weight: 200 900;
  font-stretch: 75% 125%;
  font-display: swap;
  src: url(/fonts/mona-sans/mona-sans-${n}.woff2) format("woff2");
  unicode-range: ${r};
}`).join('\n');
  const type = (Object.entries(typeRoles) as [string, TypeRole][]).flatMap(([k, r]) => {
    const n = `--en-type-${kebab(k)}`;
    const size = r.sizeWide ? `clamp(${r.size / 16}rem, ${(r.size / 16) * 0.8}rem + ${((r.sizeWide - r.size * 0.8) / 12.8).toFixed(3)}vw, ${r.sizeWide / 16}rem)` : `${r.size / 16}rem`;
    return [`${n}-size: ${size};`, `${n}-line: ${r.lineHeight};`, `${n}-weight: ${r.weight};`, `${n}-width: ${r.width}%;`, `${n}-tracking: ${r.tracking}em;`];
  });
  const shared = [
    '--en-font: "Mona Sans", system-ui, sans-serif;',
    ...Object.entries(spacing).map(([k, v]) => `--en-space-${k}: ${v}px;`),
    ...Object.entries(corner).map(([k, v]) => `--en-corner-${k}: ${v}px;`),
    ...Object.entries(target).map(([k, v]) => `--en-target-${k}: ${v}px;`),
    ...Object.entries(springs).map(([k, v]) => `--en-spring-${k}: ${v.stiffness} ${v.damping};`),
    ...Object.entries(fades).map(([k, v]) => `--en-fade-${k}: ${v}ms;`),
    ...type,
  ];
  return `/*
 * GENERATED from packages/design-tokens/src/redesign. Do not edit by hand:
 * change the tokens, then run "npm run redesign:css" in packages/design-tokens.
 *
 * Redesign foundations, Stage 1. No page imports this file yet.
 *
 * Theme: <html data-theme="light"> or "dark" is a person's own choice. With no
 * attribute the device decides (docs/redesign/THEME-PREFERENCE.md).
 */
${faces}

:root {
${colours('light', '  ')}
${shared.map((l) => `  ${l}`).join('\n')}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
${colours('dark', '    ')}
  }
}

:root[data-theme="dark"] {
${colours('dark', '  ')}
}
`;
}
