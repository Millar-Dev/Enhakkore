import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { Button } from './Button';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ReportReason {
  key: string;
  /** What the member reads, in their language. */
  label: string;
  /** What the safety team reads: always English, like the website's reports. */
  sendAs: string;
}

/**
 * A report form that works the same on iPhone and Android (Android alerts
 * show at most three buttons, so a list of reasons needs its own sheet).
 * With `blockName`, the member can also block that person in the same step.
 */
export function ReportSheet({
  visible,
  title,
  body,
  reasons,
  blockName,
  onSubmit,
  onClose,
}: {
  visible: boolean;
  title: string;
  body: string;
  reasons: readonly ReportReason[];
  blockName?: string | null;
  onSubmit: (reason: string, alsoBlock: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [reason, setReason] = useState<string | null>(null);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setReason(null);
    setAlsoBlock(false);
    setProblem(null);
  }, [visible]);

  const send = async () => {
    const chosen = reasons.find((r) => r.key === reason);
    if (!chosen) return;
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit(chosen.sendAs, !!blockName && alsoBlock);
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: t.space[4], gap: t.space[3] }}>
          <Text variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            {title}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tr('common.close')} hitSlop={10} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={24} color={t.colors.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: t.space[4], paddingBottom: t.space[6], gap: t.space[3] }} testID="report-sheet">
          <Text tone="muted">{body}</Text>
          <View accessibilityRole="radiogroup" style={{ gap: t.space[2] }}>
            {reasons.map((r) => {
              const on = r.key === reason;
              return (
                <Pressable
                  key={r.key}
                  onPress={() => setReason(r.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  testID={`report-reason-${r.key}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 52, paddingHorizontal: t.space[3], borderRadius: t.radius.field, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: t.colors.surface }}
                >
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? t.colors.primary : t.colors.textMuted} />
                  <Text style={{ flex: 1 }}>{r.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {blockName ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2] }}>
              <Text style={{ flex: 1 }}>{tr('report.alsoBlock', { name: blockName })}</Text>
              <Switch value={alsoBlock} onValueChange={setAlsoBlock} accessibilityLabel={tr('report.alsoBlock', { name: blockName })} testID="report-also-block" />
            </View>
          ) : null}
          {problem ? <Text style={{ color: t.colors.danger }}>{problem}</Text> : null}
          <Button label={tr('report.send')} onPress={() => void send()} disabled={!reason} loading={busy} testID="report-send" />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
