import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Card, Screen, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { CONFIRM_WORD, canDelete } from './data';

/**
 * Delete my account, required by the App Store and Google Play. The same
 * server step as the website (POST /me/delete-account): password, then typing
 * DELETE. Afterwards everything kept on this phone is removed too.
 */
export function DeleteAccountScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const { signOut } = useSession();
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const remove = async () => {
    setProblem(null);
    setBusy(true);
    try {
      await api.me.deleteAccount(password);
      Alert.alert(t('deleteAccount.title'), t('deleteAccount.done'));
      await signOut();
    } catch (error) {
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
      <TextField label={t('auth.password')} value={password} onChangeText={setPassword} secret showLabel={t('auth.showPassword')} hideLabel={t('auth.hidePassword')} autoComplete="current-password" />
      <TextField label={t('deleteAccount.typeWord', { word: CONFIRM_WORD })} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
      {problem ? <Banner message={problem} tone="danger" /> : null}
      <Button label={t('deleteAccount.confirm')} variant="danger" loading={busy} disabled={!canDelete(password, typed) || busy} onPress={() => void remove()} />
    </Screen>
  );
}
