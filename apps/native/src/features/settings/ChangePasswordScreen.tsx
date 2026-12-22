import Ionicons from '@expo/vector-icons/Ionicons';
import type { AuthResponse } from '@enhakkore/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ApiError } from '@enhakkore/api-client';
import { api, client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { tokenStore } from '@/core/session/tokenStore';
import { Banner, Button, Screen, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { Segment } from '../host/parts';
import { passwordProblem, passwordStrength } from './data';

type Mode = 'change' | 'code';

/**
 * Change password, as on the website's Settings page (POST /auth/password).
 * The server signs out every other device and returns a fresh session for
 * this phone. Forgot the current one? A code is emailed and the new password
 * is set with it (the same reset the sign-in screen uses), still in the app.
 */
export function ChangePasswordScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const { user, setUser } = useSession();
  const [mode, setMode] = useState<Mode>('change');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  // The authenticator code, asked for once the server says two-factor sign-in is on.
  const [totp, setTotp] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const strength = passwordStrength(next);

  const finish = async (token: string, message: string) => {
    // This phone keeps working with the new session; the old one has ended.
    await tokenStore.set(token);
    setCurrent('');
    setNext('');
    setAgain('');
    setCode('');
    setDone(message);
    void qc.invalidateQueries({ queryKey: ['settings', 'devices'] });
  };

  const change = async () => {
    setProblem(null);
    setDone(null);
    const issue = passwordProblem(current, next, again);
    if (issue) return setProblem(tr(`acct.password.problem.${issue}`));
    setBusy(true);
    try {
      const result = await client.post<{ ok: true; token: string }>('/auth/password', { currentPassword: current, newPassword: next, ...(totp.trim() ? { code: totp.trim() } : {}) });
      setTotp('');
      setNeedsTotp(false);
      await finish(result.token, tr('acct.password.changed'));
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'two_factor_required' || error.code === 'two_factor_invalid')) setNeedsTotp(true);
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const sendCode = async () => {
    if (!user?.email) return;
    setProblem(null);
    setBusy(true);
    try {
      const result = await api.auth.forgotPassword(user.email);
      setCodeSent(true);
      setDone(result.emailConnected ? tr('acct.password.codeSent', { email: user.email }) : result.message);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const resetWithCode = async () => {
    if (!user?.email) return;
    setProblem(null);
    setDone(null);
    if (!/^\d{6}$/.test(code.trim())) return setProblem(tr('acct.password.problem.code'));
    const issue = passwordProblem('x', next, again);
    if (issue && issue !== 'same') return setProblem(tr(`acct.password.problem.${issue}`));
    setBusy(true);
    try {
      const result: AuthResponse = await api.auth.resetWithCode(user.email, code.trim(), next);
      setUser(result.user);
      await finish(result.token, tr('acct.password.changed'));
      setCodeSent(false);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const bars = [1, 2, 3].map((n) => (
    <View key={n} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: strength >= n ? (strength === 3 ? t.colors.success : t.colors.highlight) : t.colors.border }} />
  ));

  return (
    <Screen keyboard>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">{tr('settings.changePassword')}</Text>
      </View>

      <View style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center', padding: t.space[4], borderRadius: 20, backgroundColor: t.colors.surfaceInverse }}>
        <Ionicons name="shield-checkmark" size={28} color={t.colors.textInverse} />
        <Text variant="caption" style={{ flex: 1, color: t.colors.textInverse }}>{tr('acct.password.intro')}</Text>
      </View>

      <Segment label={tr('settings.changePassword')} items={[['change', tr('acct.password.mode.change')], ['code', tr('acct.password.mode.code')]]} value={mode} onChange={(m) => { setMode(m); setProblem(null); setDone(null); }} />

      {problem ? <Banner tone="danger" message={problem} /> : null}
      {done ? <Banner message={done} /> : null}

      {mode === 'change' ? (
        <>
          <TextField label={tr('acct.password.current')} value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" testID="pw-current" />
          {needsTotp ? <TextField label={tr('auth.code')} hint={tr('auth.twoFactorBody')} value={totp} onChangeText={(v) => setTotp(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} testID="pw-totp" /> : null}
        </>
      ) : (
        <>
          <Text tone="muted">{tr('acct.password.codeIntro', { email: user?.email ?? '' })}</Text>
          <Button label={codeSent ? tr('acct.password.resend') : tr('auth.sendCode')} variant="secondary" onPress={() => void sendCode()} loading={busy && !codeSent} disabled={busy || !user?.email} />
          {codeSent ? <TextField label={tr('acct.password.code')} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} testID="pw-code" /> : null}
        </>
      )}

      {mode === 'change' || codeSent ? (
        <>
          <TextField label={tr('acct.password.new')} value={next} onChangeText={setNext} secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" hint={tr('acct.password.rule')} testID="pw-new" />
          {next ? (
            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>{bars}</View>
              <Text variant="caption" tone="muted">{tr(`acct.password.strength.${strength}`)}</Text>
            </View>
          ) : null}
          <TextField label={tr('acct.password.again')} value={again} onChangeText={setAgain} secureTextEntry autoCapitalize="none" autoComplete="new-password" textContentType="newPassword" testID="pw-again" />
          <Button label={tr('settings.changePassword')} onPress={() => void (mode === 'change' ? change() : resetWithCode())} loading={busy} disabled={busy || !next || !again || (mode === 'change' ? !current : code.length !== 6)} />
        </>
      ) : null}

      <Text variant="caption" tone="faint">{tr('acct.password.othersSignedOut')}</Text>
      {done ? <Button label={tr('settings.title')} variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/account/settings'))} /> : null}
    </Screen>
  );
}
