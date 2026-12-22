import { View, type ViewProps } from 'react-native';
import { OnDark, OnInverse, useTheme } from './theme';

/**
 * A dark panel for the top of a page: white words, `headerAccent` for the small
 * line above the title. It is dark in light mode too, so everything inside it
 * (buttons, chips, badges) is drawn in the theme's dark colours.
 */
export function HeaderPanel({ style, children, ...rest }: ViewProps) {
  const t = useTheme();
  return (
    <View style={[{ backgroundColor: t.colors.header }, style]} {...rest}>
      <OnDark>{children}</OnDark>
    </View>
  );
}

/** A panel in the opposite colours of the page, with `textInverse` words; its buttons are drawn for that ground. */
export function InversePanel({ style, children, ...rest }: ViewProps) {
  const t = useTheme();
  return (
    <View style={[{ backgroundColor: t.colors.surfaceInverse }, style]} {...rest}>
      <OnInverse>{children}</OnInverse>
    </View>
  );
}
