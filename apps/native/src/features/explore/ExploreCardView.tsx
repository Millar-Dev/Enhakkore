import type { ExploreCard } from '@enhakkore/api-client';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Animated, View } from 'react-native';
import { Badge, MediaCard, MediaMeta, Skeleton, StatusPill, Text, useRiseIn, useTheme, type IconName, type PillStatus, type Theme } from '@/ui';
import { categoryIcon } from './categoryIcons';
import { formatWhen } from './data';

/**
 * The photo's shape on an Explore card: 2:1, a little lower than 16:9. At 360 × 780
 * it shows the first two cards' photos whole above the tab bar (16:9 leaves the
 * second one cut off), and the photos the members upload are mostly landscape.
 */
export const CARD_PHOTO_RATIO = 2;

/** The participation words the server sends (`countLabel`) that have their own plural forms. */
const PEOPLE = new Set(['joined', 'going', 'registered', 'members']);

export interface CardFacts {
  category: string;
  /** Communities: their summary (or place); everything else: the date, "Repeats" or "To be announced". */
  when: string;
  whenIcon: IconName;
  where: string;
  whereIcon: IconName;
  status: { status: PillStatus; label: string } | null;
  /** "3 going of 20", "1 member", "20 places": only from the server's own numbers. */
  people: string | null;
}

/** What a card says, from the server's fields only. Nothing is filled in or guessed. */
export function cardFacts(card: ExploreCard, tr: TFunction, language: string): CardFacts {
  const locale = language === 'sw' ? 'sw-TZ' : 'en-GB';
  const community = card.type === 'COMMUNITY';
  const category = card.category ?? (card.type === 'GATHERING' ? tr('explore.social') : tr(`explore.type.${card.type}`));
  const when = community
    ? card.summary ?? card.where ?? ''
    : card.startsAt
      ? formatWhen(card.startsAt, locale)
      : card.recurring
        ? tr('explore.repeats')
        : tr('explore.tba');
  const where = card.global ? tr('explore.worldwide') : card.where ?? [card.city, card.country].filter(Boolean).join(', ');
  const status: CardFacts['status'] =
    card.registration === 'FULL'
      ? { status: 'full', label: tr('explore.full') }
      : card.registration === 'CLOSED'
        ? { status: 'closed', label: card.type === 'EVENT' ? tr('explore.ended') : tr('explore.closed') }
        : card.registration === 'OPEN'
          ? { status: 'open', label: tr('explore.open') }
          : null;
  let people: string | null = null;
  if (card.count > 0) {
    const n = card.count.toLocaleString(locale);
    if (PEOPLE.has(card.countLabel)) {
      people = card.capacity
        ? tr(`explore.peopleOf.${card.countLabel}`, { count: card.count, n, capacity: card.capacity.toLocaleString(locale) })
        : tr(`explore.people.${card.countLabel}`, { count: card.count, n });
    } else {
      // A label this version of the app does not know yet: shown as the server wrote it.
      people = `${n} ${card.countLabel}${card.capacity ? ` ${tr('explore.of')} ${card.capacity}` : ''}`;
    }
  } else if (community) {
    people = tr('explore.beFirst');
  } else if (card.capacity) {
    people = tr('explore.places', { count: card.capacity });
  }
  return {
    category,
    when,
    whenIcon: card.recurring && !card.startsAt ? 'calendar-days' : 'calendar',
    where,
    whereIcon: card.global ? 'globe' : 'map-pin',
    status,
    people,
  };
}

/** The tab a card's type belongs to, for its category's fallback icon. */
const TAB_OF = { ACTIVITY: 'activities', GATHERING: 'activities', COMMUNITY: 'communities', EVENT: 'events' } as const;

/**
 * Where the save heart sits on a card `cardWidth` points wide, worked out from the
 * card's own parts (MediaCard's stacked layout): its 40-point circle 8 points in from
 * the photo's top-right corner, its 48-point touch area, the photo, and the top of the
 * title under the photo. Rectangles are from the card's top-left corner.
 */
export function heartPlacement(t: Pick<Theme, 'space' | 'touchTarget'>, cardWidth: number, ratio: number = CARD_PHOTO_RATIO) {
  const heart = 40;
  const inset = t.space[2];
  const slop = (t.touchTarget - heart) / 2;
  const border = 1;
  const photo = { x: border, y: border, width: cardWidth - border * 2, height: (cardWidth - border * 2) / ratio };
  const circle = { x: cardWidth - inset - heart, y: inset, width: heart, height: heart };
  const touch = { x: circle.x - slop, y: circle.y - slop, width: heart + slop * 2, height: heart + slop * 2 };
  return { inset, heart, slop, photo, circle, touch, titleTop: photo.y + photo.height + t.space[4] };
}

/**
 * One result in Explore, photo first: the category on the photo's top-left, the
 * heart top-right (its whole touch area on the photo, nowhere near the title), and
 * whether it is open or full along the photo's bottom. Under it the title, when,
 * where and who has joined. Shows only what the server sent.
 */
export function ExploreCardView({ card, saved, onPress, onSave, index = 0 }: { card: ExploreCard; saved: boolean | null; onPress: () => void; onSave?: () => void; index?: number }) {
  const t = useTheme();
  const rise = useRiseIn(index);
  const { t: tr, i18n } = useTranslation();
  const facts = cardFacts(card, tr, i18n.language);
  const community = card.type === 'COMMUNITY';
  const official = community && card.official;

  const badges = (
    <>
      <Badge label={facts.category} tone="gold" size="sm" testID="explore-card-category" />
      {official ? <Badge label={tr('explore.official')} tone="gold" variant="solid" icon="badge-check" size="sm" /> : null}
    </>
  );
  const status = facts.status ? <StatusPill status={facts.status.status} label={facts.status.label} size="sm" testID="explore-card-status" /> : null;
  const meta = (
    <>
      {community && card.summary ? (
        <Text variant="caption" tone="muted" numberOfLines={2}>
          {card.summary}
        </Text>
      ) : null}
      {!community && facts.when ? (
        <MediaMeta icon={facts.whenIcon} tone="default">
          {facts.when}
        </MediaMeta>
      ) : null}
      {facts.where ? (
        <MediaMeta icon={facts.whereIcon} numberOfLines={2}>
          {facts.where}
        </MediaMeta>
      ) : null}
      {facts.people ? (
        <MediaMeta icon="users" tone={card.count > 0 ? 'default' : 'muted'} testID="explore-card-people">
          {facts.people}
        </MediaMeta>
      ) : null}
    </>
  );
  const spoken = [card.title, facts.category, community ? card.summary : facts.when, facts.where, facts.status?.label, official ? tr('explore.official') : null, facts.people].filter(Boolean).join('. ');

  return (
    <Animated.View style={rise}>
      <MediaCard
        image={card.image}
        ratio={CARD_PHOTO_RATIO}
        fallbackIcon={categoryIcon(TAB_OF[card.type] ?? 'activities', card.chip ?? '')}
        title={card.title}
        // Three lines: long names ("Coffee & Code Meetup for Developers") show in full instead of stopping at "for …".
        titleLines={3}
        meta={meta}
        badges={badges}
        bottomBadges={status}
        onPress={onPress}
        accessibilityLabel={spoken}
        recyclingKey={`${card.type}:${card.id}`}
        imagePriority={index === 0 ? 'high' : undefined}
        // MediaCard draws the heart beside the card's touch area (screen readers reach both), on the photo's corner.
        favourite={
          onSave
            ? { saved: !!saved, onToggle: onSave, label: saved ? tr('explore.unsave', { title: card.title }) : tr('explore.save', { title: card.title }), testID: 'explore-save' }
            : undefined
        }
        testID="explore-card"
      />
    </Animated.View>
  );
}

/** Stand-ins for the first load only, shaped like the cards above: the 2:1 photo, a title and three detail lines. */
export function ExploreCardSkeleton({ count = 3, testID }: { count?: number; testID?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={tr('common.loading')} accessibilityState={{ busy: true }} style={{ gap: t.layout.cardGap }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ overflow: 'hidden', borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
          <Skeleton.Media ratio={CARD_PHOTO_RATIO} radius={0} accessibilityLabel={null} />
          <View style={{ padding: t.space[4], gap: t.space[2] }}>
            <Skeleton width="80%" height={18} />
            <Skeleton width="55%" height={12} />
            <Skeleton width="45%" height={12} />
            <Skeleton width="35%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}
