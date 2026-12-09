import { ApiError } from '@enhakkore/api-client';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage, fieldErrors } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { CountryField } from '@/features/auth/CountryField';
import { Button, Screen, Text, TextField, useTheme } from '@/ui';

const DOB = /^\d{4}-\d{2}-\d{2}$/;

export default function SignUpScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { register } = useSession();
  const [form, setForm] = useState({ name: '', username: '', email: '', password: '', country: '', dateOfBirth: '' });
  const [accepted, setAccepted] = useState(false);
  const [usernameState, setUsernameState] = useState<'idle' | 'free' | 'taken'>('idle');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  // Ask the server whether the username is free, after typing pauses.
  useEffect(() => {
    const name = form.username.trim().toLowerCase();
    if (name.length < 3) return setUsernameState('idle');
    const timer = setTimeout(() => {
      api.auth
        .usernameAvailable(name)
        .then((r) => setUsernameState(r.available ? 'free' : 'taken'))
        .catch(() => setUsernameState('idle'));
    }, 400);
    return () => clearTimeout(timer);
  }, [form.username]);

  const valid =
    form.name.trim().length >= 2 && form.email.includes('@') && form.password.length >= 8 && !!form.country && DOB.test(form.dateOfBirth) && accepted && usernameState !== 'taken';

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await register({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        country: form.country,
        dateOfBirth: form.dateOfBirth,
        acceptedTerms: true,
        ...(form.username.trim() ? { username: form.username.trim().toLowerCase() } : {}),
      });
    } catch (e) {
      setErrors(fieldErrors(e));
      setError(e instanceof ApiError && e.code === 'validation_error' && Object.keys(fieldErrors(e)).length ? t('errors.validation_error') : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen keyboard>
      <Text variant="title" accessibilityRole="header">
        {t('auth.signUp')}
      </Text>
      <TextField label={t('auth.name')} value={form.name} onChangeText={set('name')} autoComplete="name" error={errors.name} />
      <TextField
        label={t('auth.username')}
        value={form.username}
        onChangeText={(v) => set('username')(v.replace(/\s/g, ''))}
        autoCapitalize="none"
        autoCorrect={false}
        hint={usernameState === 'free' ? t('auth.usernameFree') : t('auth.usernameHint')}
        error={usernameState === 'taken' ? t('auth.usernameTaken') : errors.username}
      />
      <TextField
        label={t('auth.email')}
        value={form.email}
        onChangeText={set('email')}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        error={errors.email}
      />
      <TextField
        label={t('auth.newPassword')}
        value={form.password}
        onChangeText={set('password')}
        secret
        showLabel={t('auth.showPassword')}
        hideLabel={t('auth.hidePassword')}
        autoComplete="new-password"
        textContentType="newPassword"
        error={errors.password}
      />
      <CountryField label={t('auth.country')} value={form.country} onChange={set('country')} error={errors.country} />
      <TextField
        label={t('auth.dateOfBirth')}
        value={form.dateOfBirth}
        onChangeText={(v) => set('dateOfBirth')(v.replace(/[^\d-]/g, '').slice(0, 10))}
        keyboardType="numbers-and-punctuation"
        hint={t('auth.dateOfBirthHint')}
        error={errors.dateOfBirth}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: accepted }}
        onPress={() => setAccepted((a) => !a)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[3], minHeight: theme.touchTarget }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: theme.colors.primary,
            backgroundColor: accepted ? theme.colors.primary : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {accepted ? <Text tone="onPrimary" variant="caption" weight="bold">✓</Text> : null}
        </View>
        <Text style={{ flex: 1 }}>{t('auth.acceptTerms')}</Text>
      </Pressable>
      <Button label={t('auth.readTerms')} variant="ghost" onPress={() => void Linking.openURL(`${WEBSITE_URL}/legal/terms`)} />
      {error ? <Text tone="danger" accessibilityLiveRegion="polite">{error}</Text> : null}
      <Button label={t('auth.signUp')} onPress={submit} loading={busy} disabled={!valid} />
      <Button label={t('auth.haveAccount')} variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
