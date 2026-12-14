import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { timing, useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

/**
 * The Enhakkore mark: an open ring (the world, and a journey that keeps going),
 * the E inside it, and a single point of light where the ring opens — the next
 * place. Drawn in Midnight Horizon's champagne gold, deepening towards the
 * bottom right, so it is crisp at every size and glows on the obsidian ground.
 */
export function BrandMark({ size = 64, id = 'mark' }: { size?: number; id?: string }) {
  const t = useTheme();
  const fill = `url(#${id})`;
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessible={false}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={t.colors.gradientStart} />
          <Stop offset="1" stopColor={t.colors.gradientEnd} />
        </LinearGradient>
      </Defs>
      <Path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke={fill} strokeWidth={3.2} strokeLinecap="round" />
      <Rect x={20} y={19} width={22} height={4.4} rx={2.2} fill={fill} />
      <Rect x={20} y={29.8} width={34} height={4.4} rx={2.2} fill={fill} />
      <Rect x={20} y={40.6} width={22} height={4.4} rx={2.2} fill={fill} />
      <Circle cx={56.5} cy={32} r={2.6} fill={fill} />
    </Svg>
  );
}

/** The wordmark: ENHAKKORE in the display serif, widely spaced, in warm ivory. */
export function Wordmark({ size = 18 }: { size?: number }) {
  const t = useTheme();
  return (
    <Text
      accessible={false}
      allowFontScaling={false}
      style={{ fontFamily: t.fonts.display, fontSize: size, lineHeight: Math.round(size * 1.25), letterSpacing: size * 0.18, color: t.colors.text, paddingLeft: size * 0.18 }}
    >
      ENHAKKORE
    </Text>
  );
}

/** How far the lockup rises as it appears, in points. */
const RISE = 8;

/**
 * The full lockup — the gold mark above the ivory wordmark — for sign-in and update
 * screens. It fades and rises in once (a page-length 280 ms); with reduced motion it is
 * simply there from the first frame.
 */
export function Logo({ width = 160 }: { width?: number }) {
  const { t } = useTranslation();
  const reduce = useReducedMotion();
  const appear = useSharedValue(reduce ? 1 : 0);
  useEffect(() => {
    appear.value = reduce ? 1 : withTiming(1, timing.page);
  }, [appear, reduce]);
  const rise = useAnimatedStyle(() => ({ opacity: appear.value, transform: [{ translateY: (1 - appear.value) * RISE }] }));
  const mark = Math.round(width * 0.46);
  return (
    <Animated.View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('common.appName')}
      style={[{ alignSelf: 'center', alignItems: 'center', gap: Math.round(width * 0.07) }, rise]}
    >
      <BrandMark size={mark} id="logo-mark" />
      <View>
        <Wordmark size={Math.round(width * 0.13)} />
      </View>
    </Animated.View>
  );
}
