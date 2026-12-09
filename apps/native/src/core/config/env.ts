import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** Where the API lives. Set at build time (EXPO_PUBLIC_API_URL); defaults to the live API. */
export const API_URL: string =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'https://enhakkore.onrender.com/api';

/** The public website, for sections still served there (admin, organiser tools). */
export const WEBSITE_URL = 'https://www.theenhakkore.com';

export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

export const PLATFORM: 'ios' | 'android' | 'web' = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

export const CLIENT_NAME = `enhakkore-app/${APP_VERSION} (${PLATFORM})`;
