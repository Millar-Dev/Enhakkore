import { Platform, Switch as PhoneSwitch, type SwitchProps } from 'react-native';
import { useTheme } from './theme';

/** The phone's own on/off switch in the theme's colours. Give it an accessibilityLabel: its words sit beside it. */
export function Switch({ value, ...rest }: Omit<SwitchProps, 'trackColor' | 'thumbColor' | 'ios_backgroundColor'>) {
  const c = useTheme().colors;
  const thumb = value ? c.onGold : c.onImage;
  return (
    <PhoneSwitch
      value={value}
      trackColor={{ false: c.borderControl, true: c.gold }}
      thumbColor={thumb}
      ios_backgroundColor={c.borderControl}
      // The web preview has its own name for the thumb of a switch that is on.
      {...(Platform.OS === 'web' ? { activeThumbColor: thumb } : null)}
      {...rest}
    />
  );
}
