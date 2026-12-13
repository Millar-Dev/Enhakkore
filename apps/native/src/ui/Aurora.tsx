import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { palette } from '@enhakkore/design-tokens';
import { useReducedMotion } from './motion';

/** One slow, endless back-and-forth. Native driver, so it costs the JS thread nothing. */
function useDrift(duration: number, still: boolean, delay = 0) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v, duration, still, delay]);
  return v;
}

function Glow({ size, color, opacity, id }: { size: number; color: string; opacity: number; id: string }) {
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={opacity} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width={size} height={size} fill={`url(#${id})`} />
    </Svg>
  );
}

/** Small fixed pseudo-random stars, the same on every render. */
function stars(count: number, w: number, h: number) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: count }, () => ({ x: rnd() * w, y: rnd() * h * 0.62, r: 0.6 + rnd() * 1.1, d: 1800 + rnd() * 2600, delay: rnd() * 2000 }));
}

function Star({ x, y, r, d, delay, still }: { x: number; y: number; r: number; d: number; delay: number; still: boolean }) {
  const v = useDrift(d, still, delay);
  return (
    <Animated.View style={{ position: 'absolute', left: x, top: y, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.15, 0.85] }) }}>
      <View style={{ width: r * 2, height: r * 2, borderRadius: r, backgroundColor: palette.ivory200 }} />
    </Animated.View>
  );
}

/**
 * The sign-in sky: champagne and indigo light drifting slowly over the night,
 * a few stars, and the logo's own orbit turning behind the headline with a
 * single point of light travelling round it. Everything holds still when the
 * phone asks for reduced motion.
 */
export function Aurora() {
  const { width, height } = useWindowDimensions();
  const still = useReducedMotion();
  const a = useDrift(9000, still);
  const b = useDrift(12000, still, 600);
  const c = useDrift(15000, still, 1200);
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 48000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin, still]);
  const sky = useMemo(() => stars(16, width, height), [width, height]);
  const big = Math.max(width, 360) * 1.25;
  const orbit = Math.min(width * 1.15, 520);
  const move = (v: Animated.Value, dx: number, dy: number, s = 0.12) => ({
    transform: [
      { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-dx, dx] }) },
      { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-dy, dy] }) },
      { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1 - s, 1 + s] }) },
    ],
  });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.night950, overflow: 'hidden' }]}>
      <Animated.View style={[{ position: 'absolute', left: -big * 0.35, top: -big * 0.3 }, move(a, 30, 24)]}>
        <Glow size={big} color={palette.champagne400} opacity={0.22} id="aur-a" />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', right: -big * 0.45, top: height * 0.08 }, move(b, 26, 30)]}>
        <Glow size={big} color="#3b4a8c" opacity={0.3} id="aur-b" />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: -big * 0.2, top: height * 0.32 }, move(c, 34, 20, 0.08)]}>
        <Glow size={big * 0.9} color={palette.champagne500} opacity={0.12} id="aur-c" />
      </Animated.View>
      {sky.map((s, i) => (
        <Star key={i} {...s} still={still} />
      ))}
      {/* The logo's orbit, turning slowly with its point of light. */}
      <Animated.View
        style={{
          position: 'absolute',
          left: (width - orbit) / 2 + orbit * 0.22,
          top: height * 0.02,
          width: orbit,
          height: orbit,
          transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
        }}
      >
        <Svg width={orbit} height={orbit} viewBox="0 0 64 64">
          <Defs>
            <LinearGradient id="aur-ring" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={palette.champagne200} stopOpacity={0.3} />
              <Stop offset="1" stopColor={palette.champagne500} stopOpacity={0.05} />
            </LinearGradient>
          </Defs>
          <Path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#aur-ring)" strokeWidth={0.35} strokeLinecap="round" />
          <Circle cx={44} cy={13.5} r={0.9} fill={palette.champagne200} />
          <Circle cx={44} cy={13.5} r={2.2} fill={palette.champagne200} fillOpacity={0.18} />
        </Svg>
      </Animated.View>
      {/* Calm the lower half so the form reads cleanly. */}
      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <LinearGradient id="aur-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.35" stopColor={palette.night950} stopOpacity={0} />
            <Stop offset="0.8" stopColor={palette.night950} stopOpacity={0.85} />
          </LinearGradient>
        </Defs>
        <Rect width={width} height={height} fill="url(#aur-fade)" />
      </Svg>
    </View>
  );
}
