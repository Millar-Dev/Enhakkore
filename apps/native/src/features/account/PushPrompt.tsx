import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { enablePush, hasPushToken, markPushAsked, pushAsked, pushPermission, pushSupported, type PushResult } from '@/core/push';
import { Button, Card, Text, useTheme } from '@/ui';

/**
 * A one-time card asking to turn on phone notifications, shown in context
 * (Chats), never at launch. "Not now" hides it for good; it can always be
 * turned on later in My Account → Notifications.
 */
export function PushPrompt() {
  const { t } = useTranslation();
  const theme = useTheme();
  const [show, setShow] = useState(false);
  const [result, setResult] = useState<PushResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Older Android versions grant notifications without asking, so the card
    // shows whenever this phone is not registered yet and not blocked.
    if (!pushSupported || pushAsked() || hasPushToken()) return;
    void pushPermission().then((p) => setShow(p !== 'denied')).catch(() => undefined);
  }, []);

  if (!show) return null;
  if (result) {
    return (
      <Card>
        <Text variant="caption" tone="muted">
          {t(`push.result.${result}`)}
        </Text>
      </Card>
    );
  }
  return (
    <Card>
      <Text variant="label">{t('push.promptTitle')}</Text>
      <Text variant="caption" tone="muted">
        {t('push.promptBody')}
      </Text>
      <View style={{ flexDirection: 'row', gap: theme.space[2] }}>
        <Button
          label={t('push.turnOn')}
          full={false}
          loading={busy}
          onPress={async () => {
            setBusy(true);
            setResult(await enablePush().catch(() => 'unavailable' as const));
            setBusy(false);
          }}
        />
        <Button
          label={t('push.notNow')}
          variant="secondary"
          full={false}
          onPress={() => {
            markPushAsked();
            setShow(false);
          }}
        />
      </View>
    </Card>
  );
}
