import { DMSerifDisplay_400Regular } from '@expo-google-fonts/dm-serif-display/400Regular';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { fonts } from '@enhakkore/design-tokens';

/**
 * Passed to expo-font's useFonts: token family name → bundled file.
 * One import per weight, never the package index: the index pulls in every
 * weight of the family (18 for Inter, about 6 MB), and each one ships inside the app.
 */
export const FONT_FILES = {
  [fonts.body]: Inter_400Regular,
  [fonts.bodyMedium]: Inter_500Medium,
  [fonts.bodySemibold]: Inter_600SemiBold,
  [fonts.bodyBold]: Inter_700Bold,
  [fonts.display]: DMSerifDisplay_400Regular,
};
