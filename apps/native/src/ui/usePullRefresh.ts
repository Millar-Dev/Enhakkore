import { useCallback, useState } from 'react';

/**
 * The pull-down spinner, shown only while a refresh the member asked for is
 * running. Background reloads (coming back to the app, the Chats backup check)
 * update the list quietly without it.
 */
export function usePullRefresh(refresh: () => Promise<unknown> | unknown) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void Promise.resolve()
      .then(refresh)
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [refresh]);
  return { refreshing, onRefresh };
}
