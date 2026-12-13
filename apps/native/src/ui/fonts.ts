import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif';
import { Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold } from '@expo-google-fonts/manrope';
import { fonts } from '@enhakkore/design-tokens';

/** Passed to expo-font's useFonts: token name → bundled file. */
export const FONT_FILES = {
  [fonts.body]: Manrope_400Regular,
  [fonts.bodyMedium]: Manrope_500Medium,
  [fonts.bodySemibold]: Manrope_600SemiBold,
  [fonts.bodyBold]: Manrope_700Bold,
  [fonts.display]: InstrumentSerif_400Regular,
};
