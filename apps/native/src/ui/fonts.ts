import { CormorantGaramond_600SemiBold } from '@expo-google-fonts/cormorant-garamond';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { fonts } from '@enhakkore/design-tokens';

/** Passed to expo-font's useFonts: token name → bundled file. */
export const FONT_FILES = {
  [fonts.body]: PlusJakartaSans_400Regular,
  [fonts.bodyMedium]: PlusJakartaSans_500Medium,
  [fonts.bodySemibold]: PlusJakartaSans_600SemiBold,
  [fonts.bodyBold]: PlusJakartaSans_700Bold,
  [fonts.display]: CormorantGaramond_600SemiBold,
};
