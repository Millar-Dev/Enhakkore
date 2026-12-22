import { corner } from '@enhakkore/design-tokens/redesign';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View, type DimensionValue } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useReducedMotion } from '@/ui/motion';
import { Icon, Text, useFocusRing, type RedesignIcon } from './base';
import { Button, ButtonRow } from './button';
import { useTone, type Tone } from './cards';
import { useColors } from './theme';

/** One grey block, shaped like what is coming. */
export function Skeleton({ width = '100%', height = 16, radius = 8 }: { width?: DimensionValue; height?: number; radius?: number }) {
  return <View aria-hidden style={{ width, height, borderRadius: radius, backgroundColor: useColors().fill }} />;
}

/**
 * The same shape as the list or cards that will replace it, so nothing jumps.
 * Shows only after a short wait: a quick answer never flashes grey.
 * On a return visit keep the saved content up instead and use <Refreshing>.
 */
export function Loading({ label, shape = 'rows', count = 3, wait = 150, testID }: { label: string; shape?: 'rows' | 'cards' | 'side'; count?: number; wait?: number; testID?: string }) {
  const [show, setShow] = useState(wait <= 0);
  const less = useReducedMotion();
  const breath = useSharedValue(1);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setShow(true), wait);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => {
    if (less) return;
    breath.value = withRepeat(withTiming(0.5, { duration: 650 }), 40, true);
    return () => cancelAnimation(breath);
  }, [less, breath]);
  const s = useAnimatedStyle(() => ({ opacity: breath.value }));
  const tall = shape === 'cards';
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }}>
      {show && (
        <Animated.View aria-hidden style={[{ gap: tall ? 24 : 0 }, s]}>
          {Array.from({ length: count }, (_, i) => (
            <View key={i} style={{ flexDirection: tall ? 'column' : 'row', alignItems: tall ? 'stretch' : 'center', gap: tall ? 10 : 14, minHeight: 60, paddingVertical: shape === 'side' ? 10 : 0 }}>
              {shape === 'rows' ? <Skeleton width={44} height={44} radius={22} /> : shape === 'side' ? <Skeleton width={104} height={104} radius={corner.photo} /> : <Skeleton height={200} radius={corner.media} />}
              <View style={{ flexGrow: 1, flexShrink: 1, gap: 8 }}><Skeleton width="72%" /><Skeleton width="46%" height={13} /></View>
            </View>
          ))}
        </Animated.View>
      )}
    </View>
  );
}

/** A thin line at the top while saved content is being brought up to date. Never blocks anything. */
export function Refreshing({ on, label }: { on: boolean; label: string }) {
  const c = useColors();
  const less = useReducedMotion();
  const at = useSharedValue(0);
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!on || less) return;
    at.value = 0;
    at.value = withRepeat(withTiming(1, { duration: 1100 }), 25);
    return () => cancelAnimation(at);
  }, [on, less, at]);
  const s = useAnimatedStyle(() => (less ? { width: room, opacity: 0.6 } : { width: room * 0.35, transform: [{ translateX: room * (-0.35 + 1.35 * at.value) }] }), [less, room]);
  return (
    <View onLayout={(e) => setRoom(e.nativeEvent.layout.width)} accessible={on} accessibilityLiveRegion="polite" accessibilityLabel={on ? label : undefined} style={{ height: 3, borderRadius: 2, overflow: 'hidden' }}>
      {on && <Animated.View style={[{ height: 3, borderRadius: 2, backgroundColor: c.accent }, s]} />}
    </View>
  );
}

interface Doing { label: string; onPress: () => void; busy?: boolean }
interface MessageProps { icon: RedesignIcon; title: string; body?: string; action?: Doing; second?: Doing; testID?: string }
function Message({ icon, title, body, action, second, alert, testID }: MessageProps & { alert?: boolean }) {
  const c = useColors();
  return (
    <View testID={testID} style={{ alignItems: 'center', paddingVertical: 32, paddingHorizontal: 16 }}>
      <View aria-hidden style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 14, backgroundColor: c.fill }}><Icon name={icon} size={30} /></View>
      <View accessibilityRole={alert ? 'alert' : undefined} accessibilityLiveRegion={alert ? 'assertive' : 'none'} style={{ gap: 4, maxWidth: 340 }}>
        <Text role="section" style={{ textAlign: 'center' }}>{title}</Text>
        {body ? <Text ink="textSecondary" style={{ textAlign: 'center' }}>{body}</Text> : null}
      </View>
      {(action || second) && (
        <View style={{ marginTop: 20 }}><ButtonRow>
          {action && <Button busy={action.busy} onPress={action.onPress}>{action.label}</Button>}
          {second && <Button kind="quiet" busy={second.busy} onPress={second.onPress}>{second.label}</Button>}
        </ButtonRow></View>
      )}
    </View>
  );
}

/** Nothing here yet: say why, and offer the one useful next step. */
export function EmptyState(props: MessageProps) {
  return <Message {...props} />;
}

const ERROR_ICON = { offline: 'wifi-off', failed: 'circle-alert', missing: 'search', locked: 'lock' } as const satisfies Record<string, RedesignIcon>;
/** Could not load. `offline` and `failed` should offer to try again; `missing` and `locked` a way back. */
export function ErrorState({ kind = 'failed', ...rest }: { kind?: keyof typeof ERROR_ICON } & Omit<MessageProps, 'icon'>) {
  return <Message alert icon={ERROR_ICON[kind]} {...rest} />;
}

const NOTICE_ICON: Record<Tone, RedesignIcon> = { plain: 'info', info: 'info', good: 'circle-check', warn: 'triangle-alert', bad: 'circle-alert' };
/** A line inside a screen, beside what it is about: a save that failed, a payment still being checked. */
export function Notice({ tone = 'plain', children, action }: { tone?: Tone; children: ReactNode; action?: Doing }) {
  const { ink, tint } = useTone(tone);
  const { ring, handlers } = useFocusRing();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 4, paddingHorizontal: 14, borderRadius: corner.control, backgroundColor: tint }}>
      <Icon name={NOTICE_ICON[tone]} size={20} color={ink} />
      <View style={{ flex: 1, paddingVertical: 9 }} accessibilityRole={tone === 'bad' ? 'alert' : undefined} accessibilityLiveRegion={tone === 'bad' ? 'assertive' : 'polite'}><Text role="supporting" color={ink}>{children}</Text></View>
      {action && (
        <Pressable accessibilityRole="button" accessibilityLabel={action.label} accessibilityState={{ busy: !!action.busy, disabled: !!action.busy }} disabled={action.busy} onPress={action.onPress} {...handlers} style={({ pressed }) => [{ minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: 6, borderRadius: 8, opacity: pressed || action.busy ? 0.6 : 1 }, ring]}>
          <Text role="supporting" color={ink} style={{ fontFamily: 'MonaSans-SemiBold', textDecorationLine: 'underline' }}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}
