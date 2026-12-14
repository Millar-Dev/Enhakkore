import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Button } from './Button';
import { PressableScale } from './PressableScale';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ReportReason {
  key: string;
  /** What the member reads, in their language. */
  label: string;
  /** What the safety team reads: always English, like the website's reports. */
  sendAs: string;
}

/** The radio circle beside each reason, and the dot inside it when chosen. */
const RADIO = 22;
const RADIO_DOT = 10;

/**
 * A report form that works the same on iPhone and Android (Android alerts
 * show at most three buttons, so a list of reasons needs its own sheet).
 * With `blockName`, the member can also block that person in the same step.
 * It slides up as the app's Sheet; Send stays pinned at the bottom.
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
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      testID="report-sheet"
      footer={
        <>
          {problem ? (
            <Text tone="danger" accessibilityLiveRegion="polite">
              {problem}
            </Text>
          ) : null}
          <Button label={tr('report.send')} onPress={() => void send()} disabled={!reason} loading={busy} testID="report-send" />
        </>
      }
    >
      <View style={{ gap: t.space[3] }}>
        <Text tone="muted">{body}</Text>
        <View accessibilityRole="radiogroup" style={{ gap: t.space[2] }}>
          {reasons.map((r) => {
            const on = r.key === reason;
            return (
              <PressableScale
                key={r.key}
                onPress={() => setReason(r.key)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                haptic={on ? false : 'selection'}
                scaleTo={t.motion.scale.card}
                testID={`report-reason-${r.key}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: t.space[3],
                  minHeight: 52,
                  paddingHorizontal: t.space[4],
                  paddingVertical: t.space[2],
                  borderRadius: t.radius.field,
                  borderWidth: 1,
                  borderColor: on ? t.colors.gold : t.colors.border,
                  backgroundColor: on ? t.colors.goldSoft : t.colors.surface,
                }}
              >
                <View
                  style={{
                    width: RADIO,
                    height: RADIO,
                    borderRadius: RADIO / 2,
                    borderWidth: 2,
                    borderColor: on ? t.colors.gold : t.colors.borderControl,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {on ? <View style={{ width: RADIO_DOT, height: RADIO_DOT, borderRadius: RADIO_DOT / 2, backgroundColor: t.colors.gold }} /> : null}
                </View>
                <Text style={{ flex: 1 }}>{r.label}</Text>
              </PressableScale>
            );
          })}
        </View>
        {blockName ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2] }}>
            <Text style={{ flex: 1 }}>{tr('report.alsoBlock', { name: blockName })}</Text>
            <Switch
              value={alsoBlock}
              onValueChange={setAlsoBlock}
              accessibilityLabel={tr('report.alsoBlock', { name: blockName })}
              testID="report-also-block"
              trackColor={{ false: t.colors.borderControl, true: t.colors.gold }}
              thumbColor={t.colors.text}
              ios_backgroundColor={t.colors.borderControl}
            />
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
