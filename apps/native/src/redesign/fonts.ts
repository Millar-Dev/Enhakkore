import { MonaSans_400Regular } from '@expo-google-fonts/mona-sans/400Regular';
import { MonaSans_500Medium } from '@expo-google-fonts/mona-sans/500Medium';
import { MonaSans_600SemiBold } from '@expo-google-fonts/mona-sans/600SemiBold';
import { MonaSans_700Bold } from '@expo-google-fonts/mona-sans/700Bold';
import EnhakkoreTab from '../../assets/fonts/EnhakkoreTab-SemiBold.ttf';

/**
 * Redesign foundations, Stage 1: the approved typeface, ready for a later stage.
 * No screen loads these yet, so they are not part of the app. The names match
 * `appFonts` in packages/design-tokens/src/redesign (checked by a test).
 */
export const REDESIGN_FONT_FILES = {
  'MonaSans-Regular': MonaSans_400Regular,
  'MonaSans-Medium': MonaSans_500Medium,
  'MonaSans-SemiBold': MonaSans_600SemiBold,
  'MonaSans-Bold': MonaSans_700Bold,
  'EnhakkoreTab-SemiBold': EnhakkoreTab,
};
