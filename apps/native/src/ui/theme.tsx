import { category, elevation, fonts, layout, motion, radius, space, themes, touchTarget, type, type ThemeColors, type ThemeName } from '@enhakkore/design-tokens';
import { createContext, useContext, type ReactNode } from 'react';

export interface Theme {
  /** Always 'dark': the app has one appearance. */
  name: ThemeName;
  colors: ThemeColors;
  space: typeof space;
  radius: typeof radius;
  fonts: typeof fonts;
  type: typeof type;
  layout: typeof layout;
  motion: typeof motion;
  elevation: typeof elevation;
  category: typeof category;
  touchTarget: number;
}

/**
 * Midnight Horizon. Every name gives the same dark theme: `name` is accepted
 * only so older call sites keep compiling.
 */
export function buildTheme(_name?: ThemeName): Theme {
  return { name: 'dark', colors: themes.dark, space, radius, fonts, type, layout, motion, elevation, category, touchTarget };
}

const midnightHorizon = buildTheme();
const ThemeContext = createContext<Theme>(midnightHorizon);

/**
 * Midnight Horizon, dark whatever the phone's light or dark setting.
 * `override` is kept so existing call sites compile; it changes nothing.
 */
export function ThemeProvider({ children }: { children: ReactNode; override?: ThemeName }) {
  return <ThemeContext.Provider value={midnightHorizon}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
