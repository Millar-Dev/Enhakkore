import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from '../api';
import { APP_VERSION } from '../config/env';
import { currentLanguage, i18n } from '../i18n';
import { getStore } from '../storage/store';
import { ANDROID_CHANNEL } from './route';

/**
 * Phone notifications. The server already sends them (Firebase for Android,
 * Apple directly for iPhone); this registers the phone so it can receive them.
 *
 * - Permission is only asked when the member turns notifications on in
 *   context (Notifications settings, or the card in Chats), never at launch.
 * - The phone's token is sent to POST /me/devices and removed on sign-out.
 * - Until the owner adds the Firebase settings to the Android build, Android
 *   cannot get a token: the app says so and keeps working without push.
 */

const TOKEN_KEY = 'enhakkore.push.token';
const ASKED_KEY = 'enhakkore.push.asked';

export type PushResult = 'enabled' | 'denied' | 'unavailable';

export const pushSupported = Platform.OS === 'ios' || Platform.OS === 'android';

export async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
    name: i18n.t('push.channel'),
    importance: Notifications.AndroidImportance.HIGH,
  });
}

export async function pushPermission(): Promise<'granted' | 'denied' | 'undetermined'> {
  if (!pushSupported) return 'denied';
  const p = await Notifications.getPermissionsAsync();
  if (p.granted || p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return 'granted';
  return p.canAskAgain ? 'undetermined' : 'denied';
}

/** Whether the member was already asked from the Chats card (so it is not shown again). */
export function pushAsked(): boolean {
  try {
    return getStore().getString(ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markPushAsked(): void {
  try {
    getStore().set(ASKED_KEY, '1');
  } catch {
    /* not important */
  }
}

async function register(): Promise<PushResult> {
  await ensureChannel();
  let token: string;
  try {
    token = (await Notifications.getDevicePushTokenAsync()).data as string;
  } catch {
    return 'unavailable';
  }
  if (!token) return 'unavailable';
  await api.me.registerDevice(token, Platform.OS === 'ios' ? 'IOS' : 'ANDROID', { locale: currentLanguage(), appVersion: APP_VERSION });
  const old = getStore().getString(TOKEN_KEY);
  getStore().set(TOKEN_KEY, token);
  if (old && old !== token) await api.me.removeDevice(old).catch(() => undefined);
  return 'enabled';
}

/** Ask (in context) and register. */
export async function enablePush(): Promise<PushResult> {
  if (!pushSupported) return 'unavailable';
  markPushAsked();
  await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  const granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) return 'denied';
  return register();
}

/** On each start while signed in: keep the server's copy of the token current, without asking. */
export async function syncPush(): Promise<void> {
  if (!pushSupported) return;
  if ((await pushPermission()) !== 'granted') return;
  await register().catch(() => undefined);
}

/** Stop notifications to this phone (before signing out, or when the member switches them off here). */
export async function disablePushHere(): Promise<void> {
  let token: string | undefined;
  try {
    token = getStore().getString(TOKEN_KEY);
  } catch {
    token = undefined;
  }
  if (!token) return;
  await api.me.removeDevice(token).catch(() => undefined);
  try {
    getStore().remove(TOKEN_KEY);
  } catch {
    /* already gone */
  }
}

export function hasPushToken(): boolean {
  try {
    return !!getStore().getString(TOKEN_KEY);
  } catch {
    return false;
  }
}
