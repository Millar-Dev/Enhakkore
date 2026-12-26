import { ApiError } from '@enhakkore/api-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { api } from '@/core/api';
import { registerEmailConfirmAsker } from '@/core/emailGate';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Sheet, Text, TextField, useTheme } from '@/ui';

/**
 * "Confirm your email" over the current screen, when a money, hosting or voting action
 * needs a confirmed address (core/emailGate.ts). A code is emailed as it opens; once the
 * 6 digits are accepted, the action the member was taking goes ahead by itself.
 * Uses only the approved verifyEmail.* wording. Mounted once, inside SessionProvider.
 */
export function EmailConfirmSheetHost() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { user, setUser } = useSession();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'danger'; message: string } | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const pending = useRef<Promise<boolean> | null>(null);

  const finish = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    pending.current = null;
    setOpen(false);
    setCode('');
    setBusy(false);
    setNote(null);
  }, []);

  const send = useCallback(
    async (opening: boolean) => {
      setBusy(true);
      try {
        await api.auth.sendEmailCode();
        if (!opening && user) setNote({ tone: 'success', message: tr('verifyEmail.sent', { email: user.email }) });
      } catch (error) {
        // Just after sign-up the welcome code still works, so the one-minute wait is not shown on opening.
        if (!(opening && error instanceof ApiError && error.code === 'verify_cooldown')) setNote({ tone: 'danger', message: errorMessage(error) });
      } finally {
        setBusy(false);
      }
    },
    [tr, user],
  );

  useEffect(() => {
    registerEmailConfirmAsker(() => {
      if (!pending.current) {
        pending.current = new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setOpen(true);
        });
      }
      return pending.current;
    });
    return () => {
      registerEmailConfirmAsker(null);
      resolver.current?.(false);
      resolver.current = null;
      pending.current = null;
    };
  }, []);

  useEffect(() => {
    if (open) void send(true);
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const confirm = async () => {
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setNote(null);
    try {
      await api.auth.verifyEmail(code);
      if (user) setUser({ ...user, emailVerified: true });
      finish(true);
    } catch (error) {
      setBusy(false);
      setCode('');
      setNote({ tone: 'danger', message: errorMessage(error) });
    }
  };

  return (
    <Sheet
      visible={open}
      onClose={() => finish(false)}
      title={tr('verifyEmail.title')}
      keyboard
      testID="email-confirm-sheet"
      footer={
        <View style={{ gap: t.space[2] }}>
          <Button label={tr('verifyEmail.confirm')} loading={busy} disabled={busy || code.length !== 6} onPress={() => void confirm()} testID="email-confirm-submit" />
          <Button label={tr('verifyEmail.resend')} variant="ghost" disabled={busy} onPress={() => void send(false)} testID="email-confirm-resend" />
        </View>
      }
    >
      <View style={{ gap: t.space[3] }}>
        <Text tone="muted">{tr('verifyEmail.body', { email: user?.email ?? '' })}</Text>
        <TextField
          label={tr('auth.code')}
          value={code}
          onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={6}
          autoFocus
          testID="email-confirm-code"
        />
        {note ? <Banner message={note.message} tone={note.tone} /> : null}
      </View>
    </Sheet>
  );
}
