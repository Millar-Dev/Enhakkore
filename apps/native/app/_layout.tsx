import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { ReducedMotionConfig, ReduceMotion } from 'react-native-reanimated';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CACHE_MAX_AGE, persister, queryClient, shouldPersistQuery, wireAppLifecycle } from '@/core/cache';
import { useAppConfig } from '@/core/config/useAppConfig';
import { initI18n } from '@/core/i18n';
import { accessFor, landingFor } from '@/core/session/landing';
import { SessionProvider, useSession } from '@/core/session/SessionProvider';
import { savedLanguage } from '@/core/settings/language';
import { openStore } from '@/core/storage/store';
import { PushBridge } from '@/core/push/PushBridge';
import { UpdateRequired } from '@/features/account/UpdateRequired';
import { needsOnboarding } from '@/features/onboarding/state';
import { setDarkSigns } from '../modules/system-bars';
import { Banner, ThemeProvider, useTheme } from '@/ui';
import { BrandIntro } from '@/ui/BrandIntro';
import { CrashScreen } from '@/ui/CrashScreen';
import { FONT_FILES } from '@/ui/fonts';
import { useReducedMotion } from '@/ui/motion';
import { ToastProvider } from '@/ui/Toast';
import { ThemeSync } from '@/features/settings/ThemeSync';
import { EmailConfirmSheetHost } from '@/features/account/EmailConfirmSheet';
import { HeldPostSheetHost } from '@/features/moderation/HeldPostSheet';
import { ConfirmProvider } from '@/ui/useConfirm';
import { IntroShowing, barStyleFor, stackStatusBar, useBarStyle } from '@/ui/statusBar';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** A screen that fails to draw shows a recovery screen instead of closing the app. */
export { CrashScreen as ErrorBoundary };

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  const [storeReady, setStoreReady] = useState(false);
  // The opening animation plays once per start, over the app while it loads.
  const [intro, setIntro] = useState(true);

  useEffect(() => wireAppLifecycle(), []);

  useEffect(() => {
    openStore()
      .then(() => initI18n(savedLanguage()))
      .catch(() => initI18n(null))
      .finally(() => setStoreReady(true));
  }, []);

  const ready = storeReady && (fontsLoaded || !!fontError);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  if (!ready) return null;

  return (
    <SafeAreaProvider>
      {/* Every Reanimated animation follows the phone's reduce-motion setting. */}
      <ReducedMotionConfig mode={ReduceMotion.System} />
      <KeyboardProvider>
      <ThemeProvider>
        {/* Toasts and confirmation dialogs, available to every screen. */}
        <ToastProvider>
          <ConfirmProvider>
            <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: CACHE_MAX_AGE, dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery } }}>
              <SessionProvider>
                <Bars intro={intro} />
                <ThemeSync />
                <IntroShowing.Provider value={intro}>
                  <RootNavigator />
                </IntroShowing.Provider>
                {/* "Waiting for review" when a post is held for a moderator. */}
                <HeldPostSheetHost />
                {/* "Confirm your email" over the screen before money, hosting and voting. */}
                <EmailConfirmSheetHost />
              </SessionProvider>
            </PersistQueryClientProvider>
          </ConfirmProvider>
        </ToastProvider>
      </ThemeProvider>
      {/* The opening belongs to the logo and the launch screen, which are the same in every theme. */}
      {intro ? (
        <ThemeProvider fixed={{ id: 'midnight-horizon', mode: 'dark' }}>
          <BrandIntro onDone={() => setIntro(false)} />
        </ThemeProvider>
      ) : null}
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

/** The phone's clock and signs: light on dark pages (and over the opening), dark on light ones. */
function Bars({ intro }: { intro: boolean }) {
  const light = barStyleFor(useTheme().name, intro) === 'light';
  // <StatusBar> alone leaves the clock white on white on recent Android: see modules/system-bars.
  useEffect(() => setDarkSigns(!light), [light]);
  return <StatusBar style={light ? 'light' : 'dark'} />;
}

function RootNavigator() {
  const { status, user } = useSession();
  const { updateRequired, maintenance } = useAppConfig();
  const theme = useTheme();
  const reduce = useReducedMotion();
  const bars = useBarStyle(theme.name);
  useTranslation(); // re-render on language change

  if (updateRequired) return <UpdateRequired />;
  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;

  const signedIn = status === 'signedIn';
  const onboarding = signedIn && needsOnboarding(user);
  // Exactly one group is open, and a closed screen always sends the member to it, so redirects cannot loop.
  const access = accessFor(signedIn, onboarding);
  const landing = landingFor(signedIn, onboarding);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {/* Edge to edge across the top, as before the restyle (Banner's default is now a rounded inline box). */}
      {maintenance ? <Banner message={maintenance} tone="warning" variant="strip" /> : null}
      {access.members ? <PushBridge /> : null}
      {/* Pages slide in from the right on both platforms (Android's own default is a fade-up); with reduced motion they simply appear. */}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          animation: reduce ? 'none' : Platform.OS === 'android' ? 'ios_from_right' : 'default',
          // On iPhone the top screen decides the clock's colour, so it is given the app's theme (src/ui/statusBar).
          ...stackStatusBar(bars),
        }}
      >
        <Stack.Protected guard={access.auth} redirectTo={landing}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        {/* The Policy Centre is readable signed in or out (sign-up links to it). */}
        <Stack.Screen name="legal/index" />
        <Stack.Screen name="legal/[doc]" />
        <Stack.Protected guard={access.onboarding} redirectTo={landing}>
          <Stack.Screen name="onboarding" />
        </Stack.Protected>
        <Stack.Protected guard={access.members} redirectTo={landing}>
          <Stack.Screen name="(tabs)" />
          {/* Opened from the account button at the top right, on top of the tabs, as on the website. */}
          <Stack.Screen name="me" />
          <Stack.Screen name="nearby" />
          <Stack.Screen name="account/notifications" />
          <Stack.Screen name="account/profile" />
          <Stack.Screen name="account/delete" />
          <Stack.Screen name="account/settings" />
          <Stack.Screen name="account/friends" />
          <Stack.Screen name="account/trips" />
          <Stack.Screen name="account/reservations" />
          <Stack.Screen name="account/requests" />
          <Stack.Screen name="account/passes/index" />
          <Stack.Screen name="account/passes/[reference]" />
          <Stack.Screen name="account/scanner" />
          <Stack.Screen name="gaming/index" />
          <Stack.Screen name="gaming/communities" />
          <Stack.Screen name="gaming/games/[slug]" />
          <Stack.Screen name="account/applications/[reference]" />
          <Stack.Screen name="chats/direct/[id]" />
          <Stack.Screen name="chats/group/[id]" />
          <Stack.Screen name="experiences/places/[slug]" />
          <Stack.Screen name="travel/[slug]/index" />
          <Stack.Screen name="travel/[slug]/apply" />
          <Stack.Screen name="communities/[slug]" />
          <Stack.Screen name="communities/[slug]/manage" />
          <Stack.Screen name="members/[username]" />
          <Stack.Screen name="recaps/new" />
          <Stack.Screen name="recaps/[id]" />
          <Stack.Screen name="study-groups/index" />
          <Stack.Screen name="study-groups/[slug]" />
          <Stack.Screen name="nia/index" />
          <Stack.Screen name="nia/history" />
          <Stack.Screen name="activities/[slug]" />
          <Stack.Screen name="events/[slug]" />
          <Stack.Screen name="impact/[slug]" />
          <Stack.Screen name="impact/volunteer" />
          <Stack.Screen name="impact/donate" />
          <Stack.Screen name="predictions/match/[id]" />
          <Stack.Screen name="clubs/league/[slug]" />
          <Stack.Screen name="clubs/team/[id]" />
          <Stack.Screen name="clubs/match/[id]" />
          <Stack.Screen name="host/index" />
          <Stack.Screen name="host/new" />
          <Stack.Screen name="voting/[slug]" />
          <Stack.Screen name="account/experiences" />
          <Stack.Screen name="account/help" />
          <Stack.Screen name="account/hosting/index" />
          <Stack.Screen name="account/hosting/[kind]/[id]" />
          <Stack.Screen name="account/password" />
          <Stack.Screen name="account/payments" />
          <Stack.Screen name="account/privacy" />
          <Stack.Screen name="account/saved" />
          <Stack.Screen name="private-trips" />
          <Stack.Screen name="study-groups/new" />
          <Stack.Screen name="study-groups/[slug]/manage" />
          <Stack.Screen name="gaming/groups/index" />
          <Stack.Screen name="gaming/groups/[slug]" />
          <Stack.Screen name="gaming/guilds/index" />
          <Stack.Screen name="gaming/guilds/register" />
          <Stack.Screen name="gaming/matches/[id]" />
          <Stack.Screen name="gaming/match-finder" />
          <Stack.Screen name="gaming/sessions/index" />
          <Stack.Screen name="gaming/sessions/[slug]" />
          <Stack.Screen name="gaming/tournaments/index" />
          <Stack.Screen name="gaming/tournaments/new" />
          <Stack.Screen name="gaming/tournaments/[slug]" />
          <Stack.Screen name="gaming/leaderboards" />
          <Stack.Screen name="gaming/competitions" />
          <Stack.Screen name="gaming/games/index" />
          <Stack.Screen name="gaming/me" />
          <Stack.Screen name="suggest" />
        </Stack.Protected>
      </Stack>
    </View>
  );
}
