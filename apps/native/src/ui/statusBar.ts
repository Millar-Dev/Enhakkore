import { createContext, useContext } from 'react';
import { Platform } from 'react-native';
import type { ThemeName } from '@enhakkore/design-tokens';

/** The colour of the phone's clock and signs: 'light' signs or 'dark' signs. */
export type BarStyle = 'light' | 'dark';

/**
 * Light signs on dark pages and over the opening animation, dark signs on light
 * pages. It follows the theme chosen in the app, which can differ from the phone's
 * own appearance (a dark theme on a phone set to light, and the other way round).
 */
export function barStyleFor(mode: ThemeName, intro: boolean): BarStyle {
  return intro || mode === 'dark' ? 'light' : 'dark';
}

/**
 * Screen options that give the stack's screens the same style (iPhone only).
 *
 * On iPhone the navigation stack (react-native-screens) answers for the status
 * bar: the system asks the top screen, and a screen without its own
 * `statusBarStyle` uses "auto", which follows the phone's appearance and ignores
 * the app's theme and <StatusBar>. Android keeps its own path (expo-status-bar and
 * modules/system-bars), so nothing is added there.
 */
export function stackStatusBar(style: BarStyle, os: string = Platform.OS): { statusBarStyle?: BarStyle } {
  return os === 'ios' ? { statusBarStyle: style } : {};
}

/** Whether the opening animation is still over the app (light signs whatever the theme). Set by app/_layout.tsx. */
export const IntroShowing = createContext(false);

/** The style for this moment: the app's theme, or light over the opening animation. */
export function useBarStyle(mode: ThemeName): BarStyle {
  return barStyleFor(mode, useContext(IntroShowing));
}
