import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View, useWindowDimensions, type AccessibilityActionEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { IconButton, timing, useGutter, useReducedMotion, useTheme } from '@/ui';

export interface TripCarouselProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /**
   * Draws one card, `width` points wide. `details` keeps every card's details block
   * as tall as the tallest one, so the cards line up and the dots sit right under them.
   */
  renderCard: (item: T, info: { index: number; width: number; details: { minHeight?: number; onLayout: (height: number) => void } }) => ReactElement;
  testID?: string;
}

/** Dot sizes: a small round dot, and the chosen one stretched into a short gold bar. */
const DOT = 8;
const DOT_ON = 24;

/**
 * Upcoming trips, one full card at a time: swipe sideways and the cards snap into
 * place (pagingEnabled, which phones and browsers both honour). The row runs to the
 * screen edges and each card keeps the page gutter. With more than one trip, dots
 * under the cards show where you are, with previous and next buttons beside them for
 * a mouse or a switch, and screen readers can step through the trips on the dots.
 */
export function TripCarousel<T>({ items, keyOf, renderCard, testID = 'travel-carousel' }: TripCarouselProps<T>) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const gutter = useGutter();
  const reduce = useReducedMotion();
  const screen = useWindowDimensions();
  // Until the row measures itself: the screen's width, or the centred column's on a wide screen.
  const [viewport, setViewport] = useState(() => Math.min(screen.width, t.layout.maxContent + gutter * 2));
  const width = Math.max(0, viewport - gutter * 2);
  const count = items.length;
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [page, setPage] = useState(0);
  const pageRef = useRef(0);

  // The natural height of each card's details, by key; every card takes the tallest.
  const [heights, setHeights] = useState<Record<string, number>>({});
  const keys = useMemo(() => items.map(keyOf), [items, keyOf]);
  const tallest = keys.reduce((max, key) => Math.max(max, heights[key] ?? 0), 0) || undefined;
  const reportHeight = useCallback((key: string, height: number) => {
    setHeights((prev) => (prev[key] === height ? prev : { ...prev, [key]: height }));
  }, []);

  // Fewer trips after a refresh: stay on a card that exists.
  useEffect(() => {
    if (count > 0 && pageRef.current > count - 1) {
      pageRef.current = count - 1;
      setPage(count - 1);
      scroller.current?.scrollTo({ x: (count - 1) * viewport, animated: false });
    }
  }, [count, viewport]);

  const goTo = (index: number) => {
    const next = Math.min(Math.max(index, 0), count - 1);
    if (next === pageRef.current) return;
    pageRef.current = next;
    setPage(next);
    scroller.current?.scrollTo({ x: next * viewport, animated: !reduce });
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!viewport) return;
    const index = Math.round(e.nativeEvent.contentOffset.x / viewport);
    if (index !== pageRef.current && index >= 0 && index < count) {
      pageRef.current = index;
      setPage(index);
    }
  };

  return (
    <View style={{ gap: t.space[3] }}>
      <ScrollView
        ref={scroller}
        testID={testID}
        horizontal
        pagingEnabled
        scrollEnabled={count > 1}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onLayout={(e) => {
          const next = Math.round(e.nativeEvent.layout.width);
          if (next && next !== viewport) setViewport(next);
        }}
        // Runs to the screen edges; each page pads its card back in by the gutter.
        style={{ flexGrow: 0, marginHorizontal: -gutter }}
      >
        {items.map((item, index) => {
          const key = keys[index]!;
          return (
            <View key={key} style={{ width: viewport, paddingHorizontal: gutter }}>
              {renderCard(item, { index, width, details: { minHeight: tallest, onLayout: (height) => reportHeight(key, height) } })}
            </View>
          );
        })}
      </ScrollView>
      {count > 1 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.space[2] }}>
          <IconButton icon="chevron-left" label={tr('travel.carousel.previous')} size="sm" onPress={() => goTo(page - 1)} disabled={page === 0} testID={`${testID}-prev`} />
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={tr('travel.carousel.position', { n: page + 1, total: count })}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e: AccessibilityActionEvent) => goTo(e.nativeEvent.actionName === 'increment' ? page + 1 : page - 1)}
            testID={`${testID}-dots`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[2], minHeight: t.touchTarget }}
          >
            {items.map((item, index) => (
              <Dot key={keys[index]!} on={index === page} testID={`${testID}-dot-${index}`} />
            ))}
          </View>
          <IconButton icon="chevron-right" label={tr('travel.carousel.next')} size="sm" onPress={() => goTo(page + 1)} disabled={page === count - 1} testID={`${testID}-next`} />
        </View>
      ) : null}
    </View>
  );
}

/** One page dot: the chosen one stretches into a gold bar (150 ms; at once with reduced motion). */
function Dot({ on, testID }: { on: boolean; testID?: string }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const value = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    value.value = reduce ? (on ? 1 : 0) : withTiming(on ? 1 : 0, timing.micro);
  }, [on, reduce, value]);
  const size = useAnimatedStyle(() => ({ width: DOT + value.value * (DOT_ON - DOT) }));
  const gold = useAnimatedStyle(() => ({ opacity: value.value }));
  return (
    <Animated.View
      testID={testID}
      aria-hidden
      accessibilityState={{ selected: on }}
      style={[{ height: DOT, borderRadius: DOT / 2, overflow: 'hidden', backgroundColor: t.colors.borderControl }, size]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.gold }, gold]} />
    </Animated.View>
  );
}
