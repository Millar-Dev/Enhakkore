import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Banner, Button, Card, Text, TextField, useTheme } from '@/ui';
import { Sheet } from '../host/parts';
import { formatDobInput, validDob, type DobStatus } from './data';

const KEY = ['me', 'date-of-birth'];
const pretty = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * A saved date of birth on Edit profile: shown locked, with "Request a
 * correction" and the status of any request. The safety team reviews every
 * correction; the member cannot change a saved date themselves (H-5).
 */
export function DobCorrection({ saved }: { saved: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const queryClient = useQueryClient();
  // The saved date shows at once; the request status refreshes in the background.
  const status = useQuery({ queryKey: KEY, queryFn: () => client.get<DobStatus>('/me/date-of-birth'), staleTime: 30_000 });
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const s = status.data;
  const pending = s?.request?.status === 'PENDING' ? s.request : null;
  const last = s?.request && s.request.status !== 'PENDING' ? s.request : null;

  const send = async () => {
    setProblem(null);
    if (!validDob(date)) return setProblem(t('profile.dobInvalid'));
    if (reason.trim().length < 10) return setProblem(t('profile.dobReasonShort'));
    setBusy(true);
    try {
      const request = await client.post<NonNullable<DobStatus['request']>>('/me/date-of-birth/correction', { dateOfBirth: date, reason: reason.trim() });
      queryClient.setQueryData<DobStatus>(KEY, (old) => (old ? { ...old, request } : old));
      void queryClient.invalidateQueries({ queryKey: KEY });
      setOpen(false);
      setDate('');
      setReason('');
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text variant="label" tone="muted">{t('profile.dobLocked')}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space[2] }}>
        <Ionicons name="lock-closed" size={16} color={theme.colors.textMuted} />
        <Text style={{ flex: 1 }} testID="profile-dob-locked">{pretty(s?.dateOfBirth ?? saved)}</Text>
        {pending ? (
          <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: theme.colors.accent }} testID="profile-dob-pending">
            <Text variant="caption" weight="bold" style={{ color: theme.colors.onAccent }}>{t('profile.dobPending')}</Text>
          </View>
        ) : (
          <Pressable onPress={() => { setProblem(null); setOpen(true); }} accessibilityRole="button" hitSlop={8} testID="profile-dob-request">
            <Text variant="label" weight="bold" style={{ color: theme.colors.highlightText }}>{t('profile.dobRequest')}</Text>
          </Pressable>
        )}
      </View>
      {pending ? <Text variant="caption" tone="muted">{t('profile.dobPendingNote', { date: pretty(pending.requestedDob) })}</Text> : null}
      {!pending && last ? <Text variant="caption" tone="muted">{t(last.status === 'APPROVED' ? 'profile.dobApproved' : 'profile.dobRejected')}{last.note ? ` ${last.note}` : ''}</Text> : null}
      {s?.discoveryPausedUntil ? <Banner tone="warning" message={t('profile.dobPaused', { date: new Date(s.discoveryPausedUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }) })} /> : null}
      <Text variant="caption" tone="muted">{t('profile.dobLockedHint')}</Text>

      <Sheet
        visible={open}
        title={t('profile.dobSheetTitle')}
        onClose={() => setOpen(false)}
        testID="profile-dob-sheet"
        footer={<Button label={t('profile.dobSend')} loading={busy} onPress={send} testID="profile-dob-send" />}
      >
        <TextField label={t('profile.dobNew')} value={date} onChangeText={(v) => setDate(formatDobInput(v))} placeholder="2001-07-24" keyboardType="number-pad" maxLength={10} />
        <TextField label={t('profile.dobReason')} value={reason} onChangeText={setReason} placeholder={t('profile.dobReasonPlaceholder')} multiline maxLength={500} />
        {problem ? <Banner tone="danger" message={problem} /> : null}
        <Text variant="caption" tone="muted">{t('profile.dobSheetNote')}</Text>
      </Sheet>
    </Card>
  );
}
