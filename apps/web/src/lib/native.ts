/**
 * The bridge to the Enhakkore iPhone and Android apps (apps/mobile).
 *
 * The apps show this same website inside a native shell, which injects
 * `window.Capacitor`. Everything here checks for it first, so in a normal
 * browser every function is a harmless no-op and the website behaves exactly
 * as before. Native plugins are reached by name through Capacitor, so the
 * website needs no extra packages.
 */
import { api, getToken, API_URL } from './api';

interface Plugin { [method: string]: (...args: never[]) => Promise<unknown> }
interface CapacitorGlobal {
  isNativePlatform(): boolean;
  getPlatform(): 'ios' | 'android' | 'web';
  isPluginAvailable(name: string): boolean;
  Plugins: Record<string, Plugin & { addListener?: (event: string, cb: (data: never) => void) => Promise<{ remove(): void }> }>;
}

function cap(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const c = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c?.isNativePlatform?.() ? c : null;
}

/** True inside the iPhone or Android app. */
export const isNativeApp = () => cap() !== null;
export const nativePlatform = () => cap()?.getPlatform() ?? 'web';

/* eslint-disable @typescript-eslint/no-explicit-any */
function plugin(name: string): any | null {
  const c = cap();
  return c && c.isPluginAvailable(name) ? c.Plugins[name] : null;
}

const TOKEN_KEY = 'enh:device-token';

/**
 * Asks for notification permission and registers this phone, so messages,
 * invites and Nearby alerts arrive when the app is closed. Call after sign-in.
 */
export async function registerNativePush(onOpen: (link: string) => void): Promise<void> {
  const push = plugin('PushNotifications');
  if (!push || !getToken()) return;
  const perm = await push.checkPermissions();
  const state = perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale' ? (await push.requestPermissions()).receive : perm.receive;
  if (state !== 'granted') return;
  await push.removeAllListeners?.();
  await push.addListener('registration', async (t: { value: string }) => {
    try {
      await api.post('/me/devices', { token: t.value, platform: nativePlatform() === 'ios' ? 'IOS' : 'ANDROID' });
      localStorage.setItem(TOKEN_KEY, t.value);
    } catch { /* tried again on the next launch */ }
  });
  // Tapping a notification opens the page it is about.
  await push.addListener('pushNotificationActionPerformed', (a: { notification: { data?: { link?: string } } }) => {
    const link = a.notification?.data?.link;
    if (link && link.startsWith('/')) onOpen(link);
  });
  if (nativePlatform() === 'android') {
    await push.createChannel?.({ id: 'enhakkore', name: 'Enhakkore', importance: 4, visibility: 1 }).catch(() => undefined);
  }
  await push.register();
}

/** On sign-out (or account deletion): this phone stops receiving that member's notifications, and Nearby stops. */
export async function nativeSignOut(): Promise<void> {
  if (!isNativeApp()) return;
  await stopBackgroundNearby();
  let token: string | null = null;
  try { token = localStorage.getItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  if (token && getToken()) await api.post('/me/devices/remove', { token }).catch(() => undefined);
}

/* ---------- Nearby in the background ---------- */

let watcherId: string | null = null;
let lastSent = 0;

/**
 * Sends a position from the native background watcher. On Android the
 * WebView's own requests are slowed in the background, so this goes through
 * Capacitor's native HTTP instead.
 */
async function postPosition(lat: number, lng: number, accuracy: number) {
  const token = getToken();
  if (!token) return;
  const http = plugin('CapacitorHttp');
  const body = { lat, lng, accuracy: Math.max(0, Math.round(accuracy || 1000)) };
  if (http) {
    await http.request({ url: `${API_URL}/nearby/location`, method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, data: body });
  } else {
    await api.post('/nearby/location', body);
  }
}

/**
 * Starts watching location in the background — only called when the member
 * has turned Nearby on and agreed to it. The system asks for "Always" access;
 * if the member keeps "While using the app", it simply works while open.
 * Sends at most once a minute and only after moving about 150 m, to save battery.
 */
export async function startBackgroundNearby(): Promise<boolean> {
  const bg = plugin('BackgroundGeolocation');
  if (!bg) return false;
  if (watcherId) return true;
  try {
    watcherId = await bg.addWatcher(
      {
        backgroundTitle: 'Enhakkore Nearby is on',
        backgroundMessage: 'Letting you know when members who share your interests are close. Turn it off in My Account → Nearby.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 150,
      },
      (position?: { latitude: number; longitude: number; accuracy: number }, error?: { code?: string }) => {
        if (error) {
          if (error.code === 'NOT_AUTHORIZED') void stopBackgroundNearby();
          return;
        }
        if (!position || Date.now() - lastSent < 60_000) return;
        lastSent = Date.now();
        void postPosition(position.latitude, position.longitude, position.accuracy).catch(() => undefined);
      },
    );
    return true;
  } catch {
    watcherId = null;
    return false;
  }
}

export async function stopBackgroundNearby(): Promise<void> {
  const bg = plugin('BackgroundGeolocation');
  if (!bg || !watcherId) return;
  const id = watcherId;
  watcherId = null;
  await bg.removeWatcher({ id }).catch(() => undefined);
}

/** Opens the phone's settings for this app (to switch location to "Always"). */
export async function openAppSettings(): Promise<void> {
  await plugin('BackgroundGeolocation')?.openSettings().catch(() => undefined);
}

/* ---------- Small native touches ---------- */

/** A light tap on the phone's vibration motor. */
export function haptic(style: 'LIGHT' | 'MEDIUM' | 'HEAVY' = 'LIGHT'): void {
  void plugin('Haptics')?.impact({ style }).catch(() => undefined);
}

/** The phone's share sheet in the app; the browser's in Safari/Chrome; else copy the link. Returns what happened. */
export async function shareLink(input: { title: string; text?: string; url: string }): Promise<'shared' | 'copied' | 'failed'> {
  const share = plugin('Share');
  try {
    if (share) { await share.share({ title: input.title, text: input.text, url: input.url || undefined, dialogTitle: input.title }); return 'shared'; }
    if (!isNativeApp() && navigator.share) { await navigator.share(input); return 'shared'; }
    await navigator.clipboard.writeText(input.url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/** Directions: Apple Maps on iPhone, Google Maps everywhere else. */
export function directionsUrl(lat: number, lng: number, name?: string): string {
  const label = encodeURIComponent(name ?? '');
  return nativePlatform() === 'ios'
    ? `https://maps.apple.com/?daddr=${lat},${lng}&q=${label}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/* ---------- Face ID / fingerprint ---------- */

const LOCK_KEY = 'enh:app-lock';

export async function biometricAvailable(): Promise<{ available: boolean; kind: 'Face ID' | 'Touch ID' | 'Fingerprint' | 'Face unlock' | null }> {
  const bio = plugin('NativeBiometric');
  if (!bio) return { available: false, kind: null };
  try {
    const r = await bio.isAvailable();
    // BiometryType: 1 Touch ID, 2 Face ID, 3 fingerprint, 4 face, 5 iris, 6 multiple.
    const kind = r.biometryType === 2 ? 'Face ID' : r.biometryType === 1 ? 'Touch ID' : r.biometryType === 4 ? 'Face unlock' : 'Fingerprint';
    return { available: !!r.isAvailable, kind };
  } catch {
    return { available: false, kind: null };
  }
}

export const appLockOn = () => { try { return localStorage.getItem(LOCK_KEY) === '1'; } catch { return false; } };
export const setAppLock = (on: boolean) => { try { if (on) localStorage.setItem(LOCK_KEY, '1'); else localStorage.removeItem(LOCK_KEY); } catch { /* ignore */ } };

/** Asks for Face ID / fingerprint. True when the person passed. */
export async function unlockWithBiometrics(): Promise<boolean> {
  const bio = plugin('NativeBiometric');
  if (!bio) return true;
  try {
    await bio.verifyIdentity({ reason: 'Unlock Enhakkore', title: 'Unlock Enhakkore', subtitle: 'Confirm it is you', useFallback: true });
    return true;
  } catch {
    return false;
  }
}
