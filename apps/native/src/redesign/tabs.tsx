import { badgeCount, corner, destinations, target, type Destination } from '@enhakkore/design-tokens/redesign';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { selection } from '@/ui/haptics';
import { Badge, Icon, Press, Text, spring, type RedesignIcon } from './base';
import { useColors } from './theme';

export interface TabItem<K extends string> { key: K; label: string; count?: number }
interface TabsProps<K extends string> { label: string; items: readonly TabItem<K>[]; chosen: K; onChoose: (key: K) => void; testID?: string }

/** The marker that glides to the chosen item. A new choice mid-glide turns it around. */
function useMarker(chosen: string) {
  const [boxes, setBoxes] = useState<Record<string, { x: number; w: number }>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const last = useRef<string | null>(null);
  const box = boxes[chosen];
  useEffect(() => {
    if (!box) return;
    // It glides only when the choice changed; a new layout just puts it in place.
    const glide = last.current !== null && last.current !== chosen;
    last.current = chosen;
    x.value = glide ? withSpring(box.x, spring.marker) : box.x;
    w.value = glide ? withSpring(box.w, spring.marker) : box.w;
  }, [chosen, box, x, w]);
  const mark = useAnimatedStyle(() => ({ width: Math.max(0, w.value), transform: [{ translateX: x.value }] }));
  const measure = (key: string) => (e: LayoutChangeEvent) => {
    const { x: left, width } = e.nativeEvent.layout;
    setBoxes((b) => (b[key]?.x === left && b[key]?.w === width ? b : { ...b, [key]: { x: left, w: width } }));
  };
  return { mark, measure, box };
}

/** Tabs for the content below them. They scroll sideways when they do not fit, and the chosen one comes into view. */
export function Tabs<K extends string>({ label, items, chosen, onChoose, testID }: TabsProps<K>) {
  const c = useColors();
  const { mark, measure, box } = useMarker(chosen);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => { if (box && room) scroller.current?.scrollTo({ x: Math.max(0, box.x - (room - box.w) / 2), animated: false }); }, [box, room]);
  return (
    <View testID={testID} accessibilityRole="tablist" accessibilityLabel={label} onLayout={(e) => setRoom(e.nativeEvent.layout.width)} style={{ borderBottomWidth: 1, borderBottomColor: c.hairline }}>
      <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', gap: 22 }}>
          {items.map((i) => {
            const on = i.key === chosen;
            const badge = badgeCount(i.count);
            return (
              <View key={i.key} onLayout={measure(i.key)}>
                <Press shrink={1} accessibilityRole="tab" accessibilityLabel={badge ? `${i.label}, ${badge}` : i.label} accessibilityState={{ selected: on }} onPress={() => { if (!on) { selection(); onChoose(i.key); } }} style={{ minHeight: 48, minWidth: target.min, borderRadius: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text role="button" ink={on ? 'text' : 'textSecondary'}>{i.label}</Text>
                    <Badge count={i.count} />
                  </View>
                </Press>
              </View>
            );
          })}
          <Animated.View aria-hidden testID={testID && `${testID}-mark`} style={[{ position: 'absolute', left: 0, bottom: 0, height: 3, borderRadius: 3, backgroundColor: c.accent }, mark]} />
        </View>
      </ScrollView>
    </View>
  );
}

/** Two to four views of the same thing, such as Discover, Upcoming and Recaps. */
export function Segments<K extends string>({ label, items, chosen, onChoose, testID }: TabsProps<K>) {
  const c = useColors();
  const { mark, measure } = useMarker(chosen);
  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 3, borderRadius: corner.control, backgroundColor: c.fill }}>
      <Animated.View aria-hidden testID={testID && `${testID}-mark`} style={[{ position: 'absolute', left: 0, top: 3, bottom: 3, borderRadius: 9, backgroundColor: c.segment, boxShadow: `0 1px 3px ${c.hairline}` }, mark]} />
      {items.map((i) => {
        const on = i.key === chosen;
        return (
          <View key={i.key} onLayout={measure(i.key)} style={{ flex: 1 }}>
            <Press shrink={1} hitSlop={{ top: 3, bottom: 3 }} accessibilityRole="radio" accessibilityLabel={i.label} accessibilityState={{ checked: on }} onPress={() => { if (!on) { selection(); onChoose(i.key); } }} style={{ minHeight: 40, borderRadius: 9 }}>
              <Text role="supporting" ink={on ? 'text' : 'textSecondary'} style={{ fontFamily: 'MonaSans-SemiBold', textAlign: 'center', paddingHorizontal: 6 }}>{i.label}</Text>
            </Press>
          </View>
        );
      })}
    </View>
  );
}

/** Filters. Each is on or off by itself. */
export function Chip({ on, onToggle, icon, children }: { on: boolean; onToggle: () => void; icon?: RedesignIcon; children: string }) {
  const c = useColors();
  const ink = on ? c.background : c.text;
  return (
    <Press accessibilityRole="togglebutton" accessibilityLabel={children} accessibilityState={{ checked: on }} onPress={() => { selection(); onToggle(); }} style={{ minHeight: target.min + 2, borderRadius: 23, borderWidth: 1, borderColor: on ? c.text : c.hairline, backgroundColor: on ? c.text : c.quiet }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 15 }}>
        {icon && <Icon name={icon} size={18} color={ink} />}
        <Text role="supporting" color={ink} style={{ fontFamily: 'MonaSans-Medium' }}>{children}</Text>
      </View>
    </Press>
  );
}
export function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityLabel={label} style={{ marginHorizontal: -4 }} contentContainerStyle={{ gap: 8, padding: 4 }}>
      {children}
    </ScrollView>
  );
}

/** The six main destinations along the bottom. Always six and always separate; the list lives in the shared tokens. */
export function MainTabBar({ current, onChoose, counts, label = 'Main' }: { current: Destination['key']; onChoose: (key: Destination['key']) => void; counts?: Partial<Record<Destination['key'], number>>; label?: string }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.hairline, paddingBottom: insets.bottom }}>
      {destinations.map((d) => {
        const on = d.key === current;
        const badge = badgeCount(counts?.[d.key]);
        return (
          <Press key={d.key} testID={`tab-${d.key}`} shrink={0.92} accessibilityRole="tab" accessibilityLabel={badge ? `${d.label}, ${badge} unread` : d.label} accessibilityState={{ selected: on }} onPress={() => { if (!on) selection(); onChoose(d.key); }} style={{ flexGrow: 1, flexBasis: 0, minWidth: target.min, minHeight: 64, borderRadius: 12 }}>
            <View style={{ alignItems: 'center', gap: 3 }}>
              <View><Icon name={d.icon} filled={on} size={24} color={on ? c.accent : c.textSecondary} /><Badge count={counts?.[d.key]} ring={c.surface} style={{ position: 'absolute', top: -7, left: 12 }} /></View>
              {/* Six labels share the width of a small phone, so they grow only a little. */}
              <Text role="tab" ink={on ? 'text' : 'textSecondary'} numberOfLines={1} maxFontSizeMultiplier={1.15}>{d.label}</Text>
            </View>
          </Press>
        );
      })}
    </View>
  );
}
