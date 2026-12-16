import { View } from 'react-native';
import { Card, Icon, Text, WhatsAppIcon, useTheme, type IconName } from '@/ui';

export interface WayToHelp {
  key: 'donate' | 'volunteer' | 'partner';
  icon: IconName;
  title: string;
  body: string;
  /** The words of the way in ("Donate", "Volunteer form", "Talk to us"). */
  action: string;
  /** The way in opens WhatsApp: its mark sits beside the words. */
  whatsapp?: boolean;
  onPress: () => void;
}

/**
 * Donate, Volunteer and Partner as three warm cards, each one button that goes
 * where it always went. Donate is the one gold card; the others stay quiet.
 */
export function WaysToHelp({ ways }: { ways: WayToHelp[] }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[3] }}>
      {ways.map((way) => {
        const gold = way.key === 'donate';
        return (
          <Card
            key={way.key}
            variant={gold ? 'gold' : 'surface'}
            onPress={way.onPress}
            accessibilityRole="button"
            accessibilityLabel={`${way.title}. ${way.body}`}
            accessibilityHint={way.action}
            testID={`impact-way-${way.key}`}
          >
            <View style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'flex-start' }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: gold ? t.colors.gold : t.colors.surfaceRaised,
                }}
              >
                <Icon name={way.icon} size={t.layout.icon.md} color={gold ? t.colors.onGold : t.colors.gold} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: t.space[1] }}>
                <Text variant="heading">{way.title}</Text>
                <Text tone="muted">{way.body}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingLeft: 44 + t.space[3] }}>
              {way.whatsapp ? <WhatsAppIcon size={t.layout.icon.sm} /> : null}
              <Text variant="label" weight="semibold" tone="gold">
                {way.action}
              </Text>
              <Icon name="arrow-right" size={t.layout.icon.sm} color={t.colors.gold} />
            </View>
          </Card>
        );
      })}
    </View>
  );
}
