import { brand } from '@enhakkore/design-tokens';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export interface WhatsAppIconProps {
  /** Points. Default 20. */
  size?: number;
  /** Default WhatsApp green; pass the text colour when it sits on a filled button. */
  color?: string;
  /** Only when the mark stands alone; next to the words "WhatsApp" leave it out. */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * The WhatsApp mark (Lucide has no brand marks). Same drawing as the website's
 * SocialIcon, so the app and the site match.
 */
export function WhatsAppIcon({ size = 20, color = brand.whatsapp, accessibilityLabel, testID, style }: WhatsAppIconProps) {
  const labelled = !!accessibilityLabel;
  return (
    <View
      testID={testID}
      accessible={labelled}
      accessibilityRole={labelled ? 'image' : undefined}
      accessibilityLabel={accessibilityLabel}
      aria-hidden={!labelled}
      style={[{ width: size, height: size }, style]}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
        <Path d="M12 2.2A9.8 9.8 0 0 0 3.6 17l-1.4 4.8 5-1.3A9.8 9.8 0 1 0 12 2.2zm0 17.9c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.1 8.1 0 1 1 12 20.1zm4.5-6c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1-1.4-.6-2.5-1.6-3.2-2.9-.2-.4.2-.4.6-1.2.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.8.8-1 1.9-.6 3 .5 1.3 1.4 2.5 2.5 3.4 1.5 1.3 3.2 2 4.2 2.1.9.1 1.9-.4 2.3-1.2.2-.4.2-.8.1-.9 0-.1-.2-.2-.4-.3z" />
      </Svg>
    </View>
  );
}
