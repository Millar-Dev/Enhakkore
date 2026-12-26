import type { ErrorBoundaryProps } from 'expo-router';
import i18n from 'i18next';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { signOutOnThisPhone } from '@/core/session/SessionProvider';
import { colourTheme } from '@/core/settings/colourTheme';
import { savedTheme } from '@/redesign/themeChoice';
import { buildTheme } from './theme';

/**
 * Shown instead of closing the app when a screen fails to draw (expo-router's
 * ErrorBoundary, exported from app/_layout.tsx). Without it, any such error
 * closes a release build with "keeps stopping".
 *
 * The rest of the app (theme, fonts, translations, session) may be what broke,
 * so this uses plain React Native parts and English fallbacks for every line. It
 * asks for the chosen colours outside any provider; if that fails too, it uses the
 * copy of Monochrome below (test/ui-restyle.test.tsx checks it still matches).
 *
 * "Sign out and start again" clears only what is saved on this phone, so a bad
 * saved state cannot stop the app opening on every launch. The account is not touched.
 */

/** Monochrome in light, kept local so this screen never depends on what broke. */
export const FALLBACK = {
  background: '#FFFFFF',
  surface: '#FFFFFF',
  text: '#0A0A0A',
  textMuted: '#525252',
  border: '#E4E4E4',
  gold: '#C29152',
  goldPressed: '#A87A3E',
  onGold: '#0A0A0A',
  danger: '#C81E1E',
};
type Colours = typeof FALLBACK;

function chosenColours(phoneIsDark: boolean): Colours {
  try {
    const choice = savedTheme();
    return buildTheme(colourTheme(), choice === 'dark' || (choice === 'system' && phoneIsDark) ? 'dark' : 'light').colors;
  } catch {
    return FALLBACK;
  }
}

function tr(key: string, fallback: string): string {
  try {
    return i18n.isInitialized ? i18n.t(key, { defaultValue: fallback }) : fallback;
  } catch {
    return fallback;
  }
}

/** Only the error's own short message: no stack, nothing sent anywhere. */
function details(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return message.length > 160 ? `${message.slice(0, 157)}…` : message;
}

export function CrashScreen({ error, retry }: ErrorBoundaryProps) {
  const [busy, setBusy] = useState(false);
  const colors = chosenColours(useColorScheme() === 'dark');
  const styles = stylesFor(colors);

  const startAgain = async () => {
    setBusy(true);
    try {
      await signOutOnThisPhone();
    } finally {
      setBusy(false);
      void retry();
    }
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>
        {tr('crash.title', 'Something went wrong')}
      </Text>
      <Text style={styles.body}>{tr('crash.body', 'Enhakkore ran into a problem on this screen. Your account and everything in it are safe.')}</Text>

      <Pressable accessibilityRole="button" onPress={() => void retry()} disabled={busy} style={({ pressed }) => [styles.primary, pressed && styles.primaryPressed]}>
        <Text style={styles.primaryLabel}>{tr('crash.retry', 'Try again')}</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy, disabled: busy }}
        onPress={() => void startAgain()}
        disabled={busy}
        style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
      >
        {busy ? <ActivityIndicator color={colors.danger} /> : <Text style={styles.secondaryLabel}>{tr('crash.reset', 'Sign out and start again')}</Text>}
      </Pressable>
      <Text style={styles.help}>
        {tr('crash.resetHelp', 'If this keeps happening, signing out clears what is saved on this phone. Sign back in to carry on.')}
      </Text>

      <View style={styles.details}>
        <Text style={styles.detailsLabel}>{tr('crash.details', 'Technical details')}</Text>
        <Text selectable style={styles.detailsText}>
          {details(error)}
        </Text>
      </View>
    </ScrollView>
  );
}

const stylesFor = (colors: Colours) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 24, paddingTop: 96, paddingBottom: 48, gap: 16 },
  title: { color: colors.text, fontSize: 28, lineHeight: 34, fontWeight: '700' },
  body: { color: colors.textMuted, fontSize: 16, lineHeight: 23 },
  primary: { marginTop: 8, minHeight: 52, borderRadius: 16, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  primaryPressed: { backgroundColor: colors.goldPressed },
  primaryLabel: { color: colors.onGold, fontSize: 16, fontWeight: '700' },
  secondary: { minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  secondaryLabel: { color: colors.danger, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.75 },
  help: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  details: { marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: 12, gap: 4 },
  detailsLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  detailsText: { color: colors.text, fontSize: 13 },
});
