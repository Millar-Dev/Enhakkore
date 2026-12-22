/**
 * Enhakkore design tokens — "Midnight Horizon".
 *
 * An obsidian ground, midnight cards and navigation, slate for modals and
 * selected surfaces, warm ivory text and one champagne-gold accent kept for
 * primary actions, selected navigation and highlights. The app is dark only.
 *
 * Plain data with no imports, so any app (React Native, web, email) can use it.
 */

/** The Midnight Horizon palette: the owner's specification plus a few derived values (marked "derived"). */
export const horizon = {
  /** App background. */
  obsidian: '#080A10',
  /** Cards, containers and navigation surfaces. */
  midnight: '#111522',
  /** Modals, selected surfaces and overlays. */
  slate: '#1B2030',
  /** Derived: one step above slate (pressed slate, skeleton highlight). */
  slateHigh: '#242A3C',
  /** Subtle separation. Decorative only: 1.36:1 on midnight, too faint to outline a control. */
  border: '#292F40',
  /** Derived: outlines of inputs and controls, at least 3:1 on every surface. */
  borderControl: '#646C84',
  /** Champagne gold: primary actions, selected navigation, highlights. Never on every icon or heading. */
  gold: '#E7CD91',
  /** Derived: gold under the finger. */
  goldPressed: '#D8BB78',
  /** Derived: the far end of the brand gradient (the logo). */
  goldDeep: '#B38A52',
  /** Warm ivory: important text and high-contrast elements. */
  ivory: '#F5F1E8',
  /** Silver mist: secondary text. */
  mist: '#9299AA',
  /** Derived: tertiary text, still at least 4.5:1 on every surface. */
  faint: '#868D9F',
  success: '#35B88A',
  warning: '#E9AD55',
  error: '#E46D75',
  info: '#65A8E8',
} as const;

/**
 * Soft tints: 16% of a colour laid over midnight, stored opaque so they look the
 * same on every surface. The colour itself reads on its tint (at least 4.5:1).
 */
export const soft = {
  gold: '#333234',
  success: '#172F33',
  warning: '#342D2A',
  error: '#33232F',
  info: '#1E2D42',
} as const;

/**
 * Category colours, kept from the app so places stay recognisable.
 * `color` fills tiles, icons and dots; `on` is the text or glyph on a solid fill;
 * `soft` is the tinted background (16%, venues 18%), with ivory text on it.
 */
export const category = {
  food: { color: '#FF2D78', on: horizon.obsidian, soft: '#371930' },
  stays: { color: '#1F8FFF', on: horizon.obsidian, soft: '#132945' },
  venues: { color: '#7B3FF2', on: horizon.ivory, soft: '#241D47' },
  attractions: { color: '#16A34A', on: horizon.obsidian, soft: '#122C28' },
} as const;
export type CategoryKey = keyof typeof category;

/** Other brands' own colours, only beside their marks. */
export const brand = {
  whatsapp: '#25D366',
} as const;

/**
 * @deprecated The old "Champagne Night" palette, kept only so existing imports
 * compile. Use `horizon` or the theme roles below.
 */
export const palette = {
  night950: '#07090f',
  night900: '#0b0e17',
  night800: '#111521',
  night700: '#1a2030',
  night600: '#232a3b',
  night500: '#343d52',
  night400: '#6b7488',
  night300: '#97a0b3',
  ivory50: '#fbf9f5',
  ivory100: '#f7f4ee',
  ivory200: '#f4efe6',
  ivory300: '#ebe5da',
  ivory400: '#d8d0c2',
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

/** `light` survives only so old call sites compile; it is the same dark theme. */
export type ThemeName = 'light' | 'dark';

/** Colours by role. Screens use these, never the raw palette. */
export interface ThemeColors {
  /** App background (obsidian). */
  background: string;
  /** Cards, containers, navigation (midnight). */
  surface: string;
  /** Modals, selected surfaces, overlays (slate). */
  surfaceRaised: string;
  surfaceInverse: string;
  text: string;
  textMuted: string;
  textFaint: string;
  textInverse: string;
  /** Decorative dividers and card outlines. */
  border: string;
  /** Input and control outlines (same as borderControl). */
  borderStrong: string;
  /** Ivory, not gold: spinners, refresh tints, selected segments. Gold actions use `gold`. */
  primary: string;
  onPrimary: string;
  /** A neutral raised panel (slate); never gold. */
  accent: string;
  onAccent: string;
  header: string;
  onHeader: string;
  /** Accent words and icons on the dark header panels. Not for the page itself: there use highlightText. */
  headerAccent: string;
  tabBar: string;
  tabActive: string;
  tabInactive: string;
  success: string;
  warning: string;
  danger: string;
  dangerSurface: string;
  focus: string;
  /** Gold fill: selected chips, saved hearts, highlights. With onHighlight text. */
  highlight: string;
  onHighlight: string;
  /** Gold text on the normal surfaces. */
  highlightText: string;
  /** The brand gradient, top-left to bottom-right (logo). */
  gradientStart: string;
  gradientEnd: string;

  /** Champagne gold: primary buttons, selected navigation, important interactive states. */
  gold: string;
  goldPressed: string;
  /** Soft gold tint behind gold text or icons (selected pills, the tab indicator). */
  goldSoft: string;
  /** Text and icons on a gold fill. */
  onGold: string;
  info: string;
  /** Soft status tints, each with its status colour as text. */
  infoSurface: string;
  successSurface: string;
  warningSurface: string;
  /** Text on a solid status fill (success, warning, danger, info). */
  onStatus: string;
  /** Background of text fields on screens (sheets use surfaceRaised). */
  surfaceField: string;
  /** Outline of inputs and controls, at least 3:1 on every surface. */
  borderControl: string;
  /** Dark veil over photos so text on them reads; text over a photo needs this one. */
  scrim: string;
  /** Lighter veil for dimming (behind sheets, over busy photos); not enough for text. */
  scrimSoft: string;
  /** Text and icons over photos (on a scrim). */
  onImage: string;
  /** Loading placeholders. */
  skeleton: string;
  skeletonHighlight: string;
}

const midnightHorizon: ThemeColors = {
  background: horizon.obsidian,
  surface: horizon.midnight,
  surfaceRaised: horizon.slate,
  surfaceInverse: horizon.ivory,
  text: horizon.ivory,
  textMuted: horizon.mist,
  textFaint: horizon.faint,
  textInverse: horizon.obsidian,
  border: horizon.border,
  borderStrong: horizon.borderControl,
  primary: horizon.ivory,
  onPrimary: horizon.obsidian,
  accent: horizon.slate,
  onAccent: horizon.ivory,
  header: horizon.midnight,
  onHeader: horizon.ivory,
  headerAccent: horizon.gold,
  tabBar: horizon.midnight,
  tabActive: horizon.gold,
  tabInactive: horizon.mist,
  success: horizon.success,
  warning: horizon.warning,
  danger: horizon.error,
  dangerSurface: soft.error,
  focus: horizon.gold,
  highlight: horizon.gold,
  onHighlight: horizon.obsidian,
  highlightText: horizon.gold,
  gradientStart: horizon.gold,
  gradientEnd: horizon.goldDeep,

  gold: horizon.gold,
  goldPressed: horizon.goldPressed,
  goldSoft: soft.gold,
  onGold: horizon.obsidian,
  info: horizon.info,
  infoSurface: soft.info,
  successSurface: soft.success,
  warningSurface: soft.warning,
  onStatus: horizon.obsidian,
  surfaceField: horizon.midnight,
  borderControl: horizon.borderControl,
  scrim: 'rgba(8,10,16,0.72)',
  scrimSoft: 'rgba(8,10,16,0.45)',
  onImage: horizon.ivory,
  skeleton: horizon.slate,
  skeletonHighlight: horizon.slateHigh,
};

export const themes: Record<ThemeName, ThemeColors> = {
  dark: midnightHorizon,
  /** @deprecated The app is dark only. The same object as `dark`, so nothing can draw the old light theme. */
  light: midnightHorizon,
};

/** Spacing in points: an 8-point system with 4-point half steps. */
export const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 } as const;

/** Corner radii. Chips and search fields are fully rounded (pill); thumbnails under 96 points use `small`. */
export const radius = { small: 12, field: 16, button: 16, image: 16, card: 20, sheet: 28, chip: 999, pill: 999 } as const;

/** Layout: gutters, widths, fixed bars, image ratios and icon sizes. */
export const layout = {
  /** Side padding of a screen; `gutterWide` from `breakpoint.wide`. */
  gutter: 20,
  gutterWide: 24,
  /** Widest a content column grows on tablets and the web. */
  maxContent: 720,
  sectionGap: 32,
  cardGap: 12,
  tabBarHeight: 64,
  headerCompact: 56,
  /** Screen widths in points: narrow phones (tab labels may shrink), tablets, desktop browsers. */
  breakpoint: { narrow: 375, wide: 600, desktop: 1024 },
  /** Width ÷ height for photos, so every card crops the same way. */
  ratio: { hero: 16 / 9, poster: 4 / 5, square: 1, card: 3 / 2 },
  /** Icon sizes and stroke widths (Lucide outline icons). */
  icon: { sm: 16, md: 20, lg: 24, xl: 32, stroke: 1.75, strokeActive: 2 },
} as const;

/**
 * Motion. Durations in milliseconds, inside the specification's ranges:
 * micro 120–180, press and card feedback 160–220, page 220–320, modal 250–350.
 * Nothing loops: every animation has an end, and all of them honour reduced motion.
 */
export const motion = {
  duration: { pressIn: 120, micro: 150, press: 180, card: 200, page: 280, modal: 300, counter: 300 },
  /** Cubic-bezier control points [x1, y1, x2, y2]. */
  easing: {
    standard: [0.2, 0, 0, 1],
    emphasized: [0.05, 0.7, 0.1, 1],
    exit: [0.3, 0, 1, 1],
  },
  /**
   * Springs. `duration` is perceptual: Reanimated runs a spring for about 1.5×
   * this (press ≈ 210 ms, indicator ≈ 240 ms, heart ≈ 180 ms).
   */
  spring: {
    press: { duration: 140, dampingRatio: 0.8 },
    indicator: { duration: 160, dampingRatio: 0.9 },
    heart: { duration: 120, dampingRatio: 0.45 },
  },
  scale: { press: 0.97, card: 0.98, tab: 0.94, heartPop: 1.25 },
  /** Cards entering a list: each starts `step` ms after the one before, for the first `max` cards only. */
  stagger: { step: 30, max: 6 },
} as const satisfies {
  duration: Record<string, number>;
  easing: Record<string, readonly [number, number, number, number]>;
  spring: Record<string, { duration: number; dampingRatio: number }>;
  scale: Record<string, number>;
  stagger: { step: number; max: number };
};

/** Shadows for things that float: `raised` for cards over photos, `overlay` for sheets, dialogs and toasts. */
export const elevation = {
  raised: { shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 8 },
  overlay: { shadowColor: '#000000', shadowOpacity: 0.5, shadowRadius: 32, shadowOffset: { width: 0, height: 16 }, elevation: 16 },
} as const;

/**
 * Font families: the names the app loads its font files under (apps/native/src/ui/fonts.ts).
 * Midnight Horizon moves body text to Inter and titles to DM Serif Display; until those
 * packages are installed these keys still name Manrope and Instrument Serif.
 */
export const fonts = {
  body: 'Manrope',
  bodyMedium: 'Manrope-Medium',
  bodySemibold: 'Manrope-SemiBold',
  bodyBold: 'Manrope-Bold',
  display: 'InstrumentSerif',
  gaming: 'Rajdhani-SemiBold',
} as const;

/**
 * Type scale in points; apps apply the member's text-size setting on top.
 * Serif (display font) only for `display` and `title`. Nothing smaller than 12,
 * except the tab bar label (11, shrinking to 10 on phones narrower than 375 points).
 */
export const type = {
  display: { size: 36, lineHeight: 40 },
  title: { size: 30, lineHeight: 36 },
  section: { size: 22, lineHeight: 28 },
  heading: { size: 18, lineHeight: 24 },
  body: { size: 15, lineHeight: 22 },
  label: { size: 14, lineHeight: 18 },
  caption: { size: 13, lineHeight: 18 },
  micro: { size: 12, lineHeight: 16 },
  stat: { size: 28, lineHeight: 32 },
  /** Text typed into fields: 16, so mobile browsers do not zoom in on focus. */
  input: { size: 16, lineHeight: 22 },
  tabLabel: { size: 11, lineHeight: 14, minSize: 10 },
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
