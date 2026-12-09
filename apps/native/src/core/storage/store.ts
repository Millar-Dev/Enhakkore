import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createMMKV, type MMKV } from 'react-native-mmkv';

/**
 * On-phone storage for the offline cache and app settings.
 *
 * Encrypted with AES-256. The key is made on first launch from the system's
 * secure random generator and kept in the Keychain/Keystore, never in the
 * file itself. Sign-out and account deletion wipe the cache (see session).
 */
const KEY_NAME = 'enhakkore.storage-key';

export interface KeyValueStore {
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
}

let store: KeyValueStore | null = null;

async function encryptionKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(KEY_NAME, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  if (existing) return existing;
  // 32 characters from a 64-symbol alphabet, each from the system's secure
  // random generator (6 bits each, 192 bits of entropy) — the 32-byte key AES-256 takes.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const key = Array.from(Crypto.getRandomBytes(32), (b) => alphabet[b & 63]).join('');
  await SecureStore.setItemAsync(KEY_NAME, key, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  return key;
}

function wrap(mmkv: MMKV): KeyValueStore {
  return {
    getString: (k) => mmkv.getString(k),
    set: (k, v) => mmkv.set(k, v),
    remove: (k) => {
      mmkv.remove(k);
    },
    keys: () => mmkv.getAllKeys(),
  };
}

/** In-memory store: the web preview and tests. Nothing survives a reload. */
export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getString: (k) => map.get(k),
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    keys: () => [...map.keys()],
  };
}

export async function openStore(): Promise<KeyValueStore> {
  if (store) return store;
  if (Platform.OS === 'web') {
    store = memoryStore();
    return store;
  }
  store = wrap(createMMKV({ id: 'enhakkore', encryptionKey: await encryptionKey(), encryptionType: 'AES-256' }));
  return store;
}

/** Available after openStore() has run during app start. */
export function getStore(): KeyValueStore {
  if (!store) throw new Error('Storage is not open yet');
  return store;
}

/** Test hook. */
export function setStoreForTests(next: KeyValueStore | null) {
  store = next;
}
