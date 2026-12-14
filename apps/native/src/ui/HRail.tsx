import { forwardRef, useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, type LayoutChangeEvent, type LayoutRectangle, type ScrollViewProps } from 'react-native';
import { useGutter } from './layout';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

/** What a ref on HRail points at: its ScrollView. */
export type HRailHandle = ComponentRef<typeof ScrollView>;

/** Where an item sits along a row: its left edge and width, as its onLayout reports them. */
export interface RailSpan {
  x: number;
  width: number;
}

export interface HRailProps extends Omit<ScrollViewProps, 'horizontal'> {
  children?: ReactNode;
  /** Space between items. Default 8. */
  gap?: number;
  /**
   * Keep this part of the row in view (the chosen chip or tab; see useItemLayouts).
   * When it changes, the rail scrolls just enough to show it with a little of the
   * next item: straight there the first time and under reduced motion, smoothly after.
   */
  keepInView?: RailSpan | null;
}

/** Room above and below the items, so borders, badges and press effects are never cut off. */
const RAIL_PAD_VERTICAL = 6;
/** How much of the neighbour stays visible past a revealed item, so the row reads as scrollable. */
const PEEK = 24;

/**
 * A sideways row that runs to the screen edges. It cancels the screen's gutter
 * with a negative margin and pads its items back in by the same amount, so the
 * first item lines up with the content above while the row scrolls edge to edge
 * and never cuts an item at the gutter. The ref is the ScrollView.
 */
export const HRail = forwardRef<HRailHandle, HRailProps>(function HRail(
  {
    children,
    gap,
    keepInView,
    style,
    contentContainerStyle,
    onLayout,
    onContentSizeChange,
    onScroll,
    scrollEventThrottle = 16,
    keyboardShouldPersistTaps = 'handled',
    showsHorizontalScrollIndicator = false,
    ...rest
  },
  ref,
) {
  const t = useTheme();
  const gutter = useGutter();
  const reduce = useReducedMotion();
  const scroller = useRef<HRailHandle | null>(null);
  const offset = useRef(0);
  // The first reveal jumps (nothing to watch yet); later ones glide.
  const revealed = useRef(false);
  const [viewport, setViewport] = useState(0);
  const [content, setContent] = useState(0);

  const attach = useCallback(
    (node: HRailHandle | null) => {
      scroller.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  const spanX = keepInView?.x;
  const spanWidth = keepInView?.width;
  useEffect(() => {
    if (spanX == null || spanWidth == null || !viewport || !content) return;
    const room = gutter + PEEK;
    let target = offset.current;
    if (spanX - room < target) target = spanX - room;
    else if (spanX + spanWidth + room > target + viewport) target = spanX + spanWidth + room - viewport;
    target = Math.min(Math.max(target, 0), Math.max(0, content - viewport));
    const animated = revealed.current && !reduce;
    revealed.current = true;
    if (Math.abs(target - offset.current) < 1) return;
    offset.current = target;
    scroller.current?.scrollTo({ x: target, animated });
  }, [spanX, spanWidth, viewport, content, gutter, reduce]);

  return (
    <ScrollView
      ref={attach}
      horizontal
      showsHorizontalScrollIndicator={showsHorizontalScrollIndicator}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      scrollEventThrottle={scrollEventThrottle}
      // flexGrow 0: a sideways row never stretches to fill the height of its screen.
      style={[{ flexGrow: 0, marginHorizontal: -gutter }, style]}
      contentContainerStyle={[{ paddingHorizontal: gutter, paddingVertical: RAIL_PAD_VERTICAL, gap: gap ?? t.space[2], alignItems: 'center' }, contentContainerStyle]}
      onLayout={(e) => {
        setViewport(e.nativeEvent.layout.width);
        onLayout?.(e);
      }}
      onContentSizeChange={(width, height) => {
        setContent(width);
        onContentSizeChange?.(width, height);
      }}
      onScroll={(e) => {
        offset.current = e.nativeEvent.contentOffset.x;
        onScroll?.(e);
      }}
      {...rest}
    >
      {children}
    </ScrollView>
  );
});

/**
 * Remembers where each item of a row sits (from its onLayout), keyed by the
 * item's key: pass `onItemLayout(key)` to each item, then `layouts[selected]`
 * to HRail's keepInView or to an indicator. Handlers are stable per key, and a
 * layout that did not change causes no render.
 */
export function useItemLayouts<K extends string>() {
  const [layouts, setLayouts] = useState<Partial<Record<K, LayoutRectangle>>>({});
  const handlers = useRef(new Map<K, (event: LayoutChangeEvent) => void>());
  const onItemLayout = useCallback((key: K) => {
    let handler = handlers.current.get(key);
    if (!handler) {
      handler = (event: LayoutChangeEvent) => {
        const { x, y, width, height } = event.nativeEvent.layout;
        setLayouts((prev) => {
          const was = prev[key];
          if (was && was.x === x && was.y === y && was.width === width && was.height === height) return prev;
          return { ...prev, [key]: { x, y, width, height } };
        });
      };
      handlers.current.set(key, handler);
    }
    return handler;
  }, []);
  return { layouts, onItemLayout };
}
