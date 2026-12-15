import { createClient, endpoints } from '@enhakkore/api-client';
import { API_URL, CLIENT_NAME } from './config/env';
import { tokenStore } from './session/tokenStore';
import { currentLanguage } from './i18n';
import { deviceTimeZone } from './timeZone';

/** Listeners told when the API ends the session (signed out elsewhere, password changed). */
const sessionEndedListeners = new Set<() => void>();
export function onSessionEnded(listener: () => void) {
  sessionEndedListeners.add(listener);
  return () => sessionEndedListeners.delete(listener);
}

export const client = createClient({
  baseUrl: API_URL,
  tokens: tokenStore,
  clientName: CLIENT_NAME,
  language: currentLanguage,
  timeZone: () => deviceTimeZone(),
  onSessionEnded: () => sessionEndedListeners.forEach((listener) => listener()),
});

export const api = endpoints(client);
