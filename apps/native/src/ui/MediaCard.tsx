import type { CategoryKey } from '@enhakkore/design-tokens';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import type { ImageRatio } from '@/core/images';
import { FavouriteButton } from './FavouriteButton';
import { Icon, type IconName } from './Icon';
import { ImageScrim } from './ImageScrim';
import { ImageWithFallback } from './ImageWithFallback';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

/** The icon for each Experiences category, shown where a place has no photo. */
export const CATEGORY_ICON: Record<CategoryKey, IconName> = {
  food: 'utensils',
  stays: 'bed-double',
  venues: 'building-2',
  attractions: 'mountain',
};

/** True for content that sits on a photo (the text of an overlay card). */
const OnImageContext = createContext(false);

/** Whether this content sits on a photo; custom meta can pick its colours by it (onImage there). */
export function useOnImage(): boolean {
  return useContext(OnImageContext);
}

export interface MediaMetaProps {
  /** A small icon before the text. */
  icon?: IconName;
  /** The text, already formatted and translated by the caller. */
  children: ReactNode;
  /** 'muted' (default), 'default' or 'gold'. On a photo muted and default become onImage; gold stays gold. */
  tone?: 'muted' | 'default' | 'gold';
  /** Default 1. */
  numberOfLines?: number;
  testID?: string;
}

/** One detail line of a card: a small icon and a caption ("Fri 18 Dec, 15:00", "Arusha, Tanzania"). */
export function MediaMeta({ icon, children, tone = 'muted', numberOfLines = 1, testID }: MediaMetaProps) {
  const t = useTheme();
  const onImage = useContext(OnImageContext);
  const color = tone === 'gold' ? t.colors.gold : onImage ? t.colors.onImage : tone === 'default' ? t.colors.text : t.colors.textMuted;
  const oneLine = numberOfLines === 1;
  return (
    <View testID={testID} style={{ flexDirection: 'row', alignItems: oneLine ? 'center' : 'flex-start', gap: t.space[2] }}>
      {icon ? (
        <Icon name={icon} size={t.layout.icon.sm} color={color} style={oneLine ? undefined : { marginTop: (t.type.caption.lineHeight - t.layout.icon.sm) / 2 }} />
      ) : null}
      <Text variant="caption" numberOfLines={numberOfLines} style={{ color, flexShrink: 1 }}>
        {children}
      </Text>
    </View>
  );
}

export interface MediaCardFavourite {
  saved: boolean;
  onToggle: () => void;
  /** Translated and matching the state ("Save …" / "Remove … from saved"). */
  label: string;
  testID?: string;
  disabled?: boolean;
}

export type MediaCardLayout = 'stacked' | 'overlay' | 'row';

export interface MediaCardProps {
  /** The photo: a full address or a website path. Missing or failing: a slate panel with an icon (the category's, if given). */
  image?: string | null;
  /** The photo's shape. Default 'card' (3:2) for stacked and overlay, 'square' for the row thumbnail. */
  ratio?: ImageRatio;
  /**
   * 'stacked' (default): photo on top, text below. 'overlay': the text over the
   * bottom of the photo, on its own dark veil. 'row': a 96-point thumbnail beside the text.
   */
  layout?: MediaCardLayout;
  title: string;
  /** How many lines the title may wrap to before it is cut with "…". Default 2. */
  titleLines?: number;
  /** A line under the title (category and city, a date). */
  subtitle?: string | null;
  /** A short label above the title in small gold capitals (a category). */
  eyebrow?: string | null;
  /** Detail lines under the subtitle (MediaMeta rows, a rating, a price), only for data the item really has. */
  meta?: ReactNode;
  /** Badge or StatusPill elements: on the photo's top-left corner, or above the title in a row card. */
  badges?: ReactNode;
  /** Stacked cards: Badge or StatusPill elements on the photo's bottom-left corner (whether it is open, full...). */
  bottomBadges?: ReactNode;
  /** The icon shown when there is no photo. Default: the Experiences category's icon, or an image. */
  fallbackIcon?: IconName;
  /** The end of the card: a call to action, who's going. Under the text, or under the photo of an overlay card. */
  footer?: ReactNode;
  /** An Experiences category: picks the icon shown when there is no photo. */
  category?: CategoryKey;
  /** The heart, only where saving is possible. */
  favourite?: MediaCardFavourite;
  onPress: () => void;
  /** What a screen reader says for the card. Without it the card's text is read in order. */
  accessibilityLabel?: string;
  /** Default 'link': a card opens a page. */
  accessibilityRole?: 'link' | 'button';
  /**
   * The card's width in points; it also picks the photo's download size. Without it
   * the card fills its parent and photos are fetched for the window's width, so pass
   * it in grids and rails.
   */
  width?: number;
  /** 'high' for the first card on a screen. */
  imagePriority?: 'low' | 'normal' | 'high';
  /** Keeps a recycled list row from flashing its previous photo (pass the item's id). */
  recyclingKey?: string;
  /** On the card's touch area; the photo gets `${testID}-media` and the title `${testID}-title`. */
  testID?: string;
  /** The outer box: margins, flex. */
  style?: StyleProp<ViewStyle>;
}

/** The row card's thumbnail width. */
const THUMB = 96;
/** Cards narrower than this get the small heart. */
const NARROW_CARD = 200;

/**
 * A card with a photo: places, activities, trips, projects. It gives a little
 * under the finger (0.98), never shows a blank photo, and draws only what it
 * is given: no rating, price or count of its own. The heart is a separate
 * button beside the card's own touch area, so screen readers reach both.
 */
export function MediaCard({
  image,
  ratio,
  layout = 'stacked',
  title,
  titleLines = 2,
  subtitle,
  eyebrow,
  meta,
  badges,
  bottomBadges,
  footer,
  category,
  fallbackIcon,
  favourite,
  onPress,
  accessibilityLabel,
  accessibilityRole = 'link',
  width,
  imagePriority,
  recyclingKey,
  testID,
  style,
}: MediaCardProps) {
  const t = useTheme();
  const windowSize = useWindowDimensions();
  const row = layout === 'row';
  const photoWidth = row ? THUMB : (width ?? windowSize.width);
  const heartSize = !row && photoWidth < NARROW_CARD ? 'sm' : 'md';
  const heartBox = heartSize === 'sm' ? 32 : 40;
  // How far the heart sits from the card's top and right edges.
  const inset = row ? t.space[1] : t.space[2];

  const corner = badges ? (
    <View
      style={{
        position: 'absolute',
        top: t.space[3],
        left: t.space[3],
        right: favourite ? inset + heartBox + t.space[2] : t.space[3],
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: t.space[1],
      }}
    >
      {badges}
    </View>
  ) : null;

  // Along the bottom of a stacked card's photo, clear of the heart in the top corner.
  const bottomCorner =
    bottomBadges && layout === 'stacked' ? (
      <View style={{ position: 'absolute', left: t.space[3], right: t.space[3], bottom: t.space[3], flexDirection: 'row', flexWrap: 'wrap', gap: t.space[1] }}>{bottomBadges}</View>
    ) : null;

  const photo = (overlay?: ReactNode) => (
    <ImageWithFallback
      uri={image}
      width={photoWidth}
      ratio={ratio ?? (row ? 'square' : 'card')}
      radius={row ? t.radius.small : 0}
      fallbackIcon={fallbackIcon ?? (category ? CATEGORY_ICON[category] : 'image')}
      testID={testID ? `${testID}-media` : undefined}
      recyclingKey={recyclingKey}
      priority={imagePriority}
      style={row ? undefined : { width: '100%' }}
      contentStyle={{ justifyContent: 'flex-end' }}
    >
      {overlay}
    </ImageWithFallback>
  );

  const copy = (
    <Copy eyebrow={eyebrow} title={title} titleLines={titleLines} subtitle={subtitle} meta={meta} subtitleLines={layout === 'stacked' ? 2 : 1} titleTestID={testID ? `${testID}-title` : undefined} />
  );

  let content: ReactNode;
  if (row) {
    content = (
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[3], padding: t.space[2] }}>
        {photo()}
        <View style={{ flex: 1, minWidth: 0, gap: 2, paddingTop: t.space[1], paddingRight: favourite ? inset + heartBox + t.space[1] - t.space[2] : 0 }}>
          {badges ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[1], marginBottom: t.space[1] }}>{badges}</View> : null}
          {copy}
          {footer ? <View style={{ marginTop: t.space[2] }}>{footer}</View> : null}
        </View>
      </View>
    );
  } else if (layout === 'overlay') {
    content = (
      <>
        {photo(
          <>
            {corner}
            <OnPhoto>{copy}</OnPhoto>
          </>,
        )}
        {footer ? <View style={{ padding: t.space[4] }}>{footer}</View> : null}
      </>
    );
  } else {
    content = (
      <>
        {photo(
          corner || bottomCorner ? (
            <>
              {corner}
              {bottomCorner}
            </>
          ) : undefined,
        )}
        <View style={{ padding: t.space[4], gap: t.space[1] }}>
          {copy}
          {footer ? <View style={{ marginTop: t.space[3] }}>{footer}</View> : null}
        </View>
      </>
    );
  }

  return (
    <View style={[width !== undefined ? { width } : null, style]}>
      <PressableScale
        testID={testID}
        onPress={onPress}
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel}
        scaleTo={t.motion.scale.card}
        style={{ backgroundColor: t.colors.surface, borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, overflow: 'hidden' }}
      >
        {content}
      </PressableScale>
      {favourite ? (
        <FavouriteButton
          saved={favourite.saved}
          onToggle={favourite.onToggle}
          label={favourite.label}
          testID={favourite.testID}
          disabled={favourite.disabled}
          size={heartSize}
          variant={row ? 'plain' : 'overlay'}
          style={{ position: 'absolute', top: inset, right: inset }}
        />
      ) : null}
    </View>
  );
}

/** Eyebrow, title, subtitle and meta, in the colours of where they sit. */
function Copy({
  eyebrow,
  title,
  titleLines,
  subtitle,
  meta,
  subtitleLines,
  titleTestID,
}: {
  eyebrow?: string | null;
  title: string;
  titleLines: number;
  subtitle?: string | null;
  meta?: ReactNode;
  subtitleLines: number;
  titleTestID?: string;
}) {
  const t = useTheme();
  const onImage = useContext(OnImageContext);
  return (
    <>
      {eyebrow ? (
        <Text variant="micro" weight="bold" tone="gold" numberOfLines={1} style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
          {eyebrow}
        </Text>
      ) : null}
      <Text variant="heading" tone={onImage ? 'onImage' : 'default'} numberOfLines={titleLines} testID={titleTestID}>
        {title}
      </Text>
      {subtitle ? (
        <Text variant="caption" tone={onImage ? 'onImage' : 'muted'} numberOfLines={subtitleLines}>
          {subtitle}
        </Text>
      ) : null}
      {meta ? <View style={{ gap: t.space[1], marginTop: t.space[1] }}>{meta}</View> : null}
    </>
  );
}

/**
 * Text over a photo, on a veil that starts a little above it and is at full
 * strength from the first line down: every line reads, however much text there
 * is and however bright the photo.
 */
function OnPhoto({ children }: { children: ReactNode }) {
  const t = useTheme();
  const fade = t.space[10];
  const [height, setHeight] = useState(0);
  const solid = height > fade ? (height - fade) / height : 0.6;
  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setHeight(Math.round(e.nativeEvent.layout.height))}
      style={{ paddingTop: fade, paddingHorizontal: t.space[4], paddingBottom: t.space[4], gap: t.space[1] }}
    >
      <ImageScrim solid={solid} />
      <OnImageContext.Provider value>{children}</OnImageContext.Provider>
    </View>
  );
}
