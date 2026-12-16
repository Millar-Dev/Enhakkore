import { useEffect } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedProps, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { Button } from './Button';
import { DialogFrame } from './Dialog';
import { success } from './haptics';
import { Icon } from './Icon';
import { useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Lucide's check mark and circle, in its 24-point grid. */
const CHECK = 'M9 12l2 2 4-4';
/** The check is about 8.49 long. The gap is longer, so a hidden check leaves no dot at its start. */
const CHECK_DASH = [8.5, 9.5];
const CHECK_HIDDEN = 9;
/** It draws in 300 ms, starting as the card settles. */
const DRAW_DELAY = 120;
const DRAW = { duration: 300, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System };
/** The soft green circle behind the mark. */
const MARK = 72;
/** The small round badge on the ticket. */
const BADGE = 26;

interface DrawnCheckProps {
  size: number;
  color: string;
  strokeWidth: number;
  /** Lucide's circle around it (the circle-check icon). */
  circle?: boolean;
  /** Part of the 24-point grid to show, to make the check bigger in a small badge. */
  viewBox?: string;
}

/**
 * A check mark that draws itself once, when it appears. Still with reduced motion
 * (and on the web, where animated SVG props are not reliable).
 */
function DrawnCheck({ size, color, strokeWidth, circle = false, viewBox = '0 0 24 24' }: DrawnCheckProps) {
  const reduce = useReducedMotion();
  const still = reduce || Platform.OS === 'web';
  const drawn = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    drawn.value = withDelay(DRAW_DELAY, withTiming(1, DRAW));
  }, [still, drawn]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: CHECK_HIDDEN * (1 - drawn.value) }));
  const line = { stroke: color, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <Svg width={size} height={size} viewBox={viewBox} fill="none">
      {circle ? <Circle cx={12} cy={12} r={10} stroke={color} strokeWidth={strokeWidth} /> : null}
      {still ? <Path d={CHECK} {...line} /> : <AnimatedPath d={CHECK} {...line} strokeDasharray={CHECK_DASH} animatedProps={animatedProps} />}
    </Svg>
  );
}

/** The success mark: a drawn circle-check, or a ticket with a small drawn check badge. Decorative. */
function SuccessMark({ icon }: { icon: 'circle-check' | 'ticket' }) {
  const t = useTheme();
  return (
    <View
      aria-hidden
      style={{ width: MARK, height: MARK, borderRadius: MARK / 2, marginBottom: t.space[1], alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.successSurface }}
    >
      {icon === 'ticket' ? (
        <>
          <Icon name="ticket" size={t.layout.icon.xl} color={t.colors.success} />
          <View
            style={{
              position: 'absolute',
              right: 2,
              bottom: 2,
              width: BADGE,
              height: BADGE,
              borderRadius: BADGE / 2,
              borderWidth: 2,
              borderColor: t.colors.surfaceRaised,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: t.colors.success,
            }}
          >
            <DrawnCheck size={16} color={t.colors.onStatus} strokeWidth={2} viewBox="7 7 10 10" />
          </View>
        </>
      ) : (
        <DrawnCheck size={40} color={t.colors.success} strokeWidth={t.layout.icon.strokeActive} circle />
      )}
    </View>
  );
}

export interface ConfirmationAction {
  label: string;
  onPress: () => void;
  testID?: string;
}

export interface ConfirmationProps {
  visible: boolean;
  title: string;
  body?: string;
  /** Default 'circle-check' (joined, sent); 'ticket' for a booking. */
  icon?: 'circle-check' | 'ticket';
  /** The main next step ("Open chat", "View booking"). Default testID `${testID}-primary`. */
  primaryAction: ConfirmationAction;
  /** A quieter choice ("Done"). Default testID `${testID}-secondary`. */
  secondaryAction?: ConfirmationAction;
  /** The veil and Android back. Default: the secondary action; with neither, only the buttons close it. */
  onClose?: () => void;
  /** Default 'confirmation'. */
  testID?: string;
}

/**
 * Success after joining or booking: a check that draws itself (300 ms), a success
 * tap from the phone, the caller's title and body, and one or two next steps.
 */
export function Confirmation({ visible, title, body, icon = 'circle-check', primaryAction, secondaryAction, onClose, testID = 'confirmation' }: ConfirmationProps) {
  const t = useTheme();
  // One success tap each time it opens.
  useEffect(() => {
    if (visible) success();
  }, [visible]);
  const dismiss = onClose ?? secondaryAction?.onPress;
  return (
    <DialogFrame visible={visible} onClose={dismiss} dismissible={!!dismiss} testID={testID}>
      <ScrollView bounces={false} style={styles.shrink} contentContainerStyle={{ alignItems: 'center', gap: t.space[3] }}>
        <SuccessMark icon={icon} />
        <Text variant="section" center accessibilityRole="header">
          {title}
        </Text>
        {body ? (
          <Text tone="muted" center>
            {body}
          </Text>
        ) : null}
      </ScrollView>
      <View style={{ gap: t.space[2], marginTop: t.space[6] }}>
        <Button label={primaryAction.label} onPress={primaryAction.onPress} testID={primaryAction.testID ?? `${testID}-primary`} />
        {secondaryAction ? (
          <Button label={secondaryAction.label} variant="ghost" onPress={secondaryAction.onPress} testID={secondaryAction.testID ?? `${testID}-secondary`} />
        ) : null}
      </View>
    </DialogFrame>
  );
}

const styles = StyleSheet.create({
  shrink: { flexGrow: 0, flexShrink: 1 },
});
