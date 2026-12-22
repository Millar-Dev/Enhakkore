import { closesOnRelease, corner, rubberBand } from '@enhakkore/design-tokens/redesign';
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions, findNodeHandle, Text as RNText } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '@/ui/motion';
import { Text, spring } from './base';
import { IconButton } from './button';
import { GroundProvider, useColors } from './theme';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Read out when it opens, and shown at the top. */
  title: string;
  children: ReactNode;
  /** The sheet's main buttons, always in view under the content. */
  footer?: ReactNode;
  /** False: only the content can close it (a step that must be answered). */
  dismissible?: boolean;
  size?: 'auto' | 'tall';
  /** Set it when the sheet has a text field: it then rises above the keyboard. */
  keyboard?: boolean;
  testID?: string;
}

interface DragParts {
  away: SharedValue<number>;
  tall: SharedValue<number>;
  from: SharedValue<number>;
  dismissible: boolean;
  released: (speed: number, close: boolean) => void;
  settle: () => void;
}
function useDrag({ away, tall, from, dismissible, released, settle }: DragParts, enabled: boolean) {
  return usePanGesture({
    enabled,
    activeOffsetY: [-8, 8],
    failOffsetX: [-24, 24],
    onBegin: () => {
      'worklet';
      cancelAnimation(away); // caught mid-way
      from.value = away.value;
    },
    onUpdate: (e) => {
      'worklet';
      const at = from.value + e.translationY;
      // Up, or a sheet that must be answered: it gives a little and no more.
      away.value = at < 0 ? rubberBand(at, 24) : dismissible ? at : rubberBand(at, 60);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!e.canceled) scheduleOnRN(released, e.velocityY, dismissible && closesOnRelease(away.value, e.velocityY, tall.value));
    },
    onFinalize: (e) => {
      'worklet';
      // Only caught, not moved: it carries on to where it was going.
      if (e.canceled) scheduleOnRN(settle);
    },
  });
}

/**
 * A sheet from the bottom. It can be caught while it is still moving, dragged,
 * thrown away or put back. Android's back button and the screen reader's escape
 * gesture close it too, so dragging is never the only way.
 */
export function Sheet({ open, onClose, title, children, footer, dismissible = true, size = 'auto', keyboard, testID = 'sheet' }: SheetProps) {
  const c = useColors();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height: screen } = useWindowDimensions();
  const less = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  // How far down it is, in points: 0 is open, its own height is gone.
  const away = useSharedValue(screen);
  const tall = useSharedValue(screen);
  const from = useSharedValue(0);
  const heading = useRef<ComponentRef<typeof RNText>>(null);
  const latest = useRef({ open, onClose });
  latest.current = { open, onClose };

  const gone = useCallback(() => { if (!latest.current.open) setMounted(false); }, []);
  const settle = useCallback((speed?: number) => {
    if (latest.current.open) {
      away.value = withSpring(0, { ...spring.sheet, velocity: speed ?? 0 });
      return;
    }
    // Out of sight is gone: the screen is usable at once, without waiting for the spring to rest.
    away.value = withSpring(tall.value + 2, { ...spring.sheet, velocity: speed ?? 0, overshootClamping: true }, (finished) => { if (finished) scheduleOnRN(gone); });
  }, [away, tall, gone]);

  const measured = useRef(false);
  useEffect(() => { if (mounted && measured.current) settle(); }, [open, mounted, settle]);
  useEffect(() => { if (!mounted) { measured.current = false; away.value = screen; } }, [mounted, away, screen]);

  const released = useCallback((speed: number, close: boolean) => {
    if (close) latest.current.onClose();
    // On the next frame the screen has answered: it closes, or comes back if the screen kept it open.
    requestAnimationFrame(() => settle(speed));
  }, [settle]);

  // The top always drags. So does content too short to scroll. A long list scrolls
  // instead, but touching it still catches a sheet that is moving.
  const [fits, setFits] = useState({ box: 0, inner: 1 });
  const short = fits.inner <= fits.box + 1;
  const parts = { away, tall, from, dismissible, released, settle };
  const top = useDrag(parts, open);
  const caught = short ? null : { onTouchStart: () => cancelAnimation(away), onTouchEnd: () => settle(), onTouchCancel: () => settle() };
  const body = useDrag(parts, open && short);

  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: away.value }] }));
  const scrim = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, 1 - away.value / Math.max(1, tall.value))) }));
  if (!mounted) return null;

  const close = dismissible ? onClose : undefined;
  const Rise = keyboard ? KeyboardAvoidingView : View;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => close?.()} testID={`${testID}-modal`}
      onShow={() => { const node = heading.current && Platform.OS !== 'web' ? findNodeHandle(heading.current) : null; if (node) AccessibilityInfo.setAccessibilityFocus(node); }}>
      <GestureHandlerRootView style={styles.fill}>
        <View style={styles.fill} onAccessibilityEscape={close}>
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }, scrim]}>
            <Pressable testID={`${testID}-scrim`} aria-hidden focusable={false} onPress={close} style={styles.fill} />
          </Animated.View>
          <Rise {...(keyboard ? { behavior: 'padding' as const, keyboardVerticalOffset: Platform.OS === 'ios' ? -insets.bottom : 0 } : null)} style={[styles.area, { paddingTop: insets.top + 48 }]}>
            <Animated.View
              testID={testID}
              accessibilityViewIsModal
              onLayout={(e) => {
                tall.value = e.nativeEvent.layout.height;
                if (measured.current) return;
                measured.current = true;
                away.value = less ? 0 : e.nativeEvent.layout.height;
                settle();
              }}
              style={[styles.panel, { backgroundColor: c.raised }, size === 'tall' && { height: Math.round(screen * 0.88) - insets.top }, panel]}
            >
              <GestureDetector gesture={top}>
                <View style={styles.top}>
                  <View aria-hidden style={[styles.grab, { backgroundColor: c.control }]} />
                  <Text ref={heading} role="section" accessibilityRole="header" style={styles.title}>{title}</Text>
                  {dismissible && <IconButton icon="x" label={t('common.close')} onPress={onClose} testID={`${testID}-close`} />}
                </View>
              </GestureDetector>
              <GroundProvider value={c.raised}>
                <GestureDetector gesture={body}>
                  <View {...caught} style={size === 'tall' ? styles.fill : styles.shrink}>
                    <ScrollView testID={`${testID}-body`} scrollEnabled={!short} keyboardShouldPersistTaps="handled" style={size === 'tall' ? styles.fill : styles.shrink} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: footer ? 20 : 20 + insets.bottom }}
                      onLayout={(e) => { const h = e.nativeEvent.layout.height; setFits((f) => (f.box === h ? f : { ...f, box: h })); }}
                      onContentSizeChange={(_, h) => setFits((f) => (f.inner === h ? f : { ...f, inner: h }))}>
                      {children}
                    </ScrollView>
                  </View>
                </GestureDetector>
                {footer && <View style={[styles.foot, { borderTopColor: c.hairline, paddingBottom: 16 + insets.bottom }]}>{footer}</View>}
              </GroundProvider>
              {/* Shows when the sheet is pulled up past its end. */}
              <View aria-hidden style={[styles.under, { backgroundColor: c.raised }]} />
            </Animated.View>
          </Rise>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1, flexGrow: 0 },
  area: { flex: 1, justifyContent: 'flex-end', pointerEvents: 'box-none' },
  panel: { width: '100%', maxWidth: 560, maxHeight: '100%', alignSelf: 'center', borderTopLeftRadius: corner.sheet, borderTopRightRadius: corner.sheet },
  top: { flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingTop: 18, paddingBottom: 4, paddingLeft: 20, paddingRight: 8, gap: 12 },
  title: { flex: 1 },
  grab: { position: 'absolute', top: 8, left: '50%', marginLeft: -20, width: 40, height: 5, borderRadius: 3 },
  foot: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: 12, paddingHorizontal: 20, borderTopWidth: 1 },
  under: { position: 'absolute', left: 0, right: 0, bottom: -60, height: 60 },
});
