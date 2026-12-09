import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { APP_VERSION, PLATFORM } from './env';
import { needsUpdate } from './version';

/** Server-side switches for the app (A1): forced update, features, maintenance notice. */
export function useAppConfig() {
  const query = useQuery({ queryKey: ['app-config'], queryFn: api.appConfig, staleTime: 5 * 60_000 });
  const config = query.data;
  const minimum = config && PLATFORM !== 'web' ? config.minimumVersion[PLATFORM] : undefined;
  return {
    config,
    updateRequired: needsUpdate(APP_VERSION, minimum),
    maintenance: config?.maintenance ?? null,
    isEnabled: (feature: string) => !!config?.features.includes(feature),
  };
}
