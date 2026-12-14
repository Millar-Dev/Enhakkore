import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, makeMutable, ReduceMotion, useAnimatedStyle, withRepeat, withTiming } from 'react-native-reanimated';
import { ratioOf, type ImageRatio } from '@/core/images';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

/*
 * Grey shapes standing in for content on its very first load. Use them only when
 * there is nothing saved to show yet; saved content always shows straight away.
 */

/** One glow shared by every skeleton on screen, so they all pulse together. */
const glow = makeMutable(0);
/** One pulse, in or out. */
const PULSE_MS = 800;
/** Twelve pulses (about ten seconds), then the shapes rest: nothing loops for ever. */
const PULSES = 12;
/** Skeletons on screen now, and when the current run of pulses ends. */
let showing = 0;
let pulsingUntil = 0;

function glowStarts() {
  showing += 1;
  const now = Date.now();
  if (now < pulsingUntil) return;
  pulsingUntil = now + PULSE_MS * PULSES;
  glow.value = withRepeat(withTiming(1, { duration: PULSE_MS, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.System }), PULSES, true);
}

function glowEnds() {
  showing = Math.max(0, showing - 1);
  if (showing > 0) return;
  // The last skeleton has gone: stop at once.
  cancelAnimation(glow);
  glow.value = 0;
  pulsingUntil = 0;
}

/** The shared glow runs while at least one skeleton is mounted, never with reduced motion. */
function useGlow(on: boolean) {
  useEffect(() => {
    if (!on) return;
    glowStarts();
    return glowEnds;
  }, [on]);
}

/** Default sizes, in points. */
const LINE = 14;
const TITLE = 18;
const META = 12;
const CIRCLE = 40;
const AVATAR = 44;
const THUMB = 96;
const LAST_LINE = '60%';

type A11y = Pick<ViewProps, 'accessible' | 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityState' | 'aria-hidden'>;

/** Read as one busy "Loading…" when labelled; otherwise hidden from screen readers. */
function a11yFor(label: string | null | undefined): A11y {
  return label ? { accessible: true, accessibilityRole: 'progressbar', accessibilityLabel: label, accessibilityState: { busy: true } } : { 'aria-hidden': true };
}

function Glow() {
  const t = useTheme();
  const shine = useAnimatedStyle(() => ({ opacity: glow.value }));
  return <Animated.View testID="skeleton-glow" style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.skeletonHighlight }, shine]} />;
}

interface BlockProps extends A11y {
  width?: DimensionValue;
  height?: DimensionValue;
  radius: number;
  glowing: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** One slate shape; the glow brightens it to slate-high and back. */
function Block({ width = '100%', height, radius, glowing, testID, style, ...a11y }: BlockProps) {
  const t = useTheme();
  return (
    <View testID={testID} {...a11y} style={[{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: t.colors.skeleton }, style]}>
      {glowing ? <Glow /> : null}
    </View>
  );
}

export interface SkeletonProps {
  /** Default '100%'. For a circle, a number sets its size. */
  width?: DimensionValue;
  /** Default 14 (a line of text). For a circle, its size (default 40). */
  height?: number;
  /** Default half the height, at most 12 (radius.small). */
  radius?: number;
  /** A round shape (an avatar). */
  circle?: boolean;
  /** Several lines of text, 8 points apart; the last is shorter. */
  lines?: number;
  /** Screen readers read it (busy); without it the shape is hidden from them. */
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** A single shape: a line, a few lines, a circle or a box. */
function SkeletonBase({ width = '100%', height, radius, circle = false, lines = 1, accessibilityLabel, testID, style }: SkeletonProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  useGlow(!reduce);
  const glowing = !reduce;
  const a11y = a11yFor(accessibilityLabel);
  if (circle) {
    const size = height ?? (typeof width === 'number' ? width : CIRCLE);
    return <Block testID={testID} {...a11y} width={size} height={size} radius={size / 2} glowing={glowing} style={style} />;
  }
  const lineHeight = height ?? LINE;
  const corner = radius ?? Math.min(t.radius.small, lineHeight / 2);
  if (lines <= 1) return <Block testID={testID} {...a11y} width={width} height={lineHeight} radius={corner} glowing={glowing} style={style} />;
  return (
    <View testID={testID} {...a11y} style={[{ width, gap: t.space[2] }, style]}>
      {Array.from({ length: lines }, (_, i) => (
        <Block key={i} width={i === lines - 1 ? LAST_LINE : '100%'} height={lineHeight} radius={corner} glowing={glowing} />
      ))}
    </View>
  );
}

interface PresetProps {
  /** How many, stacked 12 points apart (layout.cardGap). Default 1. */
  count?: number;
  /** Read once for the whole group. Default common.loading ("Loading…"); null hides it. */
  accessibilityLabel?: string | null;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** The glow and the screen-reader label shared by the presets. */
function usePreset(label: string | null | undefined) {
  const { t: tr } = useTranslation();
  const reduce = useReducedMotion();
  useGlow(!reduce);
  return { glowing: !reduce, a11y: a11yFor(label === undefined ? tr('common.loading') : label) };
}

function Stack({ count = 1, testID, style, a11y, children }: { count?: number; testID?: string; style?: StyleProp<ViewStyle>; a11y: A11y; children: (index: number) => ReactNode }) {
  const t = useTheme();
  return (
    <View testID={testID} {...a11y} style={[{ gap: t.layout.cardGap }, style]}>
      {Array.from({ length: Math.max(1, count) }, (_, i) => children(i))}
    </View>
  );
}

export interface SkeletonCardProps extends PresetProps {
  /** The photo's shape. Default 'card' (3:2), like MediaCard. */
  ratio?: ImageRatio;
  /** Default '100%'. In a rail, pass the card width. */
  width?: DimensionValue;
}

/** A media card: photo on top, a title and a line of details under it. */
export function SkeletonCard({ ratio = 'card', width = '100%', count, accessibilityLabel, testID, style }: SkeletonCardProps) {
  const t = useTheme();
  const { glowing, a11y } = usePreset(accessibilityLabel);
  return (
    <Stack count={count} testID={testID} style={style} a11y={a11y}>
      {(i) => (
        <View
          key={i}
          style={{ width, overflow: 'hidden', borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}
        >
          <Block radius={0} glowing={glowing} style={{ aspectRatio: ratioOf(ratio) }} />
          <View style={{ padding: t.space[4], gap: t.space[2] }}>
            <Block width="70%" height={TITLE} radius={TITLE / 2} glowing={glowing} />
            <Block width="45%" height={META} radius={META / 2} glowing={glowing} />
          </View>
        </View>
      )}
    </Stack>
  );
}

export interface SkeletonRowProps extends PresetProps {
  /** What leads the row: an avatar circle (people, chats), a photo (places) or nothing. Default 'avatar'. */
  leading?: 'avatar' | 'thumbnail' | 'none';
}

/** A list row: avatar or photo, then two lines of text. */
export function SkeletonRow({ leading = 'avatar', count, accessibilityLabel, testID, style }: SkeletonRowProps) {
  const t = useTheme();
  const { glowing, a11y } = usePreset(accessibilityLabel);
  return (
    <Stack count={count} testID={testID} style={style} a11y={a11y}>
      {(i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2] }}>
          {leading === 'avatar' ? <Block width={AVATAR} height={AVATAR} radius={AVATAR / 2} glowing={glowing} /> : null}
          {leading === 'thumbnail' ? <Block width={THUMB} height={THUMB} radius={t.radius.small} glowing={glowing} /> : null}
          <View style={{ flex: 1, gap: t.space[2] }}>
            <Block width="60%" height={16} radius={8} glowing={glowing} />
            <Block width="40%" height={META} radius={META / 2} glowing={glowing} />
          </View>
        </View>
      )}
    </Stack>
  );
}

export interface SkeletonMediaProps extends PresetProps {
  /** Default 'card' (3:2). */
  ratio?: ImageRatio;
  /** Default '100%'. */
  width?: DimensionValue;
  /** Default radius.image (16). */
  radius?: number;
}

/** A photo on its own: a hero, a gallery image. */
export function SkeletonMedia({ ratio = 'card', width = '100%', radius, count, accessibilityLabel, testID, style }: SkeletonMediaProps) {
  const t = useTheme();
  const { glowing, a11y } = usePreset(accessibilityLabel);
  return (
    <Stack count={count} testID={testID} style={style} a11y={a11y}>
      {(i) => <Block key={i} width={width} radius={radius ?? t.radius.image} glowing={glowing} style={{ aspectRatio: ratioOf(ratio) }} />}
    </Stack>
  );
}

/**
 * `<Skeleton width="60%" />`, `<Skeleton lines={3} />`, `<Skeleton circle height={44} />`,
 * plus `<Skeleton.Card count={3} />`, `<Skeleton.Row leading="thumbnail" />` and `<Skeleton.Media ratio="hero" />`.
 * One shared glow pulses for about ten seconds while any skeleton is mounted; still with reduced motion.
 */
export const Skeleton = Object.assign(SkeletonBase, { Card: SkeletonCard, Row: SkeletonRow, Media: SkeletonMedia });
