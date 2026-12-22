import { contrastRatio } from '../index';

/**
 * Enhakkore redesign foundations, Stage 1 (docs/redesign/FOUNDATIONS.md).
 *
 * One set of values for the website and the phone app. Nothing imports this yet:
 * both products still use their current colours, type and icons until the later
 * redesign stages switch screens over, one approved stage at a time.
 *
 * Rules the values carry:
 *  - Raspberry is the same colour in light and dark. It is for actions, the
 *    current tab, likes and progress, never for small text.
 *  - Light is pure white, dark is deep charcoal. Only surfaces and text change.
 */
export const raspberry = { base: '#E0186B', pressed: '#C2125B', tintLight: '#FCE7F0', tintDark: '#3B1D2A', on: '#FFFFFF' } as const;

/** Words and icons on a photo, over a shade dark enough to read them. The same in both themes. */
export const onPhoto = { text: '#FFFFFF', shade: '#0C0C0E' } as const;

export type RedesignTheme = 'light' | 'dark';

export interface Palette {
  /** Page background. */
  background: string;
  /** Cards and grouped areas. */
  surface: string;
  /** Sheets, menus and dialogs. */
  raised: string;
  /** Quiet areas that separate without a line. */
  quiet: string;
  /** Neutral buttons, switch tracks, skeletons. */
  fill: string;
  /** The selected part of a segmented control. */
  segment: string;
  /** Hairline dividers. Decorative only: never the sole edge of a control. */
  hairline: string;
  /** Outline of a control (3:1 on every surface). */
  control: string;
  text: string;
  textSecondary: string;
  /** Helper text and placeholders. Still 4.5:1. */
  textHelper: string;
  accent: string;
  accentPressed: string;
  accentTint: string;
  onAccent: string;
  success: string;
  successTint: string;
  warning: string;
  warningTint: string;
  error: string;
  errorTint: string;
  info: string;
  infoTint: string;
  /** Behind sheets and dialogs. */
  scrim: string;
}

export const palettes: Record<RedesignTheme, Palette> = {
  light: {
    background: '#FFFFFF', surface: '#FFFFFF', raised: '#FFFFFF', quiet: '#F5F5F6', fill: '#ECECEE', segment: '#FFFFFF',
    hairline: 'rgba(23,24,27,0.1)', control: '#85888F',
    text: '#17181B', textSecondary: '#55575F', textHelper: '#6B6E77',
    accent: raspberry.base, accentPressed: raspberry.pressed, accentTint: raspberry.tintLight, onAccent: raspberry.on,
    success: '#16784B', successTint: '#E4F3EA', warning: '#9A5B00', warningTint: '#FCF0DC',
    error: '#C2321F', errorTint: '#FBE9E5', info: '#1F66B8', infoTint: '#E6F0FA',
    scrim: 'rgba(23,24,27,0.46)',
  },
  dark: {
    background: '#17181B', surface: '#1F2024', raised: '#292A2F', quiet: '#1F2024', fill: '#2E3035', segment: '#4A4C54',
    hairline: 'rgba(246,246,247,0.11)', control: '#74777F',
    text: '#F6F6F7', textSecondary: '#B9BBC2', textHelper: '#9A9CA5',
    accent: raspberry.base, accentPressed: raspberry.pressed, accentTint: raspberry.tintDark, onAccent: raspberry.on,
    success: '#5FC492', successTint: '#1C3228', warning: '#F0B454', warningTint: '#382B17',
    error: '#FF8E7A', errorTint: '#3C221D', info: '#7DB5F2', infoTint: '#1B2C3F',
    scrim: 'rgba(0,0,0,0.6)',
  },
};

/** Pairs that carry words: 4.5:1 (WCAG AA). */
export const TEXT_PAIRS: readonly (readonly [keyof Palette, keyof Palette])[] = [
  ...(['text', 'textSecondary', 'textHelper'] as const).flatMap((t) => (['background', 'surface', 'raised', 'quiet'] as const).map((s) => [t, s] as const)),
  ['text', 'fill'], ['textSecondary', 'fill'], ['text', 'segment'], ['text', 'accentTint'],
  ['onAccent', 'accent'], ['onAccent', 'accentPressed'],
  ...(['success', 'warning', 'error', 'info'] as const).flatMap((t) => [[t, 'background'], [t, 'surface'], [t, 'raised'], [t, `${t}Tint`]] as const),
];

/** Icons, marks, outlines and focus rings: 3:1 (WCAG 1.4.11). */
export const MARK_PAIRS: readonly (readonly [keyof Palette, keyof Palette])[] = [
  ['accent', 'background'], ['accent', 'surface'], ['accent', 'raised'], ['accent', 'quiet'],
  ['control', 'background'], ['control', 'surface'], ['control', 'raised'], ['control', 'quiet'],
];

/** Every pair below its minimum, for the contrast test and for the design page. */
export function contrastFailures(theme: RedesignTheme): string[] {
  const p = palettes[theme];
  const check = (pairs: typeof TEXT_PAIRS, min: number) =>
    pairs.filter(([a, b]) => contrastRatio(p[a], p[b]) < min).map(([a, b]) => `${theme}: ${a} on ${b} is ${contrastRatio(p[a], p[b]).toFixed(2)}, needs ${min}`);
  return [...check(TEXT_PAIRS, 4.5), ...check(MARK_PAIRS, 3)];
}

/** Steps of 4. */
export const spacing = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48, 18: 72 } as const;

/** Four corners only: photos in rows, controls, large media, sheets. */
export const corner = { photo: 10, control: 12, media: 16, sheet: 22 } as const;

/** Smallest touch area, and the height of a main button. */
export const target = { min: 44, button: 48 } as const;

export interface TypeRole {
  size: number;
  /** Largest size on a wide website page, when it grows. */
  sizeWide?: number;
  lineHeight: number;
  /** Website weight: Mona Sans is a variable font there. */
  weight: number;
  /** Website width in percent (75 to 125). */
  width: number;
  /** In em. */
  tracking: number;
  /** The phone app has no variable fonts, so it uses the nearest single file. */
  app: keyof typeof appFonts;
}

/** Phone app font families. The files are listed in apps/native/src/redesign/fonts.ts. */
export const appFonts = {
  regular: 'MonaSans-Regular',
  medium: 'MonaSans-Medium',
  semibold: 'MonaSans-SemiBold',
  bold: 'MonaSans-Bold',
  /** Narrow cut, so six tab labels fit at 12 points without shrinking. */
  tab: 'EnhakkoreTab-SemiBold',
} as const;

/** Nothing is smaller than 13, except the six tab labels at 12. */
export const typeRoles = {
  pageTitle: { size: 32, sizeWide: 50, lineHeight: 1.08, weight: 680, width: 108, tracking: -0.026, app: 'bold' },
  screenTitle: { size: 25, lineHeight: 1.2, weight: 700, width: 108, tracking: -0.02, app: 'bold' },
  section: { size: 19, lineHeight: 1.3, weight: 680, width: 104, tracking: 0, app: 'bold' },
  cardTitle: { size: 16, lineHeight: 1.3, weight: 640, width: 100, tracking: 0, app: 'semibold' },
  body: { size: 16, sizeWide: 17, lineHeight: 1.5, weight: 400, width: 100, tracking: 0, app: 'regular' },
  button: { size: 16, lineHeight: 1.25, weight: 620, width: 100, tracking: 0, app: 'semibold' },
  supporting: { size: 14, lineHeight: 1.45, weight: 400, width: 100, tracking: 0, app: 'regular' },
  small: { size: 13, lineHeight: 1.4, weight: 580, width: 100, tracking: 0, app: 'medium' },
  tab: { size: 12, lineHeight: 1.3, weight: 560, width: 75, tracking: 0, app: 'tab' },
} as const satisfies Record<string, TypeRole>;

/**
 * Springs, as stiffness and damping with a mass of 1. A spring can be caught,
 * redirected or reversed at any moment, which is what makes motion interruptible.
 */
export const springs = {
  /** Tabs, switches and small notes. */
  marker: { stiffness: 420, damping: 36 },
  /** Sheets and menus. */
  sheet: { stiffness: 380, damping: 36 },
  /** Opening a card or a page, and dragging it away. */
  screen: { stiffness: 340, damping: 34 },
  /** Pull to refresh and the end of a list. */
  release: { stiffness: 300, damping: 30 },
} as const;

/** Milliseconds, for changes with no travel: press, colour, icon fill, theme. */
export const fades = { press: 160, change: 240, theme: 320, reduced: 140 } as const;

/** Deleting takes a deliberate hold; letting go early cancels it. */
export const holdToDelete = 1000;
