import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { fonts, palette } from '@enhakkore/design-tokens';

const APath = Animated.createAnimatedComponent(Path);
const ARect = Animated.createAnimatedComponent(Rect);
const ACircle = Animated.createAnimatedComponent(Circle);

/** On-screen size of the mark: the same as on the native splash, so the hand-over is seamless. */
export const INTRO_MARK = 125;
const RING = 100; // a little longer than the ring's arc, so it starts fully hidden
const LETTERS = 'ENHAKKORE'.split('');

/**
 * The opening animation, played once each time the app starts (about 2 s,
 * tap to skip, skipped when the phone asks for reduced motion):
 *
 *   1. the faint mark from the splash screen is already there;
 *   2. a line of champagne light draws the ring around it;
 *   3. the three strokes of the E slide out, the point of light pops;
 *   4. light catches the gold and a soft glow blooms behind it;
 *   5. ENHAKKORE spells itself out, letter by letter;
 *   6. the mark lifts and the whole stage fades into the app.
 *
 * The app keeps loading underneath the whole time, so nothing waits for it.
 */
export function BrandIntro({ onDone }: { onDone: () => void }) {
  const ring = useRef(new Animated.Value(RING)).current;
  const bars = [useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current, useRef(new Animated.Value(0)).current];
  const dot = useRef(new Animated.Value(0)).current;
  const glint = useRef(new Animated.Value(0)).current;
  const glow = useRef(new Animated.Value(0)).current;
  const letters = useRef(LETTERS.map(() => new Animated.Value(0))).current;
  const exit = useRef(new Animated.Value(0)).current;
  const [gone, setGone] = useState(false);
  const finished = useRef(false);

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    Animated.timing(exit, { toValue: 1, duration: 420, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }).start(() => {
      setGone(true);
      onDone();
    });
  };

  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduce) => {
        if (!live) return;
        if (reduce) return finish();
        const ease = Easing.out(Easing.cubic);
        Animated.sequence([
          Animated.timing(ring, { toValue: 0, duration: 650, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }),
          Animated.stagger(90, bars.map((b, i) => Animated.timing(b, { toValue: 1, duration: 320, delay: i === 1 ? 20 : 0, easing: ease, useNativeDriver: false }))),
          Animated.spring(dot, { toValue: 1, speed: 18, bounciness: 14, useNativeDriver: false }),
          Animated.parallel([
            Animated.sequence([
              Animated.timing(glint, { toValue: 1, duration: 220, easing: ease, useNativeDriver: false }),
              Animated.timing(glint, { toValue: 0, duration: 420, easing: Easing.in(Easing.quad), useNativeDriver: false }),
            ]),
            Animated.timing(glow, { toValue: 1, duration: 700, easing: ease, useNativeDriver: true }),
            Animated.stagger(45, letters.map((l) => Animated.timing(l, { toValue: 1, duration: 360, easing: ease, useNativeDriver: true }))),
          ]),
          Animated.delay(380),
        ]).start(() => live && finish());
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (gone) return null;
  const barWidth = (b: Animated.Value, full: number) => b.interpolate({ inputRange: [0, 1], outputRange: [0.01, full] });
  return (
    <Animated.View
      testID="brand-intro"
      style={[StyleSheet.absoluteFill, styles.stage, { opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
    >
      <Pressable style={StyleSheet.absoluteFill} onPress={finish} accessibilityRole="button" accessibilityLabel="Enhakkore" accessibilityHint="Skip">
        <View style={styles.centre}>
          {/* The glow that blooms behind the mark. */}
          <Animated.View
            style={[
              styles.glow,
              { opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.9] }), transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] },
            ]}
          >
            <Svg width={360} height={360}>
              <Defs>
                <RadialGradient id="intro-glow" cx="50%" cy="50%" r="50%">
                  <Stop offset="0" stopColor={palette.champagne400} stopOpacity={0.28} />
                  <Stop offset="0.45" stopColor={palette.champagne500} stopOpacity={0.08} />
                  <Stop offset="1" stopColor={palette.night950} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Rect width={360} height={360} fill="url(#intro-glow)" />
            </Svg>
          </Animated.View>
          <Animated.View style={{ transform: [{ scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] }}>
            <Svg width={INTRO_MARK} height={INTRO_MARK} viewBox="0 0 64 64">
              <Defs>
                <LinearGradient id="intro-gold" x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor={palette.champagne200} />
                  <Stop offset="0.55" stopColor={palette.champagne400} />
                  <Stop offset="1" stopColor={palette.champagne500} />
                </LinearGradient>
              </Defs>
              {/* The faint mark left by the splash screen. */}
              <Path d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke={palette.champagne300} strokeOpacity={0.14} strokeWidth={3.2} strokeLinecap="round" />
              <Rect x={20} y={19} width={22} height={4.4} rx={2.2} fill={palette.champagne300} fillOpacity={0.14} />
              <Rect x={20} y={29.8} width={34} height={4.4} rx={2.2} fill={palette.champagne300} fillOpacity={0.14} />
              <Rect x={20} y={40.6} width={22} height={4.4} rx={2.2} fill={palette.champagne300} fillOpacity={0.14} />
              <Circle cx={56.5} cy={32} r={2.6} fill={palette.champagne300} fillOpacity={0.14} />
              {/* The gold, drawn in. */}
              <APath d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="url(#intro-gold)" strokeWidth={3.2} strokeLinecap="round" strokeDasharray={`${RING} ${RING}`} strokeDashoffset={ring} />
              <ARect x={20} y={19} width={barWidth(bars[0], 22)} height={4.4} rx={2.2} fill="url(#intro-gold)" />
              <ARect x={20} y={29.8} width={barWidth(bars[1], 34)} height={4.4} rx={2.2} fill="url(#intro-gold)" />
              <ARect x={20} y={40.6} width={barWidth(bars[2], 22)} height={4.4} rx={2.2} fill="url(#intro-gold)" />
              <ACircle cx={56.5} cy={32} r={dot.interpolate({ inputRange: [0, 1], outputRange: [0, 2.6] })} fill="url(#intro-gold)" />
              {/* Light catching the gold. */}
              <APath d="M44 13.5A22 22 0 1 0 44 50.5" fill="none" stroke="#fff8e8" strokeOpacity={glint.interpolate({ inputRange: [0, 1], outputRange: [0, 0.75] })} strokeWidth={3.2} strokeLinecap="round" />
              <ACircle cx={56.5} cy={32} r={4.2} fill="#fff8e8" fillOpacity={glint.interpolate({ inputRange: [0, 1], outputRange: [0, 0.5] })} />
            </Svg>
          </Animated.View>
          <View style={styles.word} pointerEvents="none">
            {LETTERS.map((ch, i) => (
              <Animated.Text
                key={i}
                allowFontScaling={false}
                style={[
                  styles.letter,
                  { opacity: letters[i], transform: [{ translateY: letters[i].interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] },
                ]}
              >
                {ch}
              </Animated.Text>
            ))}
          </View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stage: { backgroundColor: palette.night950, zIndex: 1000, elevation: 1000 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  glow: { position: 'absolute', width: 360, height: 360, alignItems: 'center', justifyContent: 'center' },
  // Sits below the mark without moving it off-centre (the splash has the mark dead centre).
  word: { position: 'absolute', top: '50%', marginTop: INTRO_MARK / 2 + 18, flexDirection: 'row' },
  letter: { fontFamily: fonts.display, fontSize: 26, letterSpacing: 26 * 0.22, color: palette.ivory200 },
});
