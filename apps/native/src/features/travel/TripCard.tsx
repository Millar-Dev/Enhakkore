import type { TripListing } from '@enhakkore/api-client';
import { useTranslation } from 'react-i18next';
import { View, type LayoutChangeEvent } from 'react-native';
import { sized } from '@/core/images';
import { Badge, FavouriteButton, Icon, PressableScale, StatusPill, Text, buttonLook, useTheme } from '@/ui';
import { CoverCaption, Fact, coverHeight } from './cardParts';
import { leadPrice } from './data';
import { NBSP, availabilityOf, cardRange, lengthLabel, stagePill, titleSize, typeKey } from './format';
import { TripCover } from './TripCover';

/** The heart on a card: shown only for a signed-in member, on a trip the API gave an id. */
export interface TripCardFavourite {
  saved: boolean;
  onToggle: () => void;
}

export interface TripCardProps {
  trip: TripListing;
  /** The card's width in points: the cover is downloaded at this size. */
  width: number;
  /** For the dates ('en-GB' or 'sw-TZ'). */
  locale: string;
  onPress: () => void;
  /** Called as the finger lands: a good moment to start loading the trip page. */
  onPressIn?: () => void;
  favourite?: TripCardFavourite;
  /** The first card on screen loads its photo first. */
  priority?: 'high' | 'normal';
  /** Keeps every card in a row the same height (the tallest details block). */
  detailsMinHeight?: number;
  /** Reports the natural height of the details block, for detailsMinHeight. */
  onDetailsLayout?: (height: number) => void;
}

/** What a screen reader hears for a trip card: its name, dates and destination. */
export function tripCardLabel(title: string, dates: string | null, destination: string | null): string {
  return [title, dates?.replace(new RegExp(NBSP, 'g'), ' '), destination].filter(Boolean).join('. ');
}

/**
 * An upcoming trip package: a cinematic cover (its kind, the heart, its stage and
 * its name in serif melting into the card), then only the facts the trip has:
 * dates and length, destination, places left, the price per person, and one gold
 * "View package" action. A fact the trip does not have is left out, never filled in.
 * The whole card opens the trip; the heart is its own button beside it.
 */
export function TripCard({ trip, width, locale, onPress, onPressIn, favourite, priority = 'normal', detailsMinHeight, onDetailsLayout }: TripCardProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const next = trip.nextDeparture;
  const range = cardRange(trip, locale);
  const length = lengthLabel(tr, trip);
  const places = availabilityOf(next);
  const stage = stagePill(trip.stage);
  const kind = typeKey(trip.type);
  const cover = coverHeight(width);
  const cta = buttonLook(t, 'primary');

  return (
    <View style={{ width }}>
      <PressableScale
        testID="trip-card"
        accessibilityRole="link"
        accessibilityLabel={tripCardLabel(trip.title, range, trip.destinationLabel)}
        accessibilityHint={tr('travel.card.viewPackage')}
        onPress={onPress}
        onPressIn={onPressIn}
        scaleTo={t.motion.scale.card}
        style={{ backgroundColor: t.colors.surface, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
      >
        <View style={{ height: cover, backgroundColor: t.colors.skeleton }}>
          <TripCover
            uri={sized(trip.heroImage, width)}
            slug={trip.slug}
            label={trip.destinationLabel}
            recyclingKey={trip.slug}
            priority={priority}
            fallbackStyle={{ justifyContent: 'flex-start', paddingTop: t.space[12] }}
          />
          <CoverCaption>
            {stage ? <StatusPill status={stage.status} label={tr(stage.key)} size="sm" testID="trip-stage" /> : null}
            <Text variant="title" numberOfLines={4} style={titleSize(trip.title, t.type.title)}>
              {trip.title}
            </Text>
          </CoverCaption>
          {/* Level with the heart's centre (the heart is a 40-point circle 8 points in). */}
          {kind ? <Badge label={tr(kind)} tone="gold" variant="solid" size="sm" testID="trip-type" style={{ position: 'absolute', top: t.space[4], left: t.space[4] }} /> : null}
        </View>

        <View style={{ paddingHorizontal: t.space[4], paddingTop: t.space[2], paddingBottom: t.space[4], gap: t.space[4] }}>
          <View style={{ minHeight: detailsMinHeight }}>
            <View onLayout={onDetailsLayout ? (e: LayoutChangeEvent) => onDetailsLayout(Math.ceil(e.nativeEvent.layout.height)) : undefined} style={{ gap: t.space[2] }}>
              {range ? (
                <Fact icon="calendar-days" testID="trip-dates">
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: t.space[2], rowGap: t.space[1] }}>
                    <Text weight="medium">{range}</Text>
                    {length ? <Badge label={length} icon="clock" size="sm" testID="trip-length" style={{ alignSelf: 'center' }} /> : null}
                  </View>
                </Fact>
              ) : length ? (
                <Fact icon="clock" testID="trip-length">
                  <Text weight="medium">{length}</Text>
                </Fact>
              ) : null}
              {trip.destinationLabel ? (
                <Fact icon="map-pin" testID="trip-destination">
                  <Text>{trip.destinationLabel}</Text>
                </Fact>
              ) : null}
              {places ? (
                <Fact icon="users" testID="trip-places">
                  {places.kind === 'left' ? (
                    <Text>{tr('travel.seatsLeft', { count: places.count })}</Text>
                  ) : (
                    <Text weight="semibold" tone={places.kind === 'full' ? 'warning' : 'muted'}>
                      {places.kind === 'full' ? tr('travel.full') : tr('travel.closed')}
                    </Text>
                  )}
                </Fact>
              ) : null}
              <Fact icon="wallet" testID="trip-price">
                <Text>
                  <Text variant="heading" weight="bold">
                    {leadPrice(trip, next)}
                  </Text>
                  <Text tone="muted">{`${NBSP}${tr('travel.perPerson').replace(/ /g, NBSP)}`}</Text>
                </Text>
              </Fact>
            </View>
          </View>

          {/* Looks like the gold button; the whole card is the one thing to press. */}
          <View
            aria-hidden
            testID="trip-card-cta"
            style={{
              minHeight: t.touchTarget,
              borderRadius: t.radius.pill,
              backgroundColor: cta.fill,
              borderWidth: cta.borderWidth,
              borderColor: cta.border,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: t.space[2],
              paddingHorizontal: t.space[6],
            }}
          >
            <Text variant="label" weight="semibold" style={{ color: cta.ink, fontSize: t.type.body.size, lineHeight: t.type.body.lineHeight }}>
              {tr('travel.card.viewPackage')}
            </Text>
            <Icon name="arrow-right" size={t.layout.icon.sm + 2} color={cta.ink} strokeWidth={t.layout.icon.strokeActive} />
          </View>
        </View>
      </PressableScale>
      {favourite ? (
        <FavouriteButton
          saved={favourite.saved}
          onToggle={favourite.onToggle}
          label={tr(favourite.saved ? 'travel.unsave' : 'travel.save', { title: trip.title })}
          variant="overlay"
          testID={`trip-save-${trip.slug}`}
          style={{ position: 'absolute', top: t.space[2], right: t.space[2] }}
        />
      ) : null}
    </View>
  );
}
