import type { ExpoConfig } from 'expo/config';

/**
 * Enhakkore iOS/Android app configuration.
 *
 * EXPO_PUBLIC_API_URL points the app at an API (defaults to the live one).
 * Nothing secret lives here: the app holds no keys.
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://enhakkore.onrender.com/api';
const BEIGE = '#f8f4ec'; // background of the official logo artwork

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
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSFaceIDUsageDescription: 'Use Face ID to unlock Enhakkore when you turn on the app lock.',
    },
  },
  android: {
    package: 'com.enhakkore.app',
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
    ['expo-local-authentication', { faceIDPermission: 'Use Face ID to unlock Enhakkore when you turn on the app lock.' }],
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl: API_URL },
};

export default config;
