/**
 * Enhakkore design tokens — "Champagne Night".
 *
 * A near-black ground with layered graphite surfaces, warm ivory text and a
 * single champagne-gold accent, used sparingly (the selected chip, the main
 * call to action, the logo). The light theme is the same brand in daylight:
 * ivory paper, ink text, a deeper gold.
 *
 * Plain data with no imports, so any app (React Native, web, email) can use it.
 */

export const palette = {
  /** Night: the ground and the layers above it. */
  night950: '#07090f',
  night900: '#0b0e17',
  night800: '#111521',
  night700: '#1a2030',
  night600: '#232a3b',
  night500: '#343d52',
  night400: '#6b7488',
  night300: '#97a0b3',

  /** Ivory: text on night, and the light theme's paper. */
  ivory50: '#fbf9f5',
  ivory100: '#f7f4ee',
  ivory200: '#f4efe6',
  ivory300: '#ebe5da',
  ivory400: '#d8d0c2',

  /** Champagne: the one accent. 200 → 600 is the brand gradient. */
  champagne100: '#f6ecd6',
  champagne200: '#ecd9ae',
  champagne300: '#e3c891',
  champagne400: '#d4b07a',
  champagne500: '#b38a52',
  champagne600: '#a87d45',
  champagne700: '#8a6630',

  ink: '#0b0e16',
  inkOnGold: '#0b0d14',
  inkMuted: '#5d6474',
  inkFaint: '#8d93a1',
  white: '#ffffff',

  success: '#1f7a4f',
  warning: '#a8540a',
  danger: '#b42318',
  dangerSoft: '#fdf1ef',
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
  /** Champagne accent: selected chips, badges, highlights. A fill, with onHighlight text. */
  highlight: string;
  onHighlight: string;
  /** Champagne text on the normal surface. */
  highlightText: string;
  /** The brand gradient, top-left to bottom-right (logo, main call to action). */
  gradientStart: string;
  gradientEnd: string;
}

export const themes: Record<ThemeName, ThemeColors> = {
  light: {
    background: palette.ivory100,
    surface: palette.white,
    surfaceRaised: palette.ivory50,
    surfaceInverse: palette.ink,
    text: palette.ink,
    textMuted: palette.inkMuted,
    textFaint: palette.inkFaint,
    textInverse: palette.ivory200,
    border: palette.ivory300,
    borderStrong: palette.ivory400,
    primary: palette.ink,
    onPrimary: palette.ivory200,
    accent: palette.champagne100,
    onAccent: palette.ink,
    header: palette.ink,
    onHeader: palette.ivory200,
    tabBar: palette.white,
    tabActive: palette.ink,
    tabInactive: palette.inkFaint,
    success: palette.success,
    warning: palette.warning,
    danger: palette.danger,
    dangerSurface: palette.dangerSoft,
    focus: palette.champagne600,
    highlight: palette.champagne400,
    onHighlight: palette.inkOnGold,
    highlightText: palette.champagne700,
    gradientStart: palette.champagne200,
    gradientEnd: palette.champagne600,
  },
  dark: {
    background: palette.night950,
    surface: palette.night800,
    surfaceRaised: palette.night700,
    surfaceInverse: palette.ivory200,
    text: palette.ivory200,
    textMuted: palette.night300,
    textFaint: palette.night400,
    textInverse: palette.inkOnGold,
    border: palette.night600,
    borderStrong: palette.night500,
    primary: palette.ivory200,
    onPrimary: palette.inkOnGold,
    accent: palette.night700,
    onAccent: palette.ivory200,
    header: palette.night950,
    onHeader: palette.ivory200,
    tabBar: palette.night900,
    tabActive: palette.champagne300,
    tabInactive: palette.night400,
    success: '#4cc38a',
    warning: '#f5a524',
    danger: '#f97066',
    dangerSurface: '#2a1215',
    focus: palette.champagne300,
    highlight: palette.champagne300,
    onHighlight: palette.inkOnGold,
    highlightText: palette.champagne300,
    gradientStart: palette.champagne200,
    gradientEnd: palette.champagne500,
  },
};

/** 4-point spacing scale. */
export const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;

/** Matches the website: cards 16, fields 10, pills fully rounded. */
export const radius = { field: 10, card: 16, sheet: 24, pill: 999 } as const;

/**
 * Font families: Instrument Serif for titles, Manrope for everything else.
 * The app bundles these files; the names here are the keys they are loaded under.
 */
export const fonts = {
  body: 'Manrope',
  bodyMedium: 'Manrope-Medium',
  bodySemibold: 'Manrope-SemiBold',
  bodyBold: 'Manrope-Bold',
  display: 'InstrumentSerif',
  gaming: 'Rajdhani-SemiBold',
} as const;

/** Type scale in points; apps apply the user's text-size setting on top. */
export const type = {
  display: { size: 38, lineHeight: 42 },
  title: { size: 28, lineHeight: 33 },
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
