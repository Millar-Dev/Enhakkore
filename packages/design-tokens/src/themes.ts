import { category, palette, themes, type CategoryKey, type ThemeColors, type ThemeName } from './index';
import { palettes, raspberry } from './redesign/tokens';

/**
 * The colours of every theme a person can choose, for the app and the website.
 *
 * The list of themes, their names and which one is the default are in
 * packages/shared (src/themes.ts), which the API reads too. A test here fails if
 * a theme is in one place and not the other.
 *
 *  - midnight-horizon  the app's look until now, unchanged (it is `themes.dark`)
 *  - champagne-night   the website's look until now; the app's own light and dark
 *                      versions are the ones it had before Midnight Horizon
 *  - raspberry         the redesign's palette (redesign/tokens.ts)
 *  - monochrome        black and white, the default
 *
 * Red and green are not theme colours. Each theme only sets how light or dark
 * they are, so that they read on its own surfaces: `danger` is always a red
 * (deleting, signing out) and `success` always a green (verified, confirmed).
 */

/** Red and green on light and on dark surfaces, for the themes that had none of their own. */
export const meaning = {
  light: { danger: '#C81E1E', dangerSurface: '#FDECEC', success: '#15753A', successSurface: '#E7F6EC' },
  dark: { danger: '#FF7B72', dangerSurface: '#3A1B1B', success: '#4CC38A', successSurface: '#12301F' },
} as const;

const monochromeLight: ThemeColors = {
  background: '#FFFFFF', surface: '#FFFFFF', surfaceRaised: '#F4F4F4', surfaceInverse: '#0A0A0A', surfaceField: '#FFFFFF',
  text: '#0A0A0A', textMuted: '#525252', textFaint: '#666666', textInverse: '#FFFFFF',
  border: '#E4E4E4', borderStrong: '#767676', borderControl: '#767676',
  primary: '#0A0A0A', onPrimary: '#FFFFFF', accent: '#F4F4F4', onAccent: '#0A0A0A',
  header: '#0A0A0A', onHeader: '#FFFFFF', headerAccent: '#D6D6D6',
  tabBar: '#FFFFFF', tabActive: '#0A0A0A', tabInactive: '#666666',
  gold: '#0A0A0A', goldPressed: '#333333', goldSoft: '#EAEAEA', onGold: '#FFFFFF',
  highlight: '#0A0A0A', onHighlight: '#FFFFFF', highlightText: '#0A0A0A', focus: '#0A0A0A',
  gradientStart: '#3D3D3D', gradientEnd: '#0A0A0A',
  ...meaning.light, onStatus: '#FFFFFF',
  warning: '#8A4B00', warningSurface: '#FBF0DD', info: '#3D3D3D', infoSurface: '#EFEFEF',
  scrim: 'rgba(0,0,0,0.72)', scrimSoft: 'rgba(0,0,0,0.45)', onImage: '#FFFFFF',
  skeleton: '#EDEDED', skeletonHighlight: '#F7F7F7',
};

const monochromeDark: ThemeColors = {
  background: '#0A0A0A', surface: '#171717', surfaceRaised: '#242424', surfaceInverse: '#FFFFFF', surfaceField: '#171717',
  text: '#FFFFFF', textMuted: '#B8B8B8', textFaint: '#9C9C9C', textInverse: '#0A0A0A',
  border: '#303030', borderStrong: '#7D7D7D', borderControl: '#7D7D7D',
  primary: '#FFFFFF', onPrimary: '#0A0A0A', accent: '#242424', onAccent: '#FFFFFF',
  header: '#171717', onHeader: '#FFFFFF', headerAccent: '#D6D6D6',
  tabBar: '#0F0F0F', tabActive: '#FFFFFF', tabInactive: '#9C9C9C',
  gold: '#FFFFFF', goldPressed: '#D9D9D9', goldSoft: '#333333', onGold: '#0A0A0A',
  highlight: '#FFFFFF', onHighlight: '#0A0A0A', highlightText: '#FFFFFF', focus: '#FFFFFF',
  gradientStart: '#FFFFFF', gradientEnd: '#A3A3A3',
  ...meaning.dark, onStatus: '#0A0A0A',
  warning: '#F0B454', warningSurface: '#382B17', info: '#D6D6D6', infoSurface: '#2B2B2B',
  scrim: 'rgba(0,0,0,0.72)', scrimSoft: 'rgba(0,0,0,0.5)', onImage: '#FFFFFF',
  skeleton: '#242424', skeletonHighlight: '#303030',
};

/** The redesign's palette by the app's roles. Raspberry fills; as words it needs the darker or lighter step. */
const raspberryIn = (mode: ThemeName): ThemeColors => {
  const p = palettes[mode];
  const light = mode === 'light';
  const words = light ? raspberry.pressed : '#FF8DB8'; // dark: derived, 4.5:1 on every surface
  return {
    background: p.background, surface: p.surface, surfaceRaised: light ? p.quiet : p.raised, surfaceInverse: p.text, surfaceField: p.surface,
    text: p.text, textMuted: p.textSecondary, textFaint: light ? '#666972' : '#A3A5AE', textInverse: light ? '#FFFFFF' : p.background,
    border: light ? '#E6E6E9' : '#34363C', borderStrong: p.control, borderControl: light ? p.control : '#7D8089',
    primary: p.text, onPrimary: light ? '#FFFFFF' : p.background, accent: light ? p.quiet : p.raised, onAccent: p.text,
    header: light ? p.text : p.surface, onHeader: light ? '#FFFFFF' : p.text, headerAccent: '#FF8DB8',
    tabBar: p.surface, tabActive: words, tabInactive: light ? p.textHelper : '#A3A5AE',
    gold: p.accent, goldPressed: p.accentPressed, goldSoft: p.accentTint, onGold: p.onAccent,
    highlight: p.accent, onHighlight: p.onAccent, highlightText: words, focus: words,
    gradientStart: p.accent, gradientEnd: p.accentPressed,
    success: p.success, successSurface: p.successTint, warning: p.warning, warningSurface: p.warningTint, danger: p.error, dangerSurface: p.errorTint,
    info: p.info, infoSurface: p.infoTint, onStatus: light ? '#FFFFFF' : p.background,
    scrim: 'rgba(12,12,14,0.72)', scrimSoft: 'rgba(12,12,14,0.46)', onImage: '#FFFFFF',
    skeleton: p.fill, skeletonHighlight: light ? '#F5F5F6' : '#3A3C43',
  };
};

/** As the app drew it before Midnight Horizon. Roles that did not exist then are taken from the same palette. */
const champagneLight: ThemeColors = {
  background: palette.ivory100, surface: palette.white, surfaceRaised: palette.ivory50, surfaceInverse: palette.ink, surfaceField: palette.white,
  text: palette.ink, textMuted: palette.inkMuted, textFaint: '#687080', textInverse: palette.ivory200,
  border: palette.ivory300, borderStrong: '#8A8375', borderControl: '#8A8375',
  primary: palette.ink, onPrimary: palette.ivory200, accent: palette.champagne100, onAccent: palette.ink,
  header: palette.ink, onHeader: palette.ivory200, headerAccent: palette.champagne200,
  tabBar: palette.white, tabActive: palette.ink, tabInactive: '#687080',
  gold: palette.champagne400, goldPressed: '#C6A067', goldSoft: palette.champagne100, onGold: palette.inkOnGold,
  highlight: palette.champagne400, onHighlight: palette.inkOnGold, highlightText: '#7D5B29', focus: palette.champagne700,
  gradientStart: palette.champagne200, gradientEnd: palette.champagne600,
  success: palette.success, successSurface: '#EAF5EF', warning: palette.warning, warningSurface: '#FBF6EC', danger: palette.danger, dangerSurface: palette.dangerSoft,
  info: palette.night500, infoSurface: palette.ivory200, onStatus: palette.white,
  scrim: 'rgba(7,9,15,0.72)', scrimSoft: 'rgba(7,9,15,0.45)', onImage: palette.ivory200,
  skeleton: palette.ivory300, skeletonHighlight: palette.ivory200,
};

const champagneDark: ThemeColors = {
  background: palette.night950, surface: palette.night800, surfaceRaised: palette.night700, surfaceInverse: palette.ivory200, surfaceField: palette.night800,
  text: palette.ivory200, textMuted: palette.night300, textFaint: '#8F98AB', textInverse: palette.inkOnGold,
  border: palette.night600, borderStrong: '#6F788C', borderControl: '#6F788C',
  primary: palette.ivory200, onPrimary: palette.inkOnGold, accent: palette.night700, onAccent: palette.ivory200,
  header: palette.night900, onHeader: palette.ivory200, headerAccent: palette.champagne200,
  tabBar: palette.night900, tabActive: palette.champagne300, tabInactive: '#8F98AB',
  gold: palette.champagne300, goldPressed: palette.champagne400, goldSoft: '#333035', onGold: palette.inkOnGold,
  highlight: palette.champagne300, onHighlight: palette.inkOnGold, highlightText: palette.champagne300, focus: palette.champagne300,
  gradientStart: palette.champagne200, gradientEnd: palette.champagne500,
  success: '#4CC38A', successSurface: '#142F2A', warning: '#F5A524', warningSurface: '#33291C', danger: '#F97066', dangerSurface: '#2A1215',
  info: '#8FB4E8', infoSurface: '#1D2A40', onStatus: palette.inkOnGold,
  scrim: 'rgba(7,9,15,0.72)', scrimSoft: 'rgba(7,9,15,0.45)', onImage: palette.ivory200,
  skeleton: palette.night700, skeletonHighlight: palette.night600,
};

/** By theme id, then by mode. A theme without a mode is only ever drawn in the one it has. */
export const colourThemes = {
  monochrome: { light: monochromeLight, dark: monochromeDark },
  raspberry: { light: raspberryIn('light'), dark: raspberryIn('dark') },
  'midnight-horizon': { dark: themes.dark },
  'champagne-night': { light: champagneLight, dark: champagneDark },
} as const satisfies Record<string, Partial<Record<ThemeName, ThemeColors>>>;
export type ColourThemeId = keyof typeof colourThemes;

/** Places by kind are coloured in every theme but Monochrome, where their icon and name tell them apart. */
export function categoryColours(id: ColourThemeId, mode: ThemeName): Record<CategoryKey, { color: string; on: string; soft: string }> {
  if (id !== 'monochrome') {
    if (mode === 'dark') return category;
    // On light pages the tints are light too, with the page's own dark words on them.
    const soft = { food: '#FFE6EF', stays: '#E3F0FF', venues: '#EEE7FD', attractions: '#E3F5EA' };
    return Object.fromEntries(Object.entries(category).map(([k, v]) => [k, { ...v, soft: soft[k as CategoryKey] }])) as Record<CategoryKey, { color: string; on: string; soft: string }>;
  }
  const c = colourThemes.monochrome[mode];
  const one = { color: c.gold, on: c.onGold, soft: c.goldSoft };
  return { food: one, stays: one, venues: one, attractions: one };
}
