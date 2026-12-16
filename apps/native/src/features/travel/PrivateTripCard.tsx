import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, GradientFill, Icon, Text, useTheme } from '@/ui';

export interface PrivateTripCardProps {
  /** Opens the private trip request (the in-app form). */
  onRequest: () => void;
  /** Plans on WhatsApp; left out when the site has no WhatsApp number. */
  onWhatsApp?: () => void;
}

/**
 * Private & custom trips, in a few words and two clear ways in: send a trip
 * request in the app, or plan it on WhatsApp. A warm gold glow from the corner
 * sets it apart from the trip cards without competing with their gold button.
 */
export function PrivateTripCard({ onRequest, onWhatsApp }: PrivateTripCardProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mark = t.space[12];
  return (
    <View
      testID="private-trip-card"
      style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden', padding: t.space[5], gap: t.space[4] }}
    >
      <GradientFill
        direction="diagonal"
        stops={[
          { offset: 0, color: t.colors.goldSoft },
          { offset: 0.6, color: t.colors.surface },
          { offset: 1, color: t.colors.surface },
        ]}
      />
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[4] }}>
        <View
          aria-hidden
          style={{ width: mark, height: mark, borderRadius: mark / 2, borderWidth: 1, borderColor: t.colors.gold, backgroundColor: t.colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="plane" size={t.layout.icon.lg} color={t.colors.gold} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: t.space[1] }}>
          <Text variant="micro" weight="bold" tone="gold" style={{ textTransform: 'uppercase', letterSpacing: 0.8 }}>
            {tr('travel.privateKicker')}
          </Text>
          <Text variant="title" accessibilityRole="header" style={{ fontSize: t.type.section.size + 2, lineHeight: t.type.section.lineHeight + 2 }}>
            {tr('travel.privateTitle')}
          </Text>
        </View>
      </View>
      <Text tone="muted">{tr('travel.privateBody')}</Text>
      <View style={{ gap: t.space[2] }}>
        <Button label={tr('travel.sendRequest')} variant="outline" icon="arrow-right" iconPosition="end" onPress={onRequest} testID="private-trip-start" />
        {onWhatsApp ? <Button label={tr('travel.planOnWhatsApp')} variant="secondary" icon="message-circle" onPress={onWhatsApp} testID="private-trip-whatsapp" /> : null}
      </View>
    </View>
  );
}
