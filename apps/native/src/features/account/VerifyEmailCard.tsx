import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Card, Text, TextField, useTheme } from '@/ui';

/**
 * "Confirm your email" on the Me screen: shown until the member types the 6-digit code emailed at
 * sign-up (POST /auth/email/verify), with "Send a new code". Nothing else waits on it.
 */
export function VerifyEmailCard() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { user, setUser } = useSession();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'danger'; message: string } | null>(null);

  if (!user || user.emailVerified !== false) return null;

  const confirm = async () => {
    setBusy(true);
    setNote(null);
    try {
      await api.auth.verifyEmail(code);
      setUser({ ...user, emailVerified: true });
    } catch (error) {
      setNote({ tone: 'danger', message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setNote(null);
    try {
      await api.auth.sendEmailCode();
      setCode('');
      setNote({ tone: 'success', message: t('verifyEmail.sent', { email: user.email }) });
    } catch (error) {
      setNote({ tone: 'danger', message: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card testID="verify-email">
      <Text variant="heading">{t('verifyEmail.title')}</Text>
      <Text tone="muted">{t('verifyEmail.body', { email: user.email })}</Text>
      <TextField
        label={t('auth.code')}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        testID="verify-email-input"
      />
      {note ? <Banner message={note.message} tone={note.tone} /> : null}
      <View style={{ gap: theme.space[2] }}>
        <Button label={t('verifyEmail.confirm')} loading={busy} disabled={busy || code.length !== 6} onPress={() => void confirm()} />
        <Button label={t('verifyEmail.resend')} variant="ghost" disabled={busy} onPress={() => void resend()} />
      </View>
    </Card>
  );
}
