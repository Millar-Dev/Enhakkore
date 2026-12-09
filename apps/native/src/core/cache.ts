import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@enhakkore/api-client';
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
}
