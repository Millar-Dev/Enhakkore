import { InstrumentSerif_400Regular } from '@expo-google-fonts/instrument-serif/400Regular';
import { Manrope_400Regular } from '@expo-google-fonts/manrope/400Regular';
import { Manrope_500Medium } from '@expo-google-fonts/manrope/500Medium';
import { Manrope_600SemiBold } from '@expo-google-fonts/manrope/600SemiBold';
import { Manrope_700Bold } from '@expo-google-fonts/manrope/700Bold';
import { fonts } from '@enhakkore/design-tokens';

/**
 * Passed to expo-font's useFonts: token family name → bundled file.
 * One import per weight, never the package index: the index pulls in every
 * weight of the family, and each one ships inside the app.
 */
export const FONT_FILES = {
  [fonts.body]: Manrope_400Regular,
  [fonts.bodyMedium]: Manrope_500Medium,
  [fonts.bodySemibold]: Manrope_600SemiBold,
  [fonts.bodyBold]: Manrope_700Bold,
  [fonts.display]: InstrumentSerif_400Regular,
};
