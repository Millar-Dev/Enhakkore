import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api, client } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { savedCountry } from '@/features/explore/data';
import { votingKeys, votingQuery } from '@/features/voting/data';

/**
 * A couple of seconds after the app opens (the first screen has loaded), quietly load
 * the first view of Experiences, Chats and Events → Voting, so opening them
 * shows content at once instead of a spinner. Explore, Travel and Predictions
 * already do the same for themselves. Prefetching never replaces fresher data,
 * and anything already loaded within its stale time is not fetched again.
 */
export function useWarmTabs(delayMs = 2000) {
  const qc = useQueryClient();
  const { status } = useSession();
  const signedIn = status === 'signedIn';
  useEffect(() => {
    const handle = setTimeout(() => {
      const country = savedCountry();
      void qc.prefetchQuery({ queryKey: ['xp', 'showcase', country], queryFn: () => api.experiences.showcase(country || undefined), staleTime: 60_000 });
      void qc.prefetchQuery({ queryKey: votingKeys.list('', country, ''), queryFn: () => client.get(votingQuery('', country, '')), staleTime: 60_000 });
      if (signedIn) {
        void qc.prefetchQuery({ queryKey: ['chats', 'direct'], queryFn: () => api.chats.direct('all'), staleTime: 5_000 });
        void qc.prefetchQuery({ queryKey: ['chats', 'groups'], queryFn: () => api.chats.groups(), staleTime: 5_000 });
      }
    }, delayMs);
    return () => clearTimeout(handle);
  }, [qc, signedIn, delayMs]);
}
