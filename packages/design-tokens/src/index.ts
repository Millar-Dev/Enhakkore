/**
 * Enhakkore design tokens — navy and beige.
 *
 * Every value is taken from the website's own stylesheet
 * (apps/web/src/app/globals.css) so the app and the site stay one brand:
 *   navy  = --color-acacia-* / --color-navy-*  (the logo's navy is #0a1a2e)
 *   beige = --color-sand* / --color-clay-50/100
 * Gold is not used as an interface colour; it appears only inside the logo
 * artwork itself.
 *
 * Plain data with no imports, so any app (React Native, web, email) can use it.
 */

export const palette = {
  navy50: '#eaf0f5',
  navy100: '#ccdbe6',
  navy300: '#6f9ab8',
  navy500: '#0e4269',
  navy600: '#082b45',
  navy700: '#0a1a2e',
  navy900: '#04121e',

  beige50: '#fdf8ec',
  beige100: '#f8f6f1',
  beige200: '#efece4',
  beige300: '#f7ecd0',
  beige400: '#e6dcc4',

  /** The logo's gold, as on the website (clay-400/600/700). */
  gold400: '#cb9a3c',
  gold600: '#8a6a1f',
  gold700: '#6a5115',
  gold200: '#e9c46a',

  ink: '#17212b',
  inkSoft: '#2c3a47',
  inkMuted: '#667085',
  inkFaint: '#98a2b3',
  line: '#e4e7ec',
  lineStrong: '#d0d5dd',
  white: '#ffffff',

  success: '#217a4d',
  warning: '#b54708',
  danger: '#b42318',
  dangerSoft: '#fef3f2',
} as const;

export type ThemeName = 'light' | 'dark';

/** Colours by role. Screens use these, never the raw palette. */
export interface ThemeColors {
  background: string;
  surface: string;
  surfaceRaised: string;
  surfaceInverse: string;
  text: string;
  textMuted: string;
  textFaint: string;
  textInverse: string;
  border: string;
  borderStrong: string;
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
  header: string;
  onHeader: string;
  tabBar: string;
  tabActive: string;
  tabInactive: string;
  success: string;
  warning: string;
  danger: string;
  dangerSurface: string;
  focus: string;
  /** Gold accent: selected chips, badges, highlights. A fill, with onHighlight text. */
  highlight: string;
  onHighlight: string;
  /** Gold text on the normal surface. */
  highlightText: string;
}

export const themes: Record<ThemeName, ThemeColors> = {
  light: {
    background: palette.beige100,
    surface: palette.white,
    surfaceRaised: palette.beige50,
    surfaceInverse: palette.navy700,
    text: palette.ink,
    textMuted: palette.inkMuted,
    textFaint: palette.inkFaint,
    textInverse: palette.beige100,
    border: palette.beige200,
    borderStrong: palette.lineStrong,
    primary: palette.navy700,
    onPrimary: palette.beige100,
    accent: palette.beige300,
    onAccent: palette.navy700,
    header: palette.navy700,
    onHeader: palette.beige100,
    tabBar: palette.white,
    tabActive: palette.navy700,
    tabInactive: palette.inkMuted,
    success: palette.success,
    warning: palette.warning,
    danger: palette.danger,
    dangerSurface: palette.dangerSoft,
    focus: palette.navy500,
    highlight: palette.gold400,
    onHighlight: palette.navy700,
    highlightText: palette.gold700,
  },
  dark: {
    background: palette.navy900,
    surface: palette.navy700,
    surfaceRaised: palette.navy600,
    surfaceInverse: palette.beige100,
    text: palette.beige100,
    textMuted: palette.navy100,
    textFaint: palette.navy300,
    textInverse: palette.navy700,
    border: palette.navy600,
    borderStrong: palette.navy500,
    primary: palette.beige300,
    onPrimary: palette.navy700,
    accent: palette.navy600,
    onAccent: palette.beige100,
    header: palette.navy900,
    onHeader: palette.beige100,
    tabBar: palette.navy700,
    tabActive: palette.beige300,
    tabInactive: palette.navy300,
    success: '#4cc38a',
    warning: '#f5a524',
    danger: '#f97066',
    dangerSurface: '#3a1210',
    focus: palette.beige300,
    highlight: palette.gold400,
    onHighlight: palette.navy700,
    highlightText: palette.gold200,
  },
};

/** 4-point spacing scale. */
export const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;

/** Matches the website: cards 16, fields 10, pills fully rounded. */
export const radius = { field: 10, card: 16, sheet: 24, pill: 999 } as const;

/**
 * Font families, as used on the website. The app bundles these files; the
 * names here are the keys they are loaded under.
 */
export const fonts = {
  body: 'PlusJakartaSans',
  bodyMedium: 'PlusJakartaSans-Medium',
  bodySemibold: 'PlusJakartaSans-SemiBold',
  bodyBold: 'PlusJakartaSans-Bold',
  display: 'CormorantGaramond-SemiBold',
  gaming: 'Rajdhani-SemiBold',
} as const;

/** Type scale in points; apps apply the user's text-size setting on top. */
export const type = {
  display: { size: 34, lineHeight: 40 },
  title: { size: 24, lineHeight: 30 },
  heading: { size: 19, lineHeight: 25 },
  body: { size: 16, lineHeight: 23 },
  label: { size: 14, lineHeight: 19 },
  caption: { size: 12, lineHeight: 16 },
} as const;

/** Minimum touch target (Apple 44 pt, Android 48 dp — use the larger). */
export const touchTarget = 48;

/** WCAG relative luminance contrast ratio between two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = hex.replace('#', '');
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
