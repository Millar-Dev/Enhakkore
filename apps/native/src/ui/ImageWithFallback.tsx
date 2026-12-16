import { Image, type ImageContentFit } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { ratioOf, sized, type ImageRatio } from '@/core/images';
import { initialsOf } from './Avatar';
import { Icon, type IconName } from './Icon';
import { GradientFill, ImageScrim } from './ImageScrim';
import { useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ImageWithFallbackProps {
  /** The photo: a full address, or a path on the website ("/packages/…"). Missing, or failing to load: the fallback. */
  uri?: string | null;
  /** How wide the photo shows, in points. It picks the download size and is the box's width unless `style` sets another. */
  width: number;
  /** Width ÷ height: 'hero' 16:9, 'poster' 4:5, 'square', 'card' 3:2, or a number. Without it, `style` sets the height. */
  ratio?: ImageRatio;
  /** Corner radius. Default t.radius.image (16); 0 inside a card that rounds its own corners. */
  radius?: number;
  /** Default 'cover'. */
  contentFit?: ImageContentFit;
  /** Keeps a recycled list row from flashing its previous photo. Default: the photo's address. */
  recyclingKey?: string;
  /** Load this photo before others (a hero: 'high'). */
  priority?: 'low' | 'normal' | 'high';
  /** Without a photo: 'icon' (default, slate gradient and an icon), 'initials' of `name`, or the plain slate 'gradient'. */
  fallback?: 'icon' | 'initials' | 'gradient';
  /** The fallback icon. Default 'image'. */
  fallbackIcon?: IconName;
  /** What the photo shows, for screen readers. Leave it out for a decorative photo (most card photos). */
  label?: string;
  /** Whose photo it is: the 'initials' fallback takes its letters from it. Default `label`. With neither, the icon shows. */
  name?: string;
  /** A veil so text over the photo reads: 'bottom' (text along the bottom half) or 'full' (whole photo dimmed). Default 'none'. */
  scrim?: 'none' | 'bottom' | 'full';
  /** Content drawn over the photo (and its scrim), in a layer that fills the box. Lay it out with `contentStyle`. */
  children?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  /** The box: margins, `width: '100%'` to fill the parent, or a height when there is no ratio. */
  style?: StyleProp<ViewStyle>;
  /** Told once when the photo cannot be loaded (the fallback shows instead), so the caller can report the missing file. */
  onError?: (error: string) => void;
  testID?: string;
}

/**
 * A photo that is never a blank hole. It resolves website paths to full
 * addresses, fetches a copy the size it is shown, keeps it in memory and on
 * disk, and fades it in over a slate placeholder (at once with reduced motion
 * or from the cache). With no photo, or one that fails, it shows a slate
 * gradient with an icon or initials instead.
 */
export function ImageWithFallback({
  uri,
  width,
  ratio,
  radius,
  contentFit = 'cover',
  recyclingKey,
  priority,
  fallback = 'icon',
  fallbackIcon = 'image',
  label,
  name,
  scrim = 'none',
  children,
  contentStyle,
  style,
  onError,
  testID,
}: ImageWithFallbackProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const src = sized(uri, width);
  // The address that failed: a new address gets a fresh try.
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!src && failed !== src;
  const labelled = !!label;

  return (
    <View
      testID={testID}
      style={[
        { width, borderRadius: radius ?? t.radius.image, overflow: 'hidden', backgroundColor: t.colors.skeleton },
        ratio !== undefined ? { aspectRatio: ratioOf(ratio) } : null,
        style,
      ]}
    >
      <View accessible={labelled} accessibilityRole={labelled ? 'image' : undefined} accessibilityLabel={label} aria-hidden={!labelled} style={StyleSheet.absoluteFill}>
        {showPhoto ? (
          <Image
            testID={testID ? `${testID}-photo` : undefined}
            source={{ uri: src }}
            recyclingKey={recyclingKey ?? src}
            cachePolicy="memory-disk"
            priority={priority}
            contentFit={contentFit}
            transition={reduce ? null : { duration: t.motion.duration.card, effect: 'cross-dissolve', timing: 'ease-out', skipOnCacheHit: 'all' }}
            onError={(event: { error?: string } | undefined) => {
              setFailed(src);
              onError?.(event?.error ?? '');
            }}
            accessible={false}
            alt=""
            accessibilityIgnoresInvertColors
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <Fallback kind={fallback} icon={fallbackIcon} name={name ?? label} width={width} testID={testID ? `${testID}-fallback` : undefined} />
        )}
      </View>
      {scrim !== 'none' ? <ImageScrim variant={scrim} testID={testID ? `${testID}-scrim` : undefined} /> : null}
      {children ? <View style={[StyleSheet.absoluteFill, { pointerEvents: 'box-none' }, contentStyle]}>{children}</View> : null}
    </View>
  );
}

/** The slate stand-in: a soft gradient with an icon, or the initials of the name. */
function Fallback({ kind, icon, name, width, testID }: { kind: 'icon' | 'initials' | 'gradient'; icon: IconName; name?: string; width: number; testID?: string }) {
  const t = useTheme();
  const initials = kind === 'initials' && name ? initialsOf(name) : '';
  const iconSize = width < 120 ? t.layout.icon.md : width < 280 ? t.layout.icon.lg : t.layout.icon.xl;
  const fontSize = Math.round(Math.min(36, Math.max(12, width * 0.22)));
  return (
    <View testID={testID} style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      <GradientFill
        direction="diagonal"
        stops={[
          { offset: 0, color: t.colors.skeletonHighlight },
          { offset: 1, color: t.colors.surface },
        ]}
      />
      {initials ? (
        <Text variant="label" weight="semibold" maxFontSizeMultiplier={1} style={{ color: t.colors.text, fontSize, lineHeight: Math.round(fontSize * 1.2) }}>
          {initials}
        </Text>
      ) : kind === 'gradient' ? null : (
        <Icon name={icon} size={iconSize} color={t.colors.textFaint} />
      )}
    </View>
  );
}
