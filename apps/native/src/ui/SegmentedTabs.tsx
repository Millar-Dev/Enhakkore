import { useEffect, useRef, type ReactNode } from 'react';
import { View, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { selection } from './haptics';
import { HRail, useItemLayouts } from './HRail';
import { CountBadge, badgeText } from './IconButton';
import { timing, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

export interface SegmentedTabItem<K extends string> {
  key: K;
  /** The words, translated by the caller; also the tab's name for screen readers. */
  label: string;
  /** A count (99+ past 99), read after the label, or a dot (true: say what it means in the label). */
  badge?: number | boolean;
  /** This tab's own testID (keeps an existing one); otherwise `${testID}-${key}` (`${testID}-all` for an empty key). */
  testID?: string;
}

export type SegmentedTabsVariant = 'pill' | 'underline';
export type SegmentedTabsSize = 'md' | 'sm';

export interface SegmentedTabsProps<K extends string> {
  /** Names the tab list for screen readers. */
  label: string;
  items: readonly SegmentedTabItem<K>[];
  selected: K;
  /** Called with the pressed key, also when it is already chosen. */
  onSelect: (key: K) => void;
  /**
   * 'pill' (default): an ivory pill with obsidian words glides to the chosen tab
   * (Activities | Communities | Events). 'underline': a 2-point gold bar glides under it.
   */
  variant?: SegmentedTabsVariant;
  /**
   * Tabs keep their own width and the row scrolls sideways, edge to edge, keeping the
   * chosen tab in view. Default: the tabs share the width equally, and a long label
   * shrinks to fit (never below 12 points).
   */
  scrollable?: boolean;
  /** 'md' (default) or 'sm'. Every tab's touch area is at least 48 high. */
  size?: SegmentedTabsSize;
  /**
   * Pinned at the end of the row, outside the tabs (a "Create" button). With `scrollable`
   * the tabs scroll up to it. Pass null to keep the layout with nothing in it.
   */
  trailing?: ReactNode;
  /** On the tab list; each tab gets `${testID}-${key}` (`${testID}-all` for an empty key) and the indicator `${testID}-indicator`. */
  testID?: string;
}

/** Tab heights; hitSlop takes each touch area to 48. */
const HEIGHT: Record<SegmentedTabsVariant, Record<SegmentedTabsSize, number>> = {
  pill: { md: 40, sm: 32 },
  underline: { md: 44, sm: 40 },
};
/** Space between the pill track's edge and its tabs. */
const TRACK_INSET = 4;
/** The underline bar's thickness. */
const BAR = 2;
/**
 * The words redrawn inside the pill get this much more room on each side than the
 * tab's own words. A tab's measured width can be a fraction of a point wider than
 * the box its copy is given (the web rounds onLayout to whole pixels), and a label
 * that fits exactly would then lose its last letters to "…" inside the pill.
 */
const COPY_SLACK = 1;

/**
 * Tabs with an indicator that glides to the chosen one (about 200 ms, measured from
 * the tabs' own layouts; it jumps there with reduced motion). In the pill variant the
 * chosen words are drawn inside the moving pill, so a label is never ivory on ivory
 * or obsidian on midnight while the pill travels. Screen readers get a tab list.
 */
export function SegmentedTabs<K extends string>({ label, items, selected, onSelect, variant = 'pill', scrollable = false, size = 'md', trailing, testID }: SegmentedTabsProps<K>) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const { layouts, onItemLayout } = useItemLayouts<K>();
  const current = layouts[selected];
  const pill = variant === 'pill';

  // Where the indicator is and how wide. It jumps on the first placement and when only
  // the layout changed (a rotation, say); it glides when the choice changes.
  const x = useSharedValue(0);
  const width = useSharedValue(0);
  const placedOn = useRef<K | null>(null);
  const toX = current?.x;
  const toWidth = current?.width;
  useEffect(() => {
    if (toX == null || toWidth == null) return;
    const glide = placedOn.current !== null && placedOn.current !== selected && !reduce;
    x.value = glide ? withTiming(toX, timing.card) : toX;
    width.value = glide ? withTiming(toWidth, timing.card) : toWidth;
    placedOn.current = selected;
  }, [selected, toX, toWidth, reduce, x, width]);
  const slide = useAnimatedStyle(() => ({ width: width.value, transform: [{ translateX: x.value }] }));
  // Inside the pill, the words move the other way, so they stay over their tabs.
  const hold = useAnimatedStyle(() => ({ transform: [{ translateX: -x.value }] }));

  const height = HEIGHT[variant][size];
  const words = size === 'sm' ? 'caption' : 'label';
  const fit = !scrollable;
  const minScale = t.type.micro.size / t.type[words].size;
  const slop = Math.max(0, (t.touchTarget - height) / 2);
  // Equal underline tabs are told apart by their width and the bar, so they keep only a
  // little side room: "Activities | Communities | Events" fits a 360-point phone at full size.
  // Small scrolling pills keep 12 a side, so three of them and a pinned action fit a 360-point row.
  const padX = scrollable ? (size === 'sm' ? t.space[3] : t.space[4]) : pill ? t.space[3] : t.space[1];
  const box: ViewStyle = {
    minHeight: height,
    paddingHorizontal: padX,
    borderRadius: t.radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    // Scrolling pills stand alone, as chips do; fixed ones share one track.
    ...(pill && scrollable ? { borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface } : null),
  };

  const content = (item: SegmentedTabItem<K>, color: string, badgeFill?: string, badgeInk?: string) => (
    <>
      <Text variant={words} weight="semibold" numberOfLines={1} adjustsFontSizeToFit={fit} minimumFontScale={fit ? minScale : undefined} style={{ color, flexShrink: 1 }}>
        {item.label}
      </Text>
      <CountBadge badge={item.badge} fill={badgeFill} ink={badgeInk} />
    </>
  );

  const tabs = items.map((item) => {
    const on = item.key === selected;
    const count = badgeText(item.badge);
    return (
      <PressableScale
        key={`tab-${item.key}`}
        testID={item.testID ?? (testID ? `${testID}-${item.key || 'all'}` : undefined)}
        accessibilityRole="tab"
        accessibilityLabel={item.label}
        accessibilityState={{ selected: on }}
        accessibilityValue={count ? { text: count } : undefined}
        onLayout={onItemLayout(item.key)}
        hitSlop={slop ? { top: slop, bottom: slop } : undefined}
        scaleTo={t.motion.scale.tab}
        onPress={() => {
          if (!on) selection();
          onSelect(item.key);
        }}
        containerStyle={scrollable ? undefined : { flex: 1 }}
        style={box}
      >
        {/* Pill: every label is ivory here; the chosen one is redrawn in obsidian inside the pill. */}
        {content(item, pill || on ? t.colors.text : t.colors.textMuted)}
      </PressableScale>
    );
  });

  const indicator = current ? (
    <Animated.View
      aria-hidden
      testID={testID ? `${testID}-indicator` : undefined}
      style={[
        pill
          ? { position: 'absolute', left: 0, top: current.y, height: current.height, borderRadius: t.radius.pill, backgroundColor: t.colors.primary, overflow: 'hidden', pointerEvents: 'none' }
          : { position: 'absolute', left: 0, top: current.y + current.height - BAR, height: BAR, borderRadius: BAR / 2, backgroundColor: t.colors.gold, pointerEvents: 'none' },
        slide,
      ]}
    >
      {pill ? (
        <Animated.View style={[{ position: 'absolute', left: 0, top: -current.y }, hold]}>
          {items.map((item) => {
            const at = layouts[item.key];
            return at ? (
              <View
                key={`copy-${item.key}`}
                style={[
                  box,
                  {
                    position: 'absolute',
                    left: at.x,
                    top: at.y,
                    width: at.width,
                    height: at.height,
                    paddingHorizontal: Math.max(0, padX - COPY_SLACK),
                    borderColor: 'transparent',
                    backgroundColor: 'transparent',
                  },
                ]}
              >
                {content(item, t.colors.onPrimary, t.colors.onPrimary, t.colors.primary)}
              </View>
            ) : null;
          })}
        </Animated.View>
      ) : null}
    </Animated.View>
  ) : null;

  if (scrollable) {
    return (
      <HRail
        testID={testID}
        accessibilityRole="tablist"
        accessibilityLabel={label}
        keepInView={current}
        trailing={trailing}
        gap={pill ? undefined : 0}
        // Underline: the bar rests on a hairline that runs edge to edge.
        style={pill ? undefined : { borderBottomWidth: 1, borderBottomColor: t.colors.border }}
        contentContainerStyle={pill ? undefined : { paddingVertical: 0 }}
      >
        {tabs}
        {indicator}
      </HRail>
    );
  }

  const row = (
    <View
      testID={testID}
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={[{ flexDirection: 'row' }, pill ? null : { borderBottomWidth: 1, borderBottomColor: t.colors.border }]}
    >
      {tabs}
      {indicator}
    </View>
  );
  const track = pill ? <View style={{ padding: TRACK_INSET, borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>{row}</View> : row;
  if (trailing === undefined) return track;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <View style={{ flex: 1, minWidth: 0 }}>{track}</View>
      {trailing}
    </View>
  );
}
