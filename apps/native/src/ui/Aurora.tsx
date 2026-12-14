import { useEffect, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

/** The sky's one entrance: the glows rise into place, then the stars come out (1.1 s in all). */
const GLOW_MS = 1000;
const STARS_DELAY = 200;
const STARS_MS = 900;
/** How far the glows rise as they appear. */
const RISE = 12;
const STAR_COUNT = 24;

export interface Star {
  x: number;
  y: number;
  r: number;
  /** How bright, 0 to 1. */
  o: number;
}

/** A fixed star field for a screen of this size: the same stars on every render and every phone. */
export function starField(count: number, width: number, height: number): Star[] {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => ({ x: rnd() * width, y: rnd() * height * 0.62, r: 0.6 + rnd() * 1.1, o: 0.25 + rnd() * 0.6 }));
}

/**
 * The sign-in sky: a Midnight Horizon night with a warm gold glow, a cool blue
 * one, a low band of light on the horizon, a still field of stars and the
 * logo's orbit behind the headline. It arrives once (the glows rise and the
 * stars come out, 1.1 s) and then holds perfectly still; with reduced motion it
 * is simply there. Nothing in it loops.
 */
export function Aurora() {
  const t = useTheme();
  const c = t.colors;
  const { width, height } = useWindowDimensions();
  const reduce = useReducedMotion();
  const glow = useSharedValue(reduce ? 1 : 0);
  const stars = useSharedValue(reduce ? 1 : 0);

  useEffect(() => {
    if (reduce) {
      glow.value = 1;
      stars.value = 1;
      return;
    }
    const [x1, y1, x2, y2] = t.motion.easing.emphasized;
    const easing = Easing.bezier(x1, y1, x2, y2);
    glow.value = withTiming(1, { duration: GLOW_MS, easing, reduceMotion: ReduceMotion.System });
    stars.value = withDelay(STARS_DELAY, withTiming(1, { duration: STARS_MS, easing, reduceMotion: ReduceMotion.System }), ReduceMotion.System);
  }, [reduce, glow, stars, t.motion.easing.emphasized]);

  const glowIn = useAnimatedStyle(() => ({ opacity: glow.value, transform: [{ translateY: RISE * (1 - glow.value) }] }));
  const starsIn = useAnimatedStyle(() => ({ opacity: stars.value }));

  const sky = useMemo(() => starField(STAR_COUNT, width, height), [width, height]);
  const big = Math.max(width, 360) * 1.25;
  const orbit = Math.min(width * 1.15, 520);
  const orbitLeft = (width - orbit) / 2 + orbit * 0.22;
  const orbitTop = height * 0.02;

  return (
    <View testID="aurora" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.background, overflow: 'hidden' }]}>
      {/* The sky deepens from midnight overhead to obsidian. */}
      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <LinearGradient id="aurora-sky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.surface} />
            <Stop offset="0.6" stopColor={c.background} />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill="url(#aurora-sky)" />
      </Svg>

      <Animated.View testID="aurora-glow" style={[StyleSheet.absoluteFill, glowIn]}>
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id="aurora-gold" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={c.gold} stopOpacity={0.2} />
              <Stop offset="1" stopColor={c.gold} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="aurora-cool" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={c.info} stopOpacity={0.16} />
              <Stop offset="1" stopColor={c.info} stopOpacity={0} />
            </RadialGradient>
            {/* Drawn on a wide box, so the circle stretches into a low band of light. */}
            <RadialGradient id="aurora-horizon" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={c.gradientEnd} stopOpacity={0.18} />
              <Stop offset="1" stopColor={c.gradientEnd} stopOpacity={0} />
            </RadialGradient>
            <LinearGradient id="aurora-ring" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={c.gold} stopOpacity={0.3} />
              <Stop offset="1" stopColor={c.gradientEnd} stopOpacity={0.05} />
            </LinearGradient>
          </Defs>
          <Rect x={-big * 0.35} y={-big * 0.3} width={big} height={big} fill="url(#aurora-gold)" />
          <Rect x={width - big * 0.55} y={height * 0.08} width={big} height={big} fill="url(#aurora-cool)" />
          <Rect x={-width * 0.25} y={height * 0.3} width={width * 1.5} height={height * 0.22} fill="url(#aurora-horizon)" />
          {/* The logo's orbit with its point of light, still. */}
          <G transform={`translate(${orbitLeft} ${orbitTop}) scale(${orbit / 64})`}>
            <Path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#aurora-ring)" strokeWidth={0.35} strokeLinecap="round" />
            <Circle cx={44} cy={13.5} r={0.9} fill={c.gold} />
            <Circle cx={44} cy={13.5} r={2.2} fill={c.gold} fillOpacity={0.18} />
          </G>
        </Svg>
      </Animated.View>

      <Animated.View testID="aurora-stars" style={[StyleSheet.absoluteFill, starsIn]}>
        <Svg width={width} height={height}>
          {sky.map((s, i) => (
            <Circle key={i} cx={s.x} cy={s.y} r={s.r} fill={c.text} fillOpacity={s.o} />
          ))}
        </Svg>
      </Animated.View>

      {/* Calm the lower half so the form reads cleanly. */}
      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <LinearGradient id="aurora-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.35" stopColor={c.background} stopOpacity={0} />
            <Stop offset="0.8" stopColor={c.background} stopOpacity={0.85} />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill="url(#aurora-fade)" />
      </Svg>
    </View>
  );
}
