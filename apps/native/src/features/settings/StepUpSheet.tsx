import { stepUp, type StepUpAnswer, type StepUpHeaders, type StepUpPrompt } from '@enhakkore/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from '@/core/api';
import { tokenStore } from '@/core/session/tokenStore';
import { Banner, Button, Sheet, Text, TextField, useTheme } from '@/ui';

type Pending = StepUpPrompt & { resolve: (answer: StepUpAnswer | null) => void };

/**
 * "Confirm it's you" for sensitive account changes (A6): signing other devices
 * out (and, on the website, turning on two-factor sign-in) needs a recent
 * sign-in. When the API answers `reauth_required`, this sheet asks for the
 * password, and the authenticator code when the server asks for it (the same
 * steps as Change password), gets a 10-minute step-up token and retries.
 *
 *   const { withStepUp, sheet } = useStepUp();
 *   await withStepUp((headers) => api.settings.signOutDevice('others', headers));
 *   ...
 *   {sheet}
 */
export function useStepUp() {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const ask = useCallback(
    (prompt: StepUpPrompt) =>
      new Promise<StepUpAnswer | null>((resolve) => {
        pendingRef.current?.resolve(null);
        const next = { ...prompt, resolve };
        pendingRef.current = next;
        setPending(next);
      }),
    [],
  );

  const finish = useCallback((answer: StepUpAnswer | null) => {
    pendingRef.current?.resolve(answer);
    pendingRef.current = null;
    setPending(null);
  }, []);

  const withStepUp = useCallback(
    <T,>(run: (headers: StepUpHeaders) => Promise<T>) =>
      stepUp(run, { ask, confirm: async (answer) => api.auth.reauth(answer, await tokenStore.get()) }),
    [ask],
  );

  return { withStepUp, sheet: <StepUpSheet pending={pending} onDone={finish} /> };
}

export function StepUpSheet({ pending, onDone }: { pending: StepUpPrompt | null; onDone: (answer: StepUpAnswer | null) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const needsCode = !!pending?.needsCode;
  // A new prompt that is not just asking for the code starts with an empty password.
  useEffect(() => {
    if (pending && !pending.needsCode) setPassword('');
  }, [pending]);
  const ready = password.length > 0 && (!needsCode || /^\d{6}$/.test(code));

  const close = (answer: StepUpAnswer | null) => {
    setCode('');
    // Kept only while the server may still ask for the code; cleared on cancel or a fresh prompt.
    if (!answer) setPassword('');
    onDone(answer);
  };
  const submit = () => {
    if (!ready) return;
    close(needsCode ? { password, code } : { password });
  };

  return (
    <Sheet
      visible={!!pending}
      onClose={() => close(null)}
      title={tr('settings.stepUp.title')}
      keyboard
      testID="step-up"
      footer={
        <View style={{ flexDirection: 'row', gap: t.space[2] }}>
          <View style={{ flex: 1 }}>
            <Button label={tr('common.cancel')} variant="secondary" onPress={() => close(null)} testID="step-up-cancel" />
          </View>
          <View style={{ flex: 1 }}>
            <Button label={tr('settings.stepUp.confirm')} onPress={submit} disabled={!ready} testID="step-up-confirm" />
          </View>
        </View>
      }
    >
      <View style={{ gap: t.space[3] }}>
        <View style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center', padding: t.space[3], borderRadius: 20, backgroundColor: t.colors.surfaceInverse }}>
          <Ionicons name="shield-checkmark" size={24} color={t.colors.textInverse} />
          <Text variant="caption" style={{ flex: 1, color: t.colors.textInverse }}>{tr(needsCode ? 'settings.stepUp.bodyCode' : 'settings.stepUp.body')}</Text>
        </View>
        {pending?.problem ? <Banner tone="danger" message={pending.problem} /> : null}
        <TextField
          label={tr('settings.stepUp.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
          testID="step-up-password"
        />
        {needsCode ? (
          <TextField
            label={tr('settings.stepUp.code')}
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            onSubmitEditing={submit}
            testID="step-up-code"
          />
        ) : null}
      </View>
    </Sheet>
  );
}
