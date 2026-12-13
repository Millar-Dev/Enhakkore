import { Stack } from 'expo-router';
import { palette } from '@enhakkore/design-tokens';
import { ThemeProvider } from '@/ui';

/** The welcome flow always uses the night look, so the brand opens the same way on every phone. */
export default function AuthLayout() {
  return (
    <ThemeProvider override="dark">
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.night950 } }} />
    </ThemeProvider>
  );
}
