import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@enhakkore/api-client';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Screen, Text, TextField } from '@/ui';

export default function ForgotScreen() {
  const { t } = useTranslation();
  const { resetWithCode } = useSession();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<null | { emailConnected: boolean }>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  /** Accounts with two-factor sign-in also need the authenticator code to finish a reset. */
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'two_factor_required') {
        setNeedsTotp(true);
        setError(null);
        return;
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen keyboard>
      <Text variant="title" accessibilityRole="header">
        {t('auth.resetTitle')}
      </Text>
      <Text tone="muted">{t('auth.resetBody')}</Text>
      <TextField label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      {!sent ? (
        <Button
          label={t('auth.sendCode')}
          loading={busy}
          disabled={!email.includes('@')}
          onPress={() => run(async () => setSent(await api.auth.forgotPassword(email.trim())))}
        />
      ) : (
        <>
          <Card>
            <Text tone="muted">{sent.emailConnected ? t('auth.codeSent') : t('auth.emailOff')}</Text>
          </Card>
          <TextField
            label={t('auth.code')}
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
          />
          <TextField label={t('auth.newPassword')} value={password} onChangeText={setPassword} secret autoComplete="new-password" textContentType="newPassword" />
          {needsTotp ? (
            <>
              <Text tone="muted">{t('auth.twoFactorBody')}</Text>
              <TextField
                label={t('auth.twoFactorTitle')}
                value={totp}
                onChangeText={(v) => setTotp(v.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
              />
            </>
          ) : null}
          <Button
            label={t('auth.resetWithCode')}
            loading={busy}
            disabled={code.length !== 6 || password.length < 8 || (needsTotp && totp.length !== 6)}
            onPress={() => run(() => resetWithCode(email.trim(), code, password, needsTotp ? totp : undefined))}
          />
        </>
      )}
      {error ? <Text tone="danger" accessibilityLiveRegion="polite">{error}</Text> : null}
      <Button label={t('common.back')} variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
