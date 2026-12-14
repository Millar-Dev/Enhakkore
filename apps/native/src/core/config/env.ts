import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** Where the API lives. Set at build time (EXPO_PUBLIC_API_URL); defaults to the live API. */
export const API_URL: string =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'https://enhakkore.onrender.com/api';

/** The public website, for sections still served there (admin, organiser tools). */
export const WEBSITE_URL = 'https://www.theenhakkore.com';

export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

/** Which preview build this is ("58 (dd0a9bb)"), set by the Android preview build; null for local builds. */
export const APP_BUILD: string | null = buildName((Constants.expoConfig?.extra as { build?: unknown } | undefined)?.build);

/** Only a real name counts: anything else (missing, empty, or an object Expo made from null) means no build name. */
export function buildName(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export const PLATFORM: 'ios' | 'android' | 'web' = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

export const CLIENT_NAME = `enhakkore-app/${APP_VERSION} (${PLATFORM})`;
