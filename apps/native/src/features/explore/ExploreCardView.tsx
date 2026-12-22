import Ionicons from '@expo/vector-icons/Ionicons';
import type { ExploreCard } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { useTranslation } from 'react-i18next';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Text, useTheme } from '@/ui';
import { useRiseIn } from '@/ui/motion';
import { formatWhen } from './data';

/**
 * One row in Explore: photo, category, title, when, where, places/members.
 * Shows only what the server sent; nothing is filled in or guessed.
 */
export function ExploreCardView({ card, saved, onPress, onSave }: { card: ExploreCard; saved: boolean | null; onPress: () => void; onSave?: () => void }) {
  const t = useTheme();
  const rise = useRiseIn();
  const { t: tr, i18n } = useTranslation();
  const registration =
    card.registration === 'FULL'
      ? { label: tr('explore.full'), bg: t.colors.dangerSurface, fg: t.colors.danger }
      : card.registration === 'CLOSED'
        ? { label: card.type === 'EVENT' ? tr('explore.ended') : tr('explore.closed'), bg: t.colors.surfaceRaised, fg: t.colors.textMuted }
        : card.registration === 'OPEN'
          ? { label: tr('explore.open'), bg: t.colors.surfaceRaised, fg: t.colors.success }
          : null;
  const count =
    card.count > 0
      ? `${card.count.toLocaleString()} ${card.countLabel}${card.capacity ? ` ${tr('explore.of')} ${card.capacity}` : ''}`
      : card.type === 'COMMUNITY'
        ? tr('explore.beFirst')
        : card.capacity
          ? tr('explore.places', { count: card.capacity })
          : null;
  const category = card.category ?? (card.type === 'GATHERING' ? tr('explore.social') : tr(`explore.type.${card.type}`));
  const when = card.type === 'COMMUNITY' ? card.summary ?? card.where ?? '' : card.startsAt ? formatWhen(card.startsAt, i18n.language === 'sw' ? 'sw-TZ' : 'en-GB') : card.recurring ? tr('explore.repeats') : tr('explore.tba');
  const where = card.global ? tr('explore.worldwide') : card.where ?? [card.city, card.country].filter(Boolean).join(', ');

  return (
    <Animated.View style={rise}>
      <Pressable
        onPress={onPress}
        accessibilityRole="link"
        accessibilityLabel={`${card.title}. ${category}. ${when}. ${where}`}
        style={({ pressed }) => ({
          flexDirection: 'row',
          gap: t.space[3],
          padding: t.space[2],
          borderRadius: t.radius.card,
          borderWidth: 1,
          borderColor: t.colors.border,
          backgroundColor: t.colors.surface,
          opacity: pressed ? 0.85 : 1,
        })}
        testID="explore-card"
      >
        <View style={{ width: 84, height: 92, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center', borderWidth: card.image ? 0 : StyleSheet.hairlineWidth, borderColor: t.colors.border }}>
          {card.image ? (
            <Image source={{ uri: sized(card.image, 84) }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
          ) : (
            <Text variant="title" weight="bold" style={{ color: t.colors.headerAccent }} accessible={false}>
              {(category || card.title).trim().charAt(0).toUpperCase()}
            </Text>
          )}
        </View>
        <View style={{ flex: 1, paddingRight: onSave ? 36 : 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text variant="caption" weight="bold" style={{ color: t.colors.highlightText, textTransform: 'uppercase', flexShrink: 1 }} numberOfLines={1}>
              {category}
            </Text>
            {card.official && card.type === 'COMMUNITY' ? (
              <View style={{ backgroundColor: t.colors.successSurface, borderRadius: t.radius.pill, paddingHorizontal: 6 }}>
                <Text variant="caption" weight="bold" style={{ color: t.colors.success, fontSize: 10, lineHeight: 15 }}>
                  {tr('explore.official')}
                </Text>
              </View>
            ) : null}
          </View>
          <Text weight="bold" numberOfLines={2}>
            {card.title}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {when}
          </Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>
            {where}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            {registration ? (
              <View style={{ backgroundColor: registration.bg, borderRadius: t.radius.pill, paddingHorizontal: 6 }}>
                <Text variant="caption" weight="bold" style={{ color: registration.fg, fontSize: 11 }}>
                  {registration.label}
                </Text>
              </View>
            ) : null}
            {count ? (
              <Text variant="caption" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                {count}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
      {onSave ? (
        <Pressable
          onPress={onSave}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityState={{ selected: !!saved }}
          accessibilityLabel={saved ? tr('explore.unsave', { title: card.title }) : tr('explore.save', { title: card.title })}
          style={{ position: 'absolute', right: 6, top: 6, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
          testID="explore-save"
        >
          <Ionicons name={saved ? 'heart' : 'heart-outline'} size={22} color={saved ? t.colors.highlightText : t.colors.textMuted} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
}
