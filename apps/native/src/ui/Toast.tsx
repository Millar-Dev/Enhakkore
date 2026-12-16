import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { useKeyboardContext } from 'react-native-keyboard-controller';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming, type WithTimingConfig } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import type { IconName } from './icons/names';
import { Icon } from './Icon';
import { timing, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

export type ToastTone = 'neutral' | 'success' | 'danger';

export interface ToastAction {
  /** Short ("Undo", "View"). Pressing it also hides the toast. */
  label: string;
  onPress: () => void;
}

export interface ToastOptions {
  message: string;
  /** Default 'neutral' (no icon). 'success' and 'danger' add a matching icon. */
  tone?: ToastTone;
  action?: ToastAction;
  /** Milliseconds on screen. Default 3500; screen-reader users may get longer. Infinity: until hidden or replaced. */
  duration?: number;
  /** Default 'toast'; the action button gets `${testID}-action`. */
  testID?: string;
}

export interface ToastApi {
  /** Shows a toast, replacing the one on screen. */
  show: (options: ToastOptions) => void;
  /** Hides the toast on screen, if any. */
  hide: () => void;
}

/** How long a toast stays when the caller does not say. */
export const TOAST_DURATION = 3500;
/** A toast never grows wider than this (tablets, the web). */
const TOAST_MAX_WIDTH = 480;
/** It rises this far as it fades in. */
const RISE = 16;
/** With reduced motion it only fades; a fade is not motion, so it still runs. */
const FADE_IN: WithTimingConfig = { ...timing.card, reduceMotion: ReduceMotion.Never };
const FADE_OUT: WithTimingConfig = { ...timing.exit, reduceMotion: ReduceMotion.Never };

const TONE_ICON: Record<ToastTone, IconName | null> = { neutral: null, success: 'circle-check', danger: 'circle-alert' };

/** Outside a ToastProvider nothing shows, and nothing breaks. */
const NOOP: ToastApi = { show: () => undefined, hide: () => undefined };
const ToastContext = createContext<ToastApi>(NOOP);
type SetLift = (key: string, px: number | null) => void;
const LiftContext = createContext<SetLift | null>(null);

interface Shown extends ToastOptions {
  id: number;
  leaving: boolean;
}

/** What a ToastOutlet needs: the toast, and whether it is the outlet on top. */
interface OutletState {
  toast: Shown | null;
  top: string | null;
  open: (key: string) => void;
  close: (key: string) => void;
  gone: (id: number) => void;
  leave: (id: number) => void;
}
const OutletContext = createContext<OutletState | null>(null);

/** Time to read it, and to reach its button: longer when the phone asks for longer, or a screen reader is on. */
async function readingTime(duration: number, hasAction: boolean): Promise<number> {
  try {
    const [recommended, reader] = await Promise.all([
      AccessibilityInfo.getRecommendedTimeoutMillis?.(duration),
      AccessibilityInfo.isScreenReaderEnabled?.(),
    ]);
    let ms = typeof recommended === 'number' && recommended > duration ? recommended : duration;
    if (reader === true && hasAction) ms = Math.max(ms, duration * 3);
    return ms;
  } catch {
    return duration;
  }
}

/**
 * Short messages at the bottom of the screen, one at a time: `useToast().show({ message })`.
 * Mount it once near the root, inside SafeAreaProvider, KeyboardProvider and ThemeProvider.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Shown | null>(null);
  const [lifts, setLifts] = useState<ReadonlyMap<string, number>>(new Map());
  const count = useRef(0);

  const show = useCallback((options: ToastOptions) => {
    count.current += 1;
    setToast({ ...options, id: count.current, leaving: false });
  }, []);
  const leave = useCallback((id?: number) => {
    setToast((now) => (now && !now.leaving && (id === undefined || now.id === id) ? { ...now, leaving: true } : now));
  }, []);
  const hide = useCallback(() => leave(), [leave]);
  const gone = useCallback((id: number) => setToast((now) => (now?.id === id ? null : now)), []);
  const api = useMemo<ToastApi>(() => ({ show, hide }), [show, hide]);

  const setLift = useCallback<SetLift>((key, px) => {
    setLifts((before) => {
      const next = new Map(before);
      if (px === null) next.delete(key);
      else next.set(key, px);
      return next;
    });
  }, []);
  const lift = Math.max(0, ...lifts.values());

  // Outlets inside open sheets, newest last: the newest one shows the toast instead of the screen.
  const [outlets, setOutlets] = useState<readonly string[]>([]);
  const open = useCallback((key: string) => setOutlets((list) => [...list.filter((k) => k !== key), key]), []);
  const close = useCallback((key: string) => setOutlets((list) => list.filter((k) => k !== key)), []);
  const top = outlets.length > 0 ? outlets[outlets.length - 1] : null;
  const outletState = useMemo<OutletState>(() => ({ toast, top, open, close, gone, leave }), [toast, top, open, close, gone, leave]);

  // Read it out, then hide it when its time is up.
  useEffect(() => {
    if (!toast || toast.leaving) return;
    const { id, message, action } = toast;
    const duration = toast.duration ?? TOAST_DURATION;
    // The web announces it through the live region below instead.
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(message);
    // Infinity (or nonsense) keeps it until hide() or the next toast.
    if (!Number.isFinite(duration) || duration <= 0) return;
    const started = Date.now();
    let live = true;
    let timer = setTimeout(() => leave(id), duration);
    void readingTime(duration, !!action).then((ms) => {
      if (!live || ms <= duration) return;
      clearTimeout(timer);
      timer = setTimeout(() => leave(id), Math.max(0, ms - (Date.now() - started)));
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [toast, leave]);

  return (
    <ToastContext.Provider value={api}>
      <LiftContext.Provider value={setLift}>
        <OutletContext.Provider value={outletState}>
          <View style={styles.fill}>
            {children}
            <ToastHost toast={top ? null : toast} lift={lift} onGone={gone} onLeave={leave} />
          </View>
        </OutletContext.Provider>
      </LiftContext.Provider>
    </ToastContext.Provider>
  );
}

/**
 * A place for toasts inside a separate window, such as an open Sheet (a native Modal
 * would otherwise cover them). While mounted, the newest outlet shows the toast.
 * Sheet mounts one while it is open; nothing else needs to.
 */
export function ToastOutlet() {
  const state = useContext(OutletContext);
  const key = useId();
  const open = state?.open;
  const close = state?.close;
  useEffect(() => {
    if (!open || !close) return;
    open(key);
    return () => close(key);
  }, [open, close, key]);
  if (!state || state.top !== key) return null;
  return <ToastHost toast={state.toast} lift={0} onGone={state.gone} onLeave={state.leave} />;
}

/** `const toast = useToast(); toast.show({ message: tr('...'), tone: 'success' })`. Safe without a provider (does nothing). */
export function useToast(): ToastApi {
  return useContext(ToastContext);
}

/**
 * Keeps toasts clear of something fixed at the bottom while it is on screen, such as the
 * tab bar: `useToastInset(barHeight, isFocused)`. The highest inset wins; the safe area is added on top.
 */
export function useToastInset(px: number, active = true) {
  const setLift = useContext(LiftContext);
  const key = useId();
  useEffect(() => {
    if (!setLift || !active) return;
    setLift(key, px);
    return () => setLift(key, null);
  }, [setLift, key, px, active]);
}

interface ToastHostProps {
  toast: Shown | null;
  lift: number;
  /** Its closing animation has ended. */
  onGone: (id: number) => void;
  /** Start hiding this toast (not whichever comes next). */
  onLeave: (id: number) => void;
}

/** Where toasts appear: above the bottom safe area (and the tab bar), lifted above an open keyboard. */
function ToastHost({ toast, lift, onGone, onLeave }: ToastHostProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // Negative while the keyboard is open (minus its height).
  const keyboard = useKeyboardContext().reanimated.height;
  const clear = useAnimatedStyle(() => ({ transform: [{ translateY: Math.min(0, lift + keyboard.value) }] }), [lift]);
  return (
    <Animated.View
      testID="toast-host"
      aria-live={Platform.OS === 'web' ? 'polite' : undefined}
      style={[
        styles.host,
        { bottom: insets.bottom + lift + t.space[3], paddingLeft: insets.left + t.space[4], paddingRight: insets.right + t.space[4] },
        clear,
      ]}
    >
      {toast ? <ToastCard key={toast.id} toast={toast} onGone={onGone} onLeave={onLeave} /> : null}
    </Animated.View>
  );
}

interface ToastCardProps {
  toast: Shown;
  onGone: (id: number) => void;
  onLeave: (id: number) => void;
}

/** One toast: it rises and fades in (200 ms) and fades out quickly (150 ms); only fades with reduced motion. */
function ToastCard({ toast, onGone, onLeave }: ToastCardProps) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const shown = useSharedValue(0);
  const { id, leaving, message, action } = toast;
  const tone = toast.tone ?? 'neutral';
  const icon = TONE_ICON[tone];
  const testID = toast.testID ?? 'toast';

  useEffect(() => {
    if (!leaving) {
      shown.value = withTiming(1, reduce ? FADE_IN : timing.card);
      return;
    }
    shown.value = withTiming(0, reduce ? FADE_OUT : timing.exit, (finished) => {
      if (finished) scheduleOnRN(onGone, id);
    });
  }, [leaving, reduce, id, onGone, shown]);

  const arrive = useAnimatedStyle(
    () => (reduce ? { opacity: shown.value } : { opacity: shown.value, transform: [{ translateY: (1 - shown.value) * RISE }] }),
    [reduce],
  );

  return (
    <Animated.View
      testID={testID}
      style={[
        styles.card,
        {
          maxWidth: TOAST_MAX_WIDTH,
          minHeight: t.touchTarget,
          gap: t.space[3],
          paddingVertical: t.space[2],
          paddingLeft: t.space[4],
          paddingRight: action ? t.space[2] : t.space[4],
          borderRadius: t.radius.button,
          borderWidth: 1,
          borderColor: t.colors.border,
          backgroundColor: t.colors.surfaceRaised,
          pointerEvents: leaving ? 'none' : 'auto',
          ...t.elevation.overlay,
        },
        arrive,
      ]}
    >
      {icon ? <Icon name={icon} size={t.layout.icon.md} color={tone === 'success' ? t.colors.success : t.colors.danger} /> : null}
      <Text style={styles.message} numberOfLines={3}>
        {message}
      </Text>
      {action ? (
        <PressableScale
          accessibilityLabel={action.label}
          hitSlop={4}
          onPress={() => {
            // Hide this toast first, so a toast the action shows next stays.
            onLeave(id);
            action.onPress();
          }}
          testID={`${testID}-action`}
          style={{ minHeight: 40, minWidth: 44, paddingHorizontal: t.space[3], borderRadius: t.radius.pill, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text variant="label" tone="gold" weight="semibold">
            {action.label}
          </Text>
        </PressableScale>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', pointerEvents: 'box-none' },
  card: { width: '100%', flexDirection: 'row', alignItems: 'center' },
  message: { flex: 1 },
});
