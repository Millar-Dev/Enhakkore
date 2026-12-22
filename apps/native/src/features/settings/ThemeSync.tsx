import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';
import { useSession } from '@/core/session/SessionProvider';
import { colourThemeMemberChanged, syncColourTheme } from '@/core/settings/colourTheme';
import { useToast } from '@/ui';

/**
 * Keeps the colour theme in step with the server, in the background: at the
 * start, when someone signs in or out, and when the app comes back to the
 * front. If the theme in use was switched off, says that it is Monochrome now.
 */
export function ThemeSync() {
  const { status, user } = useSession();
  const { t } = useTranslation();
  const toast = useToast();
  const member = status === 'signedIn' ? (user?.id ?? null) : null;
  const known = status !== 'loading';

  useEffect(() => {
    if (!known) return;
    colourThemeMemberChanged();
    const check = async () => {
      if (await syncColourTheme(member)) toast.show({ message: t('settings.theme.switchedOff'), testID: 'theme-switched-off' });
    };
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => sub.remove();
  }, [known, member, t, toast]);

  return null;
}
