import { ONBOARDING_INTERESTS } from '@enhakkore/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { MIN_INTERESTS, skipOnboarding } from '@/features/onboarding/state';
import { Button, Screen, Text, useTheme } from '@/ui';

/** Same interest list as the website's onboarding; saved to the member's profile. */
export default function OnboardingScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { user, setUser } = useSession();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (name: string) => setPicked((p) => (p.includes(name) ? p.filter((x) => x !== name) : [...p, name]));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setUser(await api.me.update({ interests: picked }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const skip = () => {
    if (!user) return;
    skipOnboarding(user.id);
    setUser({ ...user }); // re-evaluates the route guard
  };

  return (
    <Screen>
      <Text variant="title" accessibilityRole="header">
        {t('onboarding.title')}
      </Text>
      <Text tone="muted">{t('onboarding.body')}</Text>
      {ONBOARDING_INTERESTS.map((group) => (
        <View key={group.title} style={{ gap: theme.space[2] }}>
          <Text variant="heading">{group.title}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space[2] }}>
            {group.items.map((item) => {
              const on = picked.includes(item.name);
              return (
                <Pressable
                  key={item.name}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={item.name}
                  onPress={() => toggle(item.name)}
                  style={{
                    minHeight: 40,
                    paddingHorizontal: theme.space[3],
                    borderRadius: theme.radius.pill,
                    borderWidth: 1,
                    borderColor: on ? theme.colors.primary : theme.colors.borderStrong,
                    backgroundColor: on ? theme.colors.primary : theme.colors.surface,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: theme.space[1],
                  }}
                >
                  <Text variant="label">{item.emoji}</Text>
                  <Text variant="label" tone={on ? 'onPrimary' : 'default'}>
                    {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      {error ? <Text tone="danger">{error}</Text> : null}
      <Button
        label={picked.length >= MIN_INTERESTS ? t('onboarding.done') : t('onboarding.pickMore')}
        disabled={picked.length < MIN_INTERESTS}
        loading={busy}
        onPress={save}
      />
      <Button label={t('onboarding.skip')} variant="ghost" onPress={skip} />
    </Screen>
  );
}
