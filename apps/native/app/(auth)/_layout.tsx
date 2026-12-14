import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { useTheme } from '@/ui';
import { useReducedMotion } from '@/ui/motion';

/** The welcome flow on the Midnight Horizon ground, with the same page slide as the rest of the app. */
export default function AuthLayout() {
  const t = useTheme();
  const reduce = useReducedMotion();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: t.colors.background },
        animation: reduce ? 'none' : Platform.OS === 'android' ? 'ios_from_right' : 'default',
      }}
    />
  );
}
