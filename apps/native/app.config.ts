import type { ExpoConfig } from 'expo/config';
import { APP_LINK_HOSTS, APP_LINK_RULES } from '@enhakkore/shared';

/**
 * Enhakkore iOS/Android app configuration.
 *
 * EXPO_PUBLIC_API_URL points the app at an API (defaults to the live one).
 * Nothing secret lives here: the app holds no keys.
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://enhakkore.onrender.com/api';
const BEIGE = '#f8f4ec'; // background of the official logo artwork

/**
 * App links (A7): the website addresses Android may open in the app, built
 * from the same shared list the website publishes. A path with a :segment
 * becomes a prefix ("/activities/"); a fixed path is matched exactly.
 */
const androidLinkData = APP_LINK_HOSTS.flatMap((host) =>
  APP_LINK_RULES.map((rule) => {
    const fixed = rule.web.split('/:')[0];
    return rule.web.includes('/:') ? { scheme: 'https', host, pathPrefix: `${fixed}/` } : { scheme: 'https', host, path: rule.web };
  }),
);

const config: ExpoConfig = {
  name: 'Enhakkore',
  slug: 'enhakkore',
  version: '0.1.0',
  scheme: 'enhakkore',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/brand/icon.png',
  backgroundColor: BEIGE,
  ios: {
    bundleIdentifier: 'com.enhakkore.app',
    supportsTablet: true,
    associatedDomains: APP_LINK_HOSTS.map((host) => `applinks:${host}`),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSFaceIDUsageDescription: 'Use Face ID to unlock Enhakkore when you turn on the app lock.',
    },
  },
  android: {
    package: 'com.enhakkore.app',
    intentFilters: [{ action: 'VIEW', autoVerify: true, data: androidLinkData, category: ['BROWSABLE', 'DEFAULT'] }],
    adaptiveIcon: { foregroundImage: './assets/brand/adaptive-icon.png', backgroundColor: BEIGE },
    // Only what Phase 0 uses. Location, notifications and camera are added
    // with the features that need them, each with its own explanation.
    permissions: ['USE_BIOMETRIC'],
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.SYSTEM_ALERT_WINDOW'],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-localization',
    'expo-font',
    ['expo-splash-screen', { image: './assets/brand/splash.png', imageWidth: 260, backgroundColor: BEIGE, dark: { image: './assets/brand/splash.png', backgroundColor: BEIGE } }],
    'expo-status-bar',
    'expo-image',
    'expo-web-browser',
    ['expo-local-authentication', { faceIDPermission: 'Use Face ID to unlock Enhakkore when you turn on the app lock.' }],
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl: API_URL },
};

export default config;
