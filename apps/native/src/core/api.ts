import { createClient, endpoints } from '@enhakkore/api-client';
import { API_URL, CLIENT_NAME } from './config/env';
import { tokenStore } from './session/tokenStore';
import { currentLanguage } from './i18n';
import { askEmailConfirm } from './emailGate';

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
  onSessionEnded: () => sessionEndedListeners.forEach((listener) => listener()),
  // Money, hosting and voting: the code sheet opens over the screen, then the request repeats once.
  confirmEmail: askEmailConfirm,
});

export const api = endpoints(client);
