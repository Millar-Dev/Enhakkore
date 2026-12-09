#!/usr/bin/env node
/**
 * Puts Enhakkore's permissions and wording into the generated iPhone and
 * Android projects. Safe to run any number of times (it only adds what is
 * missing). `npm run sync` runs it after every `cap sync`.
 *
 * The permission texts are what Apple and Google reviewers and members read
 * in the system prompts, so they say plainly why and that Nearby is optional.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const IOS_KEYS = {
  NSLocationWhenInUseUsageDescription:
    'Enhakkore Nearby uses your location, only if you turn Nearby on, to tell you when members who share your interests are close. Other members never see your exact location, only a rough distance.',
  NSLocationAlwaysAndWhenInUseUsageDescription:
    'Allow "Always" so Enhakkore Nearby can let you know about nearby members even when the app is closed. You can turn Nearby off or pause it at any time in My Account → Nearby.',
  NSFaceIDUsageDescription: 'Use Face ID to unlock Enhakkore quickly instead of typing your password.',
  NSCameraUsageDescription: 'Take photos for your profile, chats and recaps, and scan Enhakkore Pass codes at check-in.',
  NSPhotoLibraryUsageDescription: 'Choose photos for your profile, chats and recaps.',
  NSMicrophoneUsageDescription: 'Record voice notes in chats.',
};

function patchIos() {
  const file = path.join(ROOT, 'ios/App/App/Info.plist');
  if (!fs.existsSync(file)) return console.log('[native-config] no iOS project yet (npm run add:ios)');
  let xml = fs.readFileSync(file, 'utf8');
  let add = '';
  for (const [key, text] of Object.entries(IOS_KEYS)) {
    if (!xml.includes(`<key>${key}</key>`)) add += `\t<key>${key}</key>\n\t<string>${text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}</string>\n`;
  }
  if (!xml.includes('<key>UIBackgroundModes</key>')) {
    add += '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>location</string>\n\t\t<string>remote-notification</string>\n\t</array>\n';
  }
  if (add) {
    xml = xml.replace(/<\/dict>\s*<\/plist>\s*$/, `${add}</dict>\n</plist>\n`);
    fs.writeFileSync(file, xml);
  }
  console.log('[native-config] iOS Info.plist ready');
}

const ANDROID_PERMISSIONS = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.USE_BIOMETRIC',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
];

function patchAndroid() {
  const manifest = path.join(ROOT, 'android/app/src/main/AndroidManifest.xml');
  if (!fs.existsSync(manifest)) return console.log('[native-config] no Android project yet (npm run add:android)');
  let xml = fs.readFileSync(manifest, 'utf8');
  const missing = ANDROID_PERMISSIONS.filter((p) => !xml.includes(`"${p}"`));
  if (missing.length) {
    xml = xml.replace('</manifest>', `${missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')}\n</manifest>`);
    fs.writeFileSync(manifest, xml);
  }
  // The text of the ongoing notification Android shows while Nearby runs in the background.
  const strings = path.join(ROOT, 'android/app/src/main/res/values/strings.xml');
  if (fs.existsSync(strings)) {
    let s = fs.readFileSync(strings, 'utf8');
    if (!s.includes('capacitor_background_geolocation_notification_channel_name')) {
      s = s.replace('</resources>', '    <string name="capacitor_background_geolocation_notification_channel_name">Enhakkore Nearby</string>\n</resources>');
      fs.writeFileSync(strings, s);
    }
  }
  console.log('[native-config] Android manifest ready');
}

patchIos();
patchAndroid();
