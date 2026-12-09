import { fonts, radius, space, themes, touchTarget, type, type ThemeColors, type ThemeName } from '@enhakkore/design-tokens';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

export interface Theme {
  name: ThemeName;
  colors: ThemeColors;
  space: typeof space;
  radius: typeof radius;
  fonts: typeof fonts;
  type: typeof type;
  touchTarget: number;
}

export function buildTheme(name: ThemeName): Theme {
  return { name, colors: themes[name], space, radius, fonts, type, touchTarget };
}

const ThemeContext = createContext<Theme>(buildTheme('light'));

/** Navy and beige, following the phone's light or dark setting. */
export function ThemeProvider({ children, override }: { children: ReactNode; override?: ThemeName }) {
  const scheme = useColorScheme();
  const name: ThemeName = override ?? (scheme === 'dark' ? 'dark' : 'light');
  const theme = useMemo(() => buildTheme(name), [name]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

