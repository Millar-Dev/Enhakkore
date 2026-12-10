import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { defaultShouldDehydrateQuery, focusManager, onlineManager, type Query, QueryClient } from '@tanstack/react-query';
import { addNetworkStateListener } from 'expo-network';
import { AppState, Platform } from 'react-native';
import { ApiError } from '@enhakkore/api-client';
import { wipeChatHistory } from './storage/chatDb';
import { getStore } from './storage/store';

/**
 * One cache for the whole app. Screens show what was last loaded straight
 * away (also offline) and refresh in the background. The server stays the
 * source of truth: nothing here is ever sent back as fact.
 */
export const CACHE_KEY = 'enhakkore.query-cache';
export const CACHE_MAX_AGE = 7 * 86_400_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: CACHE_MAX_AGE,
      networkMode: 'offlineFirst',
      retry: (count, error) => {
        // Never retry what the server refused; retry dropped connections a little.
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
        return count < 2;
      },
    },
    mutations: { networkMode: 'online', retry: false },
  },
});

export const persister = createAsyncStoragePersister({
  storage: {
    getItem: async (key) => getStore().getString(key) ?? null,
    setItem: async (key, value) => getStore().set(key, value),
    removeItem: async (key) => getStore().remove(key),
  },
  key: CACHE_KEY,
  throttleTime: 2_000,
});

/** Removes every cached screen from memory and from the phone. */
export async function wipeCache() {
  queryClient.clear();
  await persister.removeClient();
  await wipeChatHistory();
}

/**
 * Chat threads are kept in their own encrypted database (chatDb), not in the
 * cache file: a long chat would otherwise be rewritten with every save.
 */
export function shouldPersistQuery(query: Query): boolean {
  if (query.queryKey[0] === 'chats' && query.queryKey[1] === 'thread') return false;
  return defaultShouldDehydrateQuery(query);
}

/**
 * Phones have no browser "focus" or "online" events, so tell the cache when the
 * app comes back to the front or the connection returns: anything stale is
 * then reloaded at once instead of waiting for the next screen change.
 */
export function wireAppLifecycle(): () => void {
  if (Platform.OS === 'web') return () => {};
  const app = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
  onlineManager.setEventListener((setOnline) => {
    const net = addNetworkStateListener((s) => setOnline(s.isConnected !== false && s.isInternetReachable !== false));
    return () => net.remove();
  });
  return () => app.remove();
}
