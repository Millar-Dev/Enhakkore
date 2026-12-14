import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedProps, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { timing, useReducedMotion } from './motion';
import { useTheme } from './theme';

const APath = Animated.createAnimatedComponent(Path);
const ARect = Animated.createAnimatedComponent(Rect);
const ACircle = Animated.createAnimatedComponent(Circle);

/** On-screen size of the mark: the same as on the native splash, so the hand-over is seamless. */
export const INTRO_MARK = 125;
/** How long the intro plays before the stage fades into the app (milliseconds); the fade adds 150. */
export const INTRO_PLAY = 700;
/** The app is never kept behind the intro longer than this, even if an animation never reports back. */
const SAFETY_NET = INTRO_PLAY + 1600;
const RING = 100; // a little longer than the ring's arc, so it starts fully hidden
const ARC = 'M44 13.5A22 22 0 1 0 44 50.5';
const LETTERS = 'ENHAKKORE'.split('');
/** The three strokes of the E: where each sits, how long it is and when it starts (ms). */
const BARS = [
  { y: 19, width: 22, start: 160 },
  { y: 29.8, width: 34, start: 220 },
  { y: 40.6, width: 22, start: 280 },
] as const;

/** How far the clock is through a step that starts at `start` and lasts `length` (0 to 1). */
function step(now: number, start: number, length: number) {
  'worklet';
  return Math.min(1, Math.max(0, (now - start) / length));
}
function easeOut(p: number) {
  'worklet';
  return 1 - (1 - p) ** 3;
}
function easeInOut(p: number) {
  'worklet';
  return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
}
/** Overshoots a little, then settles: the point of light popping. */
function backOut(p: number) {
  'worklet';
  const c = 1.70158;
  return 1 + (c + 1) * (p - 1) ** 3 + c * (p - 1) ** 2;
}
/** Light catching the gold: up quickly, then fading away. */
function glintAt(now: number) {
  'worklet';
  return now < 520 ? step(now, 440, 80) : 1 - step(now, 520, 180);
}

/**
 * The opening animation, played once each time the app starts (850 ms, tap to
 * skip, not shown at all when the phone asks for reduced motion):
 *
 *   1. the faint mark from the splash screen is already there;
 *   2. a line of gold light draws the ring around it;
 *   3. the three strokes of the E slide out, the point of light pops;
 *   4. light catches the gold and a soft glow blooms behind it;
 *   5. ENHAKKORE spells itself out, letter by letter;
 *   6. the mark lifts and the whole stage fades into the app.
 *
 * Everything runs on the UI thread from one clock, and the app keeps loading
 * underneath the whole time, so nothing waits for it.
 */
export function BrandIntro({ onDone }: { onDone: () => void }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const clock = useSharedValue(0);
  const exit = useSharedValue(0);
  const [gone, setGone] = useState(false);
  const leaving = useRef(false);
  const finished = useRef(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  // Hands over to the app exactly once, however the intro ends.
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    setGone(true);
    done.current();
  }, []);

  // The stage fades away (a tap starts this early).
  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    exit.value = withTiming(1, timing.exit, (complete) => {
      if (complete) scheduleOnRN(finish);
    });
  }, [exit, finish]);

  useEffect(() => {
    if (reduce) {
      finish();
      return;
    }
    clock.value = withTiming(INTRO_PLAY, { duration: INTRO_PLAY, easing: Easing.linear, reduceMotion: ReduceMotion.System }, (complete) => {
      if (complete) scheduleOnRN(leave);
    });
    const safety = setTimeout(finish, SAFETY_NET);
    return () => clearTimeout(safety);
  }, [reduce, clock, leave, finish]);

  const stage = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));
  const lift = useAnimatedStyle(() => ({ transform: [{ scale: 1 + 0.08 * exit.value }] }));
  const bloom = useAnimatedStyle(() => {
    const p = easeOut(step(clock.value, 300, 400));
    return { opacity: 0.9 * p, transform: [{ scale: 0.6 + 0.4 * p }] };
  });
  const ring = useAnimatedProps(() => ({ strokeDashoffset: RING * (1 - easeInOut(step(clock.value, 0, 320))) }));
  const dot = useAnimatedProps(() => ({ r: 2.6 * Math.max(0, backOut(step(clock.value, 360, 180))) }));
  const glintRing = useAnimatedProps(() => ({ strokeOpacity: 0.75 * glintAt(clock.value) }));
  const glintDot = useAnimatedProps(() => ({ fillOpacity: 0.5 * glintAt(clock.value) }));

  if (gone || reduce) return null;
  const c = t.colors;
  return (
    <Animated.View testID="brand-intro" style={[StyleSheet.absoluteFill, styles.stage, { backgroundColor: c.background }, stage]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={leave} accessibilityRole="button" accessibilityLabel="Enhakkore" accessibilityHint="Skip">
        <View style={styles.centre}>
          {/* The glow that blooms behind the mark. */}
          <Animated.View style={[styles.glow, bloom]}>
            <Svg width={360} height={360}>
              <Defs>
                <RadialGradient id="intro-glow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0" stopColor={c.gradientStart} stopOpacity={0.28} />
                  <Stop offset="0.45" stopColor={c.gradientEnd} stopOpacity={0.08} />
                  <Stop offset="1" stopColor={c.background} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Rect width={360} height={360} fill="url(#intro-glow)" />
            </Svg>
          </Animated.View>
          <Animated.View style={lift}>
            <Svg width={INTRO_MARK} height={INTRO_MARK} viewBox="0 0 64 64">
              <Defs>
                <LinearGradient id="intro-gold" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor={c.gradientStart} />
                  <Stop offset="1" stopColor={c.gradientEnd} />
                </LinearGradient>
              </Defs>
              {/* The faint mark left by the splash screen. */}
              <Path d={ARC} fill="none" stroke={c.gold} strokeOpacity={0.14} strokeWidth={3.2} strokeLinecap="round" />
              {BARS.map((bar) => (
                <Rect key={bar.y} x={20} y={bar.y} width={bar.width} height={4.4} rx={2.2} fill={c.gold} fillOpacity={0.14} />
              ))}
              <Circle cx={56.5} cy={32} r={2.6} fill={c.gold} fillOpacity={0.14} />
              {/* The gold, drawn in. */}
              <APath d={ARC} fill="none" stroke="url(#intro-gold)" strokeWidth={3.2} strokeLinecap="round" strokeDasharray={`${RING} ${RING}`} animatedProps={ring} />
              {BARS.map((bar) => (
                <Bar key={bar.y} clock={clock} y={bar.y} full={bar.width} start={bar.start} />
              ))}
              <ACircle cx={56.5} cy={32} fill="url(#intro-gold)" animatedProps={dot} />
              {/* Light catching the gold. */}
              <APath d={ARC} fill="none" stroke={c.text} strokeWidth={3.2} strokeLinecap="round" animatedProps={glintRing} />
              <ACircle cx={56.5} cy={32} r={4.2} fill={c.text} animatedProps={glintDot} />
            </Svg>
          </Animated.View>
          <View style={styles.word} pointerEvents="none">
            {LETTERS.map((ch, i) => (
              <Letter key={i} clock={clock} index={i} color={c.text} family={t.fonts.display}>
                {ch}
              </Letter>
            ))}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** One stroke of the E, sliding out from the left. */
function Bar({ clock, y, full, start }: { clock: SharedValue<number>; y: number; full: number; start: number }) {
  const grow = useAnimatedProps(() => ({ width: Math.max(0.01, full * easeOut(step(clock.value, start, 200))) }));
  return <ARect x={20} y={y} height={4.4} rx={2.2} fill="url(#intro-gold)" animatedProps={grow} />;
}

/** One letter of ENHAKKORE, rising into place a moment after the one before it. */
function Letter({ clock, index, color, family, children }: { clock: SharedValue<number>; index: number; color: string; family: string; children: string }) {
  const rise = useAnimatedStyle(() => {
    const p = easeOut(step(clock.value, 280 + index * 30, 180));
    return { opacity: p, transform: [{ translateY: 8 * (1 - p) }] };
  });
  return (
    <Animated.Text allowFontScaling={false} style={[styles.letter, { color, fontFamily: family }, rise]}>
      {children}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  stage: { zIndex: 1000, elevation: 1000 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: 360, height: 360, alignItems: 'center', justifyContent: 'center' },
  // Sits below the mark without moving it off-centre (the splash has the mark dead centre).
  word: { position: 'absolute', top: '50%', marginTop: INTRO_MARK / 2 + 18, flexDirection: 'row' },
  letter: { fontSize: 26, letterSpacing: 26 * 0.22 },
});
