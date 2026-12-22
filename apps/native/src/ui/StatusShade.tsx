import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from './theme';

/**
 * On screens whose photo reaches under the phone's clock: in light mode the
 * clock is dark, so a white veil keeps it readable over any photo. In dark mode
 * it is light and nothing is drawn. Put it last, above the scrolling content.
 */
export function StatusShade() {
  const t = useTheme();
  const { top } = useSafeAreaInsets();
  if (t.name === 'dark' || !top) return null;
  return <View aria-hidden testID="status-shade" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top, backgroundColor: t.colors.background, opacity: 0.82, pointerEvents: 'none' }} />;
}
