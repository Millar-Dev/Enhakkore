import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type SharedValue, type WithTimingConfig } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { Button } from './Button';
import { timing, useReducedMotion } from './motion';
import { Text } from './Text';
import { useTheme } from './theme';

/*
 * The shared base of every overlay (Dialog, Confirmation, Sheet): a React Native Modal
 * with no built-in animation, a veil that fades in, and a panel animated with Reanimated.
 */

/** The veil fades in over 250 ms (between the card and modal tokens). */
const VEIL_IN: WithTimingConfig = { ...timing.card, duration: 250 };
/** Leaving takes 250 ms on the exit curve: quick, speeding up as it goes. */
const LEAVE: WithTimingConfig = { ...timing.exit, duration: 250 };
/** With reduced motion nothing moves, it only fades; a fade is not motion, so it still runs. */
const FADE: WithTimingConfig = { ...timing.card, reduceMotion: ReduceMotion.Never };

/** Corner radius of a dialog card (sheets use radius.sheet, 28). */
export const DIALOG_RADIUS = 24;
/** A dialog never grows wider than this, even on tablets and the web. */
const DIALOG_MAX_WIDTH = 400;

export interface OverlayMotion {
  /** True from the moment it opens until its closing animation ends. Render nothing while false. */
  mounted: boolean;
  /** The phone asks for less motion: fade only. */
  reduce: boolean;
  /** 0 to 1: the veil behind. */
  scrim: SharedValue<number>;
  /** 0 to 1: the panel or card (it opens in 300 ms, on the emphasized curve). */
  panel: SharedValue<number>;
}

/**
 * Opening and closing for an overlay. It stays mounted while it animates out,
 * so the Modal only goes away once the closing animation has finished.
 */
export function useOverlayMotion(visible: boolean): OverlayMotion {
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(visible);
  // Opening mounts at once, in the same render, so the first frame already has it.
  if (visible && !mounted) setMounted(true);
  const scrim = useSharedValue(0);
  const panel = useSharedValue(0);

  useEffect(() => {
    if (!mounted) return;
    if (visible) {
      scrim.value = withTiming(1, reduce ? FADE : VEIL_IN);
      panel.value = withTiming(1, reduce ? FADE : timing.modal);
      return;
    }
    scrim.value = withTiming(0, reduce ? FADE : LEAVE);
    panel.value = withTiming(0, reduce ? FADE : LEAVE, (finished) => {
      // Opening again mid-way cancels this animation, and then it stays mounted.
      if (finished) scheduleOnRN(setMounted, false);
    });
  }, [visible, mounted, reduce, scrim, panel]);

  return { mounted, reduce, scrim, panel };
}

export interface OverlayScrimProps {
  progress: SharedValue<number>;
  /** A tap on the veil, usually closing. Without it a tap does nothing. */
  onPress?: () => void;
  /** The darker veil (scrim) behind dialogs; sheets use the lighter one (scrimSoft). */
  strong?: boolean;
  testID?: string;
}

/**
 * The veil behind an overlay. Screen readers skip it: they close an overlay with
 * its close button, Android back or the escape gesture instead.
 */
export function OverlayScrim({ progress, onPress, strong = false, testID }: OverlayScrimProps) {
  const t = useTheme();
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Animated.View aria-hidden style={[StyleSheet.absoluteFill, { backgroundColor: strong ? t.colors.scrim : t.colors.scrimSoft }, fade]}>
      <Pressable testID={testID} accessible={false} disabled={!onPress} onPress={onPress} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

export interface DialogFrameProps {
  visible: boolean;
  /** Called by the veil, Android back and the screen reader's escape gesture, when dismissible. */
  onClose?: () => void;
  /** Default true. False: only the content's own buttons close it. */
  dismissible?: boolean;
  children: ReactNode;
  /** On the card; the veil gets `${testID}-scrim` and the Modal `${testID}-modal` (testID defaults to 'dialog'). */
  testID?: string;
  /** Extra style for the card, for example `alignItems: 'center'`. */
  style?: StyleProp<ViewStyle>;
}

/** A centred slate card over a dark veil: the shell of Dialog and Confirmation. */
export function DialogFrame({ visible, onClose, dismissible = true, children, testID, style }: DialogFrameProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { mounted, reduce, scrim, panel } = useOverlayMotion(visible);
  // It grows from 96% while it fades in; with reduced motion it only fades.
  const pop = useAnimatedStyle(() => ({ opacity: panel.value, transform: [{ scale: reduce ? 1 : 0.96 + 0.04 * panel.value }] }), [reduce]);
  if (!mounted) return null;
  // While it closes, taps and back presses no longer reach it.
  const close = visible && dismissible ? onClose : undefined;
  const id = testID ?? 'dialog';
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => close?.()}
      testID={`${id}-modal`}
    >
      <View
        onAccessibilityEscape={close}
        style={[
          styles.centre,
          { paddingTop: insets.top + t.space[6], paddingBottom: insets.bottom + t.space[6], paddingHorizontal: t.space[6] },
        ]}
      >
        <OverlayScrim progress={scrim} onPress={close} strong testID={`${id}-scrim`} />
        <Animated.View
          testID={testID}
          accessibilityViewIsModal
          style={[
            {
              width: '100%',
              maxWidth: DIALOG_MAX_WIDTH,
              maxHeight: '100%',
              padding: t.space[6],
              borderRadius: DIALOG_RADIUS,
              borderWidth: 1,
              borderColor: t.colors.border,
              backgroundColor: t.colors.surfaceRaised,
              pointerEvents: visible ? 'auto' : 'none',
              ...t.elevation.overlay,
            },
            style,
            pop,
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

export interface DialogAction {
  label: string;
  onPress: () => void;
  /** Default: the first action 'primary', the others 'ghost'. Use 'danger' for a destructive choice. */
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  /** Default `${testID}-action-${index}` when the dialog has a testID. */
  testID?: string;
}

export interface DialogProps {
  visible: boolean;
  title: string;
  body?: string;
  /** Stacked full width, first on top. Pressing one does not close the dialog: close it in its onPress. */
  actions: DialogAction[];
  /** The veil, Android back or the escape gesture (when dismissible). */
  onClose: () => void;
  /** Default true. */
  dismissible?: boolean;
  /** Extra content under the body (a short list, a field). */
  children?: ReactNode;
  testID?: string;
}

/** A centred question or notice with up to a few actions. */
export function Dialog({ visible, title, body, actions, onClose, dismissible = true, children, testID }: DialogProps) {
  const t = useTheme();
  return (
    <DialogFrame visible={visible} onClose={onClose} dismissible={dismissible} testID={testID}>
      {/* Very long text (or very large text sizes) scrolls; the actions stay in view. */}
      <ScrollView bounces={false} style={styles.shrink} contentContainerStyle={{ gap: t.space[2] }}>
        <Text variant="heading" accessibilityRole="header">
          {title}
        </Text>
        {body ? <Text tone="muted">{body}</Text> : null}
        {children}
      </ScrollView>
      {actions.length > 0 ? (
        <View style={{ gap: t.space[2], marginTop: t.space[6] }}>
          {actions.map((action, index) => (
            <Button
              key={`${index}-${action.label}`}
              label={action.label}
              variant={action.variant ?? (index === 0 ? 'primary' : 'ghost')}
              disabled={action.disabled}
              loading={action.loading}
              onPress={action.onPress}
              testID={action.testID ?? (testID ? `${testID}-action-${index}` : undefined)}
            />
          ))}
        </View>
      ) : null}
    </DialogFrame>
  );
}

const styles = StyleSheet.create({
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  shrink: { flexGrow: 0, flexShrink: 1 },
});
