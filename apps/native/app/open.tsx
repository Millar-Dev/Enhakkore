import { isEnhakkoreUrl } from '@enhakkore/shared';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { Screen, Text } from '@/ui';

/**
 * An Enhakkore page the app does not show itself yet: opened in the in-app
 * browser, then back to where the member was. Only Enhakkore addresses are
 * opened from here, so this screen cannot be used to send people elsewhere.
 */
export default function OpenOnWebsite() {
  const { url } = useLocalSearchParams<{ url?: string }>();
  useEffect(() => {
    let target: URL | null = null;
    try {
      target = url ? new URL(url) : null;
    } catch {
      target = null;
    }
    const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
    if (!target || !isEnhakkoreUrl(target)) {
      leave();
      return;
    }
    void WebBrowser.openBrowserAsync(target.toString()).finally(leave);
  }, [url]);
  return (
    <Screen>
      <Text>Opening the Enhakkore website…</Text>
    </Screen>
  );
}
