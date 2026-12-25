import { TICKET_LINES, formatMoney, paidStillLine, stillOwedLine } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';
import { ApiError } from '@enhakkore/api-client';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Card, Screen, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { CONFIRM_WORD, canDelete } from './data';

/**
 * Delete my account, required by the App Store and Google Play. The same
 * server step as the website (POST /me/delete-account): password, then typing
 * DELETE, plus the authenticator code when two-step sign-in is on. Afterwards
 * everything kept on this phone is removed too.
 */
export function DeleteAccountScreen() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('sw') ? 'sw' : 'en';
  // If this cannot be read, the account can still be deleted: the money stays owed either way.
  const before = useQuery({ queryKey: ['account', 'before-deletion'], queryFn: () => api.me.beforeDeleteAccount() }).data;
  const paid = before ? paidStillLine(before.paidTickets, before.paidTrips, locale) : null;
  const theme = useTheme();
  const { signOut } = useSession();
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The authenticator code, asked for once the server says two-step sign-in is on.
  const [needsTotp, setNeedsTotp] = useState(false);
  const [totp, setTotp] = useState('');

  const remove = async () => {
    setProblem(null);
    setBusy(true);
    try {
      await api.me.deleteAccount(password, totp.trim() || undefined);
      Alert.alert(t('deleteAccount.title'), t('deleteAccount.done'));
      await signOut();
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'two_factor_required' || error.code === 'two_factor_invalid')) setNeedsTotp(true);
      setProblem(errorMessage(error));
      setBusy(false);
    }
  };

  return (
    <Screen edges={['top', 'bottom']} keyboard>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">
          {t('deleteAccount.title')}
        </Text>
      </View>
      <Card>
        <Text>{t('deleteAccount.what')}</Text>
        <Text variant="caption" tone="muted">
          {t('deleteAccount.kept')}
        </Text>
        <Text variant="caption" tone="muted">
          {t('deleteAccount.held')}
        </Text>
        <Text variant="caption" tone="muted">
          {t('deleteAccount.records')}
        </Text>
      </Card>
      {before && (before.owed.length > 0 || paid) ? (
        <Card testID="delete-account-owed">
          {before.owed.map((owed) => <Text key={owed.currency} weight="semibold">{stillOwedLine(formatMoney(owed), locale)}</Text>)}
          {before.owed.length > 0 && before.owedOnTicket ? <Text>{TICKET_LINES.usePhone[locale]}</Text> : null}
          {paid ? <Text>{paid}</Text> : null}
        </Card>
      ) : null}
      <TextField label={t('auth.password')} value={password} onChangeText={setPassword} secret showLabel={t('auth.showPassword')} hideLabel={t('auth.hidePassword')} autoComplete="current-password" />
      {needsTotp ? <TextField label={t('auth.code')} hint={t('auth.twoFactorBody')} value={totp} onChangeText={(v) => setTotp(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} testID="delete-totp" /> : null}
      <TextField label={t('deleteAccount.typeWord', { word: CONFIRM_WORD })} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
      {problem ? <Banner message={problem} tone="danger" /> : null}
      <Button label={t('deleteAccount.confirm')} variant="danger" loading={busy} disabled={!canDelete(password, typed) || busy || (needsTotp && totp.length !== 6)} onPress={() => void remove()} />
    </Screen>
  );
}
