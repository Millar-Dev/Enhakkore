import { palettes, type Palette, type RedesignTheme } from '@enhakkore/design-tokens/redesign';
import { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

const Theme = createContext<{ colors: Palette; dark: boolean }>({ colors: palettes.light, dark: false });

/** `system` follows the phone. Choosing and remembering a theme is Stage 3. */
export function RedesignThemeProvider({ theme = 'system', children }: { theme?: RedesignTheme | 'system'; children: ReactNode }) {
  const phone = useColorScheme();
  const name = theme === 'system' ? (phone === 'dark' ? 'dark' : 'light') : theme;
  return <Theme.Provider value={{ colors: palettes[name], dark: name === 'dark' }}>{children}</Theme.Provider>;
}
export const useColors = () => useContext(Theme).colors;
export const useIsDark = () => useContext(Theme).dark;

/** What a part stands on, so faces in a stack get a ring of the right colour. */
const Ground = createContext<string | null>(null);
export const GroundProvider = Ground.Provider;
export const useGround = () => useContext(Ground) ?? useContext(Theme).colors.background;
