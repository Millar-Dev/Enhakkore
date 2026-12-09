import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { TokenStore } from '@enhakkore/api-client';

/**
 * The session token lives only in the iOS Keychain / Android Keystore,
 * readable only while the phone is unlocked and never backed up to another
 * device. The web preview (development only) keeps it for the tab's lifetime.
 */
const KEY = 'enhakkore.session';
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let memory: string | null | undefined;

export const tokenStore: TokenStore = {
  async get() {
    if (memory !== undefined) return memory;
    if (Platform.OS === 'web') memory = globalThis.sessionStorage?.getItem(KEY) ?? null;
    else memory = await SecureStore.getItemAsync(KEY, options);
    return memory;
  },
  async set(token) {
    memory = token;
    if (Platform.OS === 'web') {
      if (token) globalThis.sessionStorage?.setItem(KEY, token);
      else globalThis.sessionStorage?.removeItem(KEY);
      return;
    }
    if (token) await SecureStore.setItemAsync(KEY, token, options);
    else await SecureStore.deleteItemAsync(KEY, options);
  },
};
