import type { ExpoConfig } from 'expo/config';
import { APP_LINK_HOSTS, APP_LINK_RULES } from '@enhakkore/shared';

/**
 * Enhakkore iOS/Android app configuration.
 *
 * EXPO_PUBLIC_API_URL points the app at an API (defaults to the live one).
 * Nothing secret lives here: the app holds no keys.
 */
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://enhakkore.onrender.com/api';
const NIGHT = '#080A10'; // the Midnight Horizon ground (obsidian), behind the icon and splash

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

/** Firebase settings for Android push, provided by the owner (see docs/native-app/PUSH_SETUP.md). */
const GOOGLE_SERVICES = process.env.GOOGLE_SERVICES_FILE || undefined;

/**
 * Google Play needs a higher whole number for every upload. The Play bundle
 * workflow sets ANDROID_VERSION_CODE; preview builds leave it unset (Expo's 1).
 */
const VERSION_CODE = process.env.ANDROID_VERSION_CODE ? Number(process.env.ANDROID_VERSION_CODE) : undefined;
if (VERSION_CODE !== undefined && !(Number.isInteger(VERSION_CODE) && VERSION_CODE >= 1 && VERSION_CODE <= 2100000000)) {
  throw new Error('ANDROID_VERSION_CODE must be a whole number from 1 to 2100000000.');
}

const NEARBY_LOCATION = 'Enhakkore Nearby uses your location while the app is open to show members near you as an approximate distance. Your exact location is never shown to anyone.';
const SCAN_CAMERA = 'Scan the QR code on a pass to check people in at an activity, event or trip you organise.';

const config: ExpoConfig = {
  name: 'Enhakkore',
  slug: 'enhakkore',
  version: '0.1.0',
  scheme: 'enhakkore',
  orientation: 'portrait',
  // Light or dark follows the member's choice in Settings, or the phone (src/ui/theme.tsx).
  userInterfaceStyle: 'automatic',
  icon: './assets/brand/icon.png',
  backgroundColor: NIGHT,
  ios: {
    bundleIdentifier: 'com.enhakkore.app',
    supportsTablet: true,
    associatedDomains: APP_LINK_HOSTS.map((host) => `applinks:${host}`),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSFaceIDUsageDescription: 'Use Face ID to unlock Enhakkore when you turn on the app lock.',
    },
    // Apple privacy manifest, from the app's real data flows (docs/native-app/STORE_SUBMISSION.md).
    // No tracking, no ads, no third-party analytics. Everything listed is linked to
    // the member's account and used only to run the app.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [
        'Name',
        'EmailAddress',
        'PhoneNumber',
        'PreciseLocation',
        'EmailsOrTextMessages',
        'PhotosorVideos',
        'PurchaseHistory',
        'OtherUserContent',
        'UserID',
        'OtherDataTypes',
      ].map((type) => ({
        NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      })),
      // Reasons for the system APIs the app and React Native use.
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1'] },
      ],
    },
  },
  android: {
    package: 'com.enhakkore.app',
    ...(VERSION_CODE ? { versionCode: VERSION_CODE } : {}),
    ...(GOOGLE_SERVICES ? { googleServicesFile: GOOGLE_SERVICES } : {}),
    intentFilters: [{ action: 'VIEW', autoVerify: true, data: androidLinkData, category: ['BROWSABLE', 'DEFAULT'] }],
    adaptiveIcon: { foregroundImage: './assets/brand/adaptive-icon.png', backgroundColor: NIGHT },
    // Only what the built features use, each with its own explanation.
    // Location is for Nearby while the app is open; background location is blocked.
    permissions: ['USE_BIOMETRIC', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'CAMERA'],
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.ACCESS_BACKGROUND_LOCATION', 'android.permission.WRITE_EXTERNAL_STORAGE'],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-localization',
    'expo-font',
    ['expo-splash-screen', { image: './assets/brand/splash.png', imageWidth: 260, backgroundColor: NIGHT, dark: { image: './assets/brand/splash.png', backgroundColor: NIGHT } }],
    'expo-status-bar',
    'expo-image',
    'expo-web-browser',
    // Recaps and receipts: photos and videos are chosen from the library only, never taken with the
    // picker. The camera text is the scanner's (below): setting it to false here would block the
    // camera permission on Android for the whole app, scanner included. No microphone.
    [
      'expo-image-picker',
      {
        photosPermission: 'Choose photos and short videos to share in an activity recap.',
        cameraPermission: SCAN_CAMERA,
        microphonePermission: false,
      },
    ],
    // Check-in scanner for organisers: the camera only reads pass QR codes. No photo or video is
    // kept or sent, and there is no microphone.
    ['expo-camera', { cameraPermission: SCAN_CAMERA, microphonePermission: false, recordAudioAndroid: false }],
    // Chat history kept on the phone is encrypted (SQLCipher); the key lives in the Keychain/Keystore.
    ['expo-sqlite', { useSQLCipher: true }],
    // Nearby, only while the app is open: no background location, no foreground service.
    [
      'expo-location',
      {
        locationWhenInUsePermission: NEARBY_LOCATION,
        locationAlwaysAndWhenInUsePermission: NEARBY_LOCATION,
        locationAlwaysPermission: NEARBY_LOCATION,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    // Phone notifications. The Android build needs the owner's Firebase file
    // (google-services.json); without it the app works and simply has no push.
    ['expo-notifications', { defaultChannel: 'enhakkore', color: '#E7CD91', icon: './assets/brand/notification-icon.png' }],
    ['expo-local-authentication', { faceIDPermission: 'Use Face ID to unlock Enhakkore when you turn on the app lock.' }],
    // Release builds use the Google Play upload key when the build is given one; otherwise the
    // development key, as before. See docs/native-app/PLAY_SIGNING.md.
    './plugins/withPlayUploadSigning',
  ],
  experiments: { typedRoutes: true },
  // APP_BUILD names the preview build (run number and commit) so Settings can show which one is installed.
  // Left out when unset: Expo turns a null here into {}.
  extra: { apiUrl: API_URL, ...(process.env.APP_BUILD ? { build: process.env.APP_BUILD } : {}) },
};

/**
 * "Enhakkore Test": the redesign's parts on a real phone, for the team only (docs/redesign/TEST-APP.md).
 * Built only with ENHAKKORE_TEST_APP=1, from design-lab/index.tsx. It is another app to Android: its own
 * name, icon and package, so it sits beside the real one. It opens no website links and has no internet,
 * camera, location or notification permission, so it cannot reach the server or anyone's account.
 */
const testApp: ExpoConfig = {
  name: 'Enhakkore Test',
  slug: 'enhakkore-test',
  version: config.version,
  scheme: 'enhakkoretest',
  orientation: 'portrait',
  // Follows the phone, unless the person chose Light or Dark.
  userInterfaceStyle: 'automatic',
  icon: './design-lab/icon.png',
  android: {
    package: 'com.enhakkore.designtest',
    adaptiveIcon: { foregroundImage: './design-lab/icon-front.png', backgroundColor: '#E0186B' },
    permissions: ['VIBRATE'],
    blockedPermissions: [
      'INTERNET', 'CAMERA', 'RECORD_AUDIO', 'ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'POST_NOTIFICATIONS', 'SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE',
      'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'RECEIVE_BOOT_COMPLETED', 'WAKE_LOCK', 'USE_BIOMETRIC', 'USE_FINGERPRINT',
    ].map((name) => `android.permission.${name}`),
  },
  plugins: [
    'expo-secure-store',
    'expo-font',
    'expo-image',
    'expo-status-bar',
    ['expo-splash-screen', { image: './design-lab/icon.png', imageWidth: 96, backgroundColor: '#FFFFFF', dark: { image: './design-lab/icon.png', backgroundColor: '#17181B' } }],
  ],
  extra: { ...(process.env.APP_BUILD ? { build: process.env.APP_BUILD } : {}) },
};

export default process.env.ENHAKKORE_TEST_APP === '1' ? testApp : config;
