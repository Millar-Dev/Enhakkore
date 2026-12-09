import { Link } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSession } from '@/core/session/SessionProvider';
import { signInFailure } from '@/features/auth/signInFlow';
import { Button, Logo, Screen, Text, TextField, useTheme } from '@/ui';
import type { TextFieldHandle } from '@/ui/TextField';

export default function SignInScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextFieldHandle>(null);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password, needsCode ? code.trim() : undefined);
    } catch (e) {
      const outcome = signInFailure(e, needsCode);
      if (outcome.kind === 'needsCode') setNeedsCode(true);
      else setError(outcome.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen keyboard>
      <View style={{ paddingTop: theme.space[6], gap: theme.space[3] }}>
        <Logo width={150} />
        <Text variant="title" center accessibilityRole="header">
          {t('auth.welcomeTitle')}
        </Text>
        <Text tone="muted" center>
          {t('auth.welcomeBody')}
        </Text>
      </View>
      <TextField
        label={t('auth.email')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <TextField
        ref={passwordRef}
        label={t('auth.password')}
        value={password}
        onChangeText={setPassword}
        secret
        showLabel={t('auth.showPassword')}
        hideLabel={t('auth.hidePassword')}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType={needsCode ? 'next' : 'go'}
        onSubmitEditing={needsCode ? undefined : submit}
      />
      {needsCode ? (
        <View style={{ gap: theme.space[2] }}>
          <Text variant="heading">{t('auth.twoFactorTitle')}</Text>
          <Text tone="muted">{t('auth.twoFactorBody')}</Text>
          <TextField
            label={t('auth.code')}
            testID="two-factor-code"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            autoFocus
            returnKeyType="go"
            onSubmitEditing={submit}
          />
        </View>
      ) : null}
      {error ? (
        <Text tone="danger" accessibilityLiveRegion="polite" testID="sign-in-error">
          {error}
        </Text>
      ) : null}
      <Button label={t('auth.signIn')} onPress={submit} loading={busy} disabled={!email || !password || (needsCode && code.length !== 6)} />
      <Link href="/forgot" asChild>
        <Button label={t('auth.forgot')} variant="ghost" />
      </Link>
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: theme.space[2], flexWrap: 'wrap' }}>
        <Text tone="muted">{t('auth.noAccount')}</Text>
        <Link href="/sign-up" asChild>
          <Button label={t('auth.signUp')} variant="secondary" full={false} />
        </Link>
      </View>
    </Screen>
  );
}
