import { palettes, themeFor, type Palette, type RedesignTheme } from '@enhakkore/design-tokens/redesign';
import { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { useThemeChoice } from './themeChoice';

const Theme = createContext<{ colors: Palette; dark: boolean }>({ colors: palettes.light, dark: false });

/** Uses the choice saved on this phone. Open the store first, so the first screen is already right. `theme` fixes one. */
export function RedesignThemeProvider({ theme, children }: { theme?: RedesignTheme | 'system'; children: ReactNode }) {
  const phone = useColorScheme();
  const chosen = useThemeChoice();
  const name = themeFor(theme ?? chosen, phone === 'dark');
  return <Theme.Provider value={{ colors: palettes[name], dark: name === 'dark' }}>{children}</Theme.Provider>;
}
export const useColors = () => useContext(Theme).colors;
export const useIsDark = () => useContext(Theme).dark;

/** What a part stands on, so faces in a stack get a ring of the right colour. */
const Ground = createContext<string | null>(null);
export const GroundProvider = Ground.Provider;
export const useGround = () => useContext(Ground) ?? useContext(Theme).colors.background;
