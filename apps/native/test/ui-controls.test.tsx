/* The design system's controls: icon buttons, chips, the edge-to-edge rail, filter chips, the search field and segmented tabs. */
import { layout, motion as motionTokens, themes, type as typeScale } from '@enhakkore/design-tokens';
import { act, fireEvent, isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { initI18n } from '@/core/i18n';
import { Chip, chipLook } from '../src/ui/Chip';
import { FilterChips, type FilterChipsProps } from '../src/ui/FilterChips';
import { HRail, type HRailHandle } from '../src/ui/HRail';
import { badgeText, IconButton, iconButtonLook } from '../src/ui/IconButton';
import { GutterContext } from '../src/ui/layout';
import * as motionModule from '../src/ui/motion';
import { SearchField, type SearchFieldHandle } from '../src/ui/SearchField';
import { SegmentedTabs, type SegmentedTabsProps } from '../src/ui/SegmentedTabs';
import { buildTheme } from '../src/ui/theme';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const c = themes.dark;
const theme = buildTheme();

beforeAll(() => initI18n('en'));
beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** Reanimated's matcher (added by setUpTests in test/setup.ts); its typings leave it out. */
const expectAnimated = (element: unknown) =>
  expect(element) as unknown as { toHaveAnimatedStyle(style: Record<string, unknown>, config?: { shouldMatchAllProps?: boolean }): void };
/** The animated style an element has right now (typed here for the same reason). */
const animatedNow = getAnimatedStyle as unknown as (element: unknown) => { width?: number; opacity?: number; transform?: Array<{ translateX?: number }> };
/** React Native's Jest preset gives every ScrollView one shared scrollTo mock. */
const scrollTo = () => (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;
/** What a phone reports when it lays an element out. */
const laidOut = (x: number, width: number, height = 40, y = 0) => ({ nativeEvent: { layout: { x, y, width, height } } });
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const reduceMotion = () => jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
/** A tab list is a container, not one accessibility element, so role queries skip it: check its props. */
const expectTabList = (element: { props: Record<string, unknown> }, name: string) => {
  expect(element.props.accessibilityRole).toBe('tablist');
  expect(element.props.accessibilityLabel).toBe(name);
};

describe('IconButton', () => {
  test('a button named by its label that keeps its testID and calls onPress', async () => {
    const onPress = jest.fn();
    await render(<IconButton icon="share-2" label="Share" onPress={onPress} testID="share" />);
    const button = screen.getByRole('button', { name: 'Share' });
    expect(button).toBe(screen.getByTestId('share'));
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });

  test.each([
    ['sm', 36, 6],
    ['md', 40, 4],
    ['lg', 48, undefined],
  ] as const)('%s: a %i-point circle whose touch area reaches 48', async (size, box, slop) => {
    await render(<IconButton icon="x" label="Close" size={size} onPress={jest.fn()} testID="close" />);
    const button = screen.getByTestId('close');
    expect(button).toHaveStyle({ width: box, height: box });
    expect(button.props.hitSlop).toBe(slop);
    expect(box + 2 * (slop ?? 0)).toBeGreaterThanOrEqual(theme.touchTarget);
    expect(button.children[0]).toHaveStyle({ width: box, height: box, borderRadius: box / 2 });
  });

  test('variants: a plain icon, a midnight circle, a scrim circle for photos, a gold main action', () => {
    expect(iconButtonLook(theme, 'plain')).toEqual({ ink: c.text });
    expect(iconButtonLook(theme, 'filled')).toEqual({ fill: c.surface, ring: c.border, ink: c.text });
    expect(iconButtonLook(theme, 'overlay')).toEqual({ fill: c.scrim, ink: c.onImage });
    expect(iconButtonLook(theme, 'gold')).toEqual({ fill: c.gold, ink: c.onGold });
  });

  test('selected turns a toggle gold; disabled fades it', () => {
    expect(iconButtonLook(theme, 'plain', true)).toEqual({ ink: c.gold });
    expect(iconButtonLook(theme, 'filled', true)).toEqual({ fill: c.goldSoft, ring: c.gold, ink: c.gold });
    expect(iconButtonLook(theme, 'overlay', true)).toEqual({ fill: c.scrim, ink: c.gold });
    expect(iconButtonLook(theme, 'gold', false, true)).toEqual({ fill: c.surfaceRaised, ink: c.textFaint });
    expect(iconButtonLook(theme, 'overlay', false, true).ink).toBe(c.textFaint);
  });

  test('overlay draws the obsidian scrim circle (for the hero photos)', async () => {
    await render(<IconButton icon="chevron-left" label="Back" variant="overlay" onPress={jest.fn()} testID="back" />);
    expect(screen.getByTestId('back').children[0]).toHaveStyle({ backgroundColor: c.scrim, borderWidth: 0 });
  });

  test('selected is announced for toggles and left out for plain actions', async () => {
    await render(
      <>
        <IconButton icon="bell" label="Mute" selected onPress={jest.fn()} />
        <IconButton icon="share-2" label="Share" onPress={jest.fn()} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Mute' })).toBeSelected();
    expect(screen.getByRole('button', { name: 'Share' }).props.accessibilityState).toEqual({ disabled: false });
  });

  test('disabled: announced and does nothing', async () => {
    const onPress = jest.fn();
    await render(<IconButton icon="send" label="Send" disabled onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  test('a badge count shows on the corner (99+ past 99) and is read after the label', async () => {
    await render(
      <>
        <IconButton icon="sliders-horizontal" label="Filters" badge={3} onPress={jest.fn()} testID="filters" />
        <IconButton icon="bell" label="Alerts" badge={120} onPress={jest.fn()} testID="alerts" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAccessibilityValue({ text: '3' });
    expect(screen.getByTestId('filters-badge')).toHaveTextContent('3');
    expect(screen.getByTestId('alerts-badge')).toHaveTextContent('99+');
    expect(screen.getByText('3')).toHaveStyle({ fontSize: typeScale.micro.size, color: c.onGold });
    expect(screen.getByTestId('filters-badge')).toHaveStyle({ backgroundColor: c.gold, borderColor: c.background });
  });

  test('a dot has no number; 0 and false show nothing', async () => {
    await render(
      <>
        <IconButton icon="bell" label="Alerts, new" badge onPress={jest.fn()} testID="dot" />
        <IconButton icon="bell" label="Zero" badge={0} onPress={jest.fn()} testID="zero" />
        <IconButton icon="bell" label="Off" badge={false} onPress={jest.fn()} testID="off" />
      </>,
    );
    expect(screen.getByTestId('dot-badge')).toBeOnTheScreen();
    expect(screen.getByTestId('dot-badge').children).toHaveLength(0);
    // Pressable always passes a value object on; a dot puts no words in it.
    expect(screen.getByRole('button', { name: 'Alerts, new' }).props.accessibilityValue?.text).toBeUndefined();
    expect(screen.queryByTestId('zero-badge')).toBeNull();
    expect(screen.queryByTestId('off-badge')).toBeNull();
    expect([badgeText(undefined), badgeText(true), badgeText(0), badgeText(-2), badgeText(7), badgeText(100)]).toEqual([null, null, null, null, '7', '99+']);
  });
});

describe('Chip', () => {
  test('a pill button named by its label, with its selected state, that calls onPress', async () => {
    const onPress = jest.fn();
    await render(<Chip label="Discover" selected onPress={onPress} testID="discover" />);
    const chip = screen.getByRole('button', { name: 'Discover' });
    expect(chip).toBe(screen.getByTestId('discover'));
    expect(chip).toBeSelected();
    await fireEvent.press(chip);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('selected: gold fill and obsidian words; unselected: midnight, a hairline and ivory words', async () => {
    await render(
      <>
        <Chip label="Discover" selected onPress={jest.fn()} testID="on" />
        <Chip label="Upcoming" selected={false} onPress={jest.fn()} testID="off" />
      </>,
    );
    expect(screen.getByTestId('on').children[0]).toHaveStyle({ backgroundColor: c.gold, borderColor: c.gold, borderRadius: theme.radius.chip, minHeight: 36 });
    expect(screen.getByText('Discover')).toHaveStyle({ color: c.onGold });
    expect(screen.getByTestId('off').children[0]).toHaveStyle({ backgroundColor: c.surface, borderColor: c.border, borderWidth: 1 });
    expect(screen.getByText('Upcoming')).toHaveStyle({ color: c.text });
    expect(screen.getByRole('button', { name: 'Upcoming' })).not.toBeSelected();
  });

  test('tones: ivory, or a category colour with the text made for it', () => {
    expect(chipLook(theme, 'ivory', true)).toMatchObject({ fill: c.primary, ink: c.onPrimary });
    expect(chipLook(theme, 'stays', true)).toMatchObject({ fill: theme.category.stays.color, ink: theme.category.stays.on, icon: theme.category.stays.on });
    expect(chipLook(theme, 'venues', false)).toMatchObject({ fill: c.surface, ink: c.text, icon: theme.category.venues.color });
    expect(chipLook(theme, 'gold', true, true)).toMatchObject({ fill: c.surface, ink: c.textFaint });
  });

  test('a count follows the label at 12 points or more and is read as its value', async () => {
    await render(<Chip label="Fitness" count={12} onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Fitness' })).toHaveAccessibilityValue({ text: '12' });
    const count = screen.getByText('12');
    expect(flat(count.props.style).fontSize).toBeGreaterThanOrEqual(12);
    expect(count).toHaveStyle({ color: c.textMuted, fontVariant: ['tabular-nums'] });
  });

  test('touch area: 44 across at least, and hitSlop takes 36 (md) or 32 (sm) to 44 high', async () => {
    await render(
      <>
        <Chip label="All" onPress={jest.fn()} testID="md" />
        <Chip label="All" size="sm" onPress={jest.fn()} testID="sm" />
      </>,
    );
    expect(screen.getByTestId('md').props.hitSlop).toEqual({ top: 4, bottom: 4 });
    expect(screen.getByTestId('sm').props.hitSlop).toEqual({ top: 6, bottom: 6 });
    expect(screen.getByTestId('sm').children[0]).toHaveStyle({ minHeight: 32, minWidth: 44 });
  });

  test('as a checkbox it reports checked; without onPress it is only a label', async () => {
    await render(
      <>
        <Chip label="Hiking" selected accessibilityRole="checkbox" onPress={jest.fn()} />
        <Chip label="Read only" testID="static" />
      </>,
    );
    expect(screen.getByRole('checkbox', { name: 'Hiking' })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Read only' })).toBeNull();
    expect(screen.getByTestId('static')).toHaveTextContent('Read only');
  });
});

describe('HRail', () => {
  test('bleeds to the screen edges by the gutter and pads its items back in, with room above and below', async () => {
    await render(
      <HRail testID="rail">
        <Chip label="All" />
      </HRail>,
    );
    const rail = screen.getByTestId('rail');
    expect(rail.props.horizontal).toBe(true);
    expect(rail.props.showsHorizontalScrollIndicator).toBe(false);
    expect(rail.props.keyboardShouldPersistTaps).toBe('handled');
    expect(rail).toHaveStyle({ marginHorizontal: -layout.gutter, flexGrow: 0 });
    expect(flat(rail.props.contentContainerStyle)).toMatchObject({ paddingHorizontal: layout.gutter, paddingVertical: 6, gap: 8 });
  });

  test('follows the screen gutter (24 on tablets) and takes another gap', async () => {
    const wide = ({ children }: { children: ReactNode }) => <GutterContext.Provider value={layout.gutterWide}>{children}</GutterContext.Provider>;
    await render(
      <HRail testID="rail" gap={12}>
        <Chip label="All" />
      </HRail>,
      { wrapper: wide },
    );
    const rail = screen.getByTestId('rail');
    expect(rail).toHaveStyle({ marginHorizontal: -24 });
    expect(flat(rail.props.contentContainerStyle)).toMatchObject({ paddingHorizontal: 24, gap: 12 });
  });

  test('keeps the chosen item in view: straight there the first time, smoothly after, not at all when it shows', async () => {
    const ref = createRef<HRailHandle>();
    const rail = (span: { x: number; width: number }) => (
      <HRail ref={ref} testID="rail" keepInView={span}>
        <Chip label="All" />
      </HRail>
    );
    const view = await render(rail({ x: 500, width: 80 }));
    const scroller = screen.getByTestId('rail');
    await fireEvent(scroller, 'layout', laidOut(0, 300, 52));
    await fireEvent(scroller, 'contentSizeChange', 800, 52);
    // The ref is the ScrollView itself.
    expect(ref.current!.scrollTo).toBe(scrollTo());
    // 500 + 80, then a gutter (20) and a peek of the next item (24), past the right edge at 300.
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 324, animated: false });

    await view.rerender(rail({ x: 360, width: 60 }));
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 316, animated: true });

    scrollTo().mockClear();
    await view.rerender(rail({ x: 400, width: 60 }));
    expect(scrollTo()).not.toHaveBeenCalled();

    // The member scrolled back to the start; the first item already shows, so nothing moves.
    await fireEvent.scroll(scroller, { nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    await view.rerender(rail({ x: 20, width: 60 }));
    expect(scrollTo()).not.toHaveBeenCalled();
  });

  test('never scrolls past the end of the row; with reduced motion it jumps instead of gliding', async () => {
    reduceMotion();
    const rail = (span: { x: number; width: number }) => (
      <HRail testID="rail" keepInView={span}>
        <Chip label="All" />
      </HRail>
    );
    const view = await render(rail({ x: 20, width: 60 }));
    await fireEvent(screen.getByTestId('rail'), 'layout', laidOut(0, 300, 52));
    await fireEvent(screen.getByTestId('rail'), 'contentSizeChange', 800, 52);
    expect(scrollTo()).not.toHaveBeenCalled();
    await view.rerender(rail({ x: 700, width: 80 }));
    // 700 + 80 + 44 − 300 would be 524; the row ends at 800 − 300 = 500.
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 500, animated: false });
  });
});

type Cat = '' | 'fitness' | 'food' | 'music' | 'games';
const CATS: FilterChipsProps<Cat>['items'] = [
  { key: '', label: 'All', count: 40, icon: 'layout-grid' },
  { key: 'fitness', label: 'Fitness', count: 12, icon: 'dumbbell' },
  { key: 'food', label: 'Food', count: 9, tone: 'food' },
  { key: 'music', label: 'Music', count: 7 },
  { key: 'games', label: 'Games', count: 3, testID: 'games-chip' },
];

describe('FilterChips', () => {
  test('a named tab list of chips; the chosen one is selected; each keeps a testID', async () => {
    await render(<FilterChips label="Categories" items={CATS} selected="fitness" onSelect={jest.fn()} testID="cats" />);
    const list = screen.getByTestId('cats');
    expectTabList(list, 'Categories');
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(screen.getByRole('tab', { name: 'Fitness' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'All' })).not.toBeSelected();
    expect(screen.getByRole('tab', { name: 'Fitness' })).toHaveAccessibilityValue({ text: '12' });
    expect(screen.getByTestId('cats-all')).toBe(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByTestId('cats-food')).toBe(screen.getByRole('tab', { name: 'Food' }));
    expect(screen.getByTestId('games-chip')).toBe(screen.getByRole('tab', { name: 'Games' }));
    // It runs edge to edge, so the first and last chips are never cut off.
    expect(list).toHaveStyle({ marginHorizontal: -layout.gutter });
  });

  test('a new choice calls onSelect and taps back; the chosen one again calls onSelect quietly', async () => {
    const onSelect = jest.fn();
    await render(<FilterChips label="Categories" items={CATS} selected="fitness" onSelect={onSelect} />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Music' }));
    expect(onSelect).toHaveBeenLastCalledWith('music');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('tab', { name: 'Fitness' }));
    expect(onSelect).toHaveBeenLastCalledWith('fitness');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  test('a chip can carry its own tone (a category colour)', async () => {
    await render(<FilterChips label="Categories" items={CATS} selected="food" onSelect={jest.fn()} testID="cats" />);
    expect(screen.getByTestId('cats-food').children[0]).toHaveStyle({ backgroundColor: theme.category.food.color });
    expect(screen.getByText('Food')).toHaveStyle({ color: theme.category.food.on });
  });

  test('several at once: checkboxes that toggle, in a plain row', async () => {
    const onSelect = jest.fn();
    await render(<FilterChips label="Interests" items={CATS} selected={['food', 'music']} onSelect={onSelect} multi testID="interests" />);
    expect(screen.getByTestId('interests').props.accessibilityRole).toBeUndefined();
    expect(screen.getByTestId('interests').props.accessibilityLabel).toBe('Interests');
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.getByRole('checkbox', { name: 'Food' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Music' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Games' })).not.toBeChecked();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Food' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Games' }));
    expect(onSelect.mock.calls).toEqual([['food'], ['games']]);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
  });

  test('scrolls the chosen chip into view, and follows a new choice', async () => {
    const chips = (selected: Cat) => <FilterChips label="Categories" items={CATS} selected={selected} onSelect={jest.fn()} testID="cats" />;
    const view = await render(chips('games'));
    const spans: Array<[string, number, number]> = [
      ['All', 20, 80],
      ['Fitness', 108, 110],
      ['Food', 226, 80],
      ['Music', 314, 80],
      ['Games', 402, 90],
    ];
    for (const [name, x, width] of spans) await fireEvent(screen.getByRole('tab', { name }), 'layout', laidOut(x, width, 36, 6));
    const rail = screen.getByTestId('cats');
    await fireEvent(rail, 'layout', laidOut(0, 360, 48));
    await fireEvent(rail, 'contentSizeChange', 512, 48);
    // Games ends at 492; with a gutter and a peek (44) that would be 176, but the row ends at 512 − 360 = 152.
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 152, animated: false });

    await view.rerender(chips(''));
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 0, animated: true });
  });
});

describe('SearchField', () => {
  /** A search field that keeps its own text, as a screen would. */
  const Field = (props: Partial<ComponentProps<typeof SearchField>>) => {
    const [value, setValue] = useState(props.value ?? '');
    return (
      <SearchField
        testID="search"
        placeholder="Search activities"
        {...props}
        value={value}
        onChangeText={(text) => {
          setValue(text);
          props.onChangeText?.(text);
        }}
      />
    );
  };

  test('a text field named by its placeholder, 16-point text, a gold caret and a search key', async () => {
    await render(<Field />);
    const input = screen.getByLabelText('Search activities');
    expect(input).toBe(screen.getByTestId('search'));
    expect(input).toHaveStyle({ fontSize: typeScale.input.size, fontFamily: theme.fonts.body, color: c.text });
    expect(typeScale.input.size).toBeGreaterThanOrEqual(16);
    expect(input.props.placeholder).toBe('Search activities');
    expect(input.props.placeholderTextColor).toBe(c.textFaint);
    expect(input.props.selectionColor).toBe(c.gold);
    expect(input.props.returnKeyType).toBe('search');
  });

  test('TextInput props pass through, and a screen can name the field itself', async () => {
    await render(<Field accessibilityLabel="Search clubs" autoFocus maxLength={60} />);
    const input = screen.getByLabelText('Search clubs');
    expect(input.props.autoFocus).toBe(true);
    expect(input.props.maxLength).toBe(60);
  });

  test('a pill (or 16-point corners), at least 48 high, midnight with a 1-point control outline', async () => {
    const view = await render(<Field />);
    expect(screen.getByTestId('search').parent).toHaveStyle({
      minHeight: 48,
      borderRadius: theme.radius.pill,
      borderWidth: 1,
      borderColor: c.borderControl,
      backgroundColor: c.surfaceField,
    });
    await view.rerender(<Field shape="rounded" />);
    expect(screen.getByTestId('search').parent).toHaveStyle({ borderRadius: theme.radius.field });
  });

  test('typing and the search key reach the screen', async () => {
    const onChangeText = jest.fn();
    const onSubmit = jest.fn();
    await render(<Field onChangeText={onChangeText} onSubmit={onSubmit} />);
    await fireEvent.changeText(screen.getByTestId('search'), 'jazz');
    expect(onChangeText).toHaveBeenLastCalledWith('jazz');
    await fireEvent(screen.getByTestId('search'), 'submitEditing');
    expect(onSubmit).toHaveBeenCalledWith('jazz');
  });

  test('a labelled clear button shows only with text; it empties the field, tells the screen and keeps the cursor there', async () => {
    const ref = createRef<SearchFieldHandle>();
    const onClear = jest.fn();
    const onChangeText = jest.fn();
    await render(<Field ref={ref} onClear={onClear} onChangeText={onChangeText} />);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    await fireEvent.changeText(screen.getByTestId('search'), 'jazz');
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear).toBe(screen.getByTestId('search-clear'));
    expect(clear.props.hitSlop).toBe(6);
    await fireEvent.press(clear);
    expect(onChangeText).toHaveBeenLastCalledWith('');
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(ref.current!.focus).toHaveBeenCalled();
    expect(screen.getByTestId('search').props.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  test('the clear button can take the screen own words; a trailing control sits inside', async () => {
    await render(<Field value="jazz" clearLabel="Clear search" trailing={<IconButton icon="sliders-horizontal" label="Filters" size="sm" onPress={jest.fn()} />} />);
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeOnTheScreen();
  });

  test('no browser focus ring on the web: the gold ring is the only focus mark', async () => {
    // Chrome draws its "auto" focus ring even at a width of 0, so the style must be set too.
    await render(<Field />);
    expect(screen.getByTestId('search')).toHaveStyle({ outlineWidth: 0, outlineStyle: 'solid' });
  });

  test('a gold ring fades in on focus (150 ms) and out on blur', async () => {
    jest.useFakeTimers();
    await render(<Field />);
    const ring = screen.getByTestId('search-focus', { includeHiddenElements: true });
    expect(isHiddenFromAccessibility(ring)).toBe(true);
    expect(ring).toHaveStyle({ borderColor: c.gold, borderWidth: 1.5 });
    expectAnimated(ring).toHaveAnimatedStyle({ opacity: 0 });

    await fireEvent(screen.getByTestId('search'), 'focus');
    await advance(60);
    const midway = animatedNow(ring).opacity!;
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(1);
    await advance(motionTokens.duration.micro + 50);
    expectAnimated(ring).toHaveAnimatedStyle({ opacity: 1 });

    await fireEvent(screen.getByTestId('search'), 'blur');
    await advance(motionTokens.duration.micro + 50);
    expectAnimated(ring).toHaveAnimatedStyle({ opacity: 0 });
  });

  test('with reduced motion the ring simply appears', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await render(<Field />);
    const ring = screen.getByTestId('search-focus', { includeHiddenElements: true });
    await fireEvent(screen.getByTestId('search'), 'focus');
    await advance(16);
    expectAnimated(ring).toHaveAnimatedStyle({ opacity: 1 });
  });
});

type TripTab = 'upcoming' | 'completed' | 'private';
const TRIP_TABS: SegmentedTabsProps<TripTab>['items'] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Completed', badge: 3 },
  { key: 'private', label: 'Private', testID: 'private-trips' },
];

/** Tabs that keep their own choice, as a screen would. */
function Trips({ onSelect, ...props }: Partial<SegmentedTabsProps<TripTab>>) {
  const [tab, setTab] = useState<TripTab>(props.selected ?? 'upcoming');
  return (
    <SegmentedTabs
      label="Trips"
      testID="trips"
      items={TRIP_TABS}
      {...props}
      selected={tab}
      onSelect={(key) => {
        onSelect?.(key);
        setTab(key);
      }}
    />
  );
}

/** Lays the three tabs out side by side, as the phone would. */
async function layOutTrips(widths: [number, number, number] = [110, 130, 100], y = 0, height = 40) {
  let x = 0;
  for (const [i, name] of ['Upcoming', 'Completed', 'Private'].entries()) {
    await fireEvent(screen.getByRole('tab', { name }), 'layout', laidOut(x, widths[i], height, y));
    x += widths[i];
  }
}

const indicator = () => screen.getByTestId('trips-indicator', { includeHiddenElements: true });
/** A tab's own box (the pressable's inner view): its padding, gap and height. */
const tabBoxOf = (name: string) => flat((screen.getByRole('tab', { name }).children[0] as unknown as { props: { style: unknown } }).props.style);

describe('SegmentedTabs', () => {
  test('a named tab list; the chosen tab is selected; testIDs per tab', async () => {
    await render(<Trips />);
    expectTabList(screen.getByTestId('trips'), 'Trips');
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: 'Upcoming' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Completed' })).not.toBeSelected();
    expect(screen.getByTestId('trips-upcoming')).toBe(screen.getByRole('tab', { name: 'Upcoming' }));
    expect(screen.getByTestId('private-trips')).toBe(screen.getByRole('tab', { name: 'Private' }));
  });

  test('an empty key (All) gets the -all testID, as FilterChips does', async () => {
    await render(<SegmentedTabs label="Kinds" items={[{ key: '', label: 'All' }, { key: 'clubs', label: 'Clubs' }]} selected="" onSelect={jest.fn()} testID="kinds" />);
    expect(screen.getByTestId('kinds-all')).toBe(screen.getByRole('tab', { name: 'All' }));
    expect(screen.getByTestId('kinds-clubs')).toBe(screen.getByRole('tab', { name: 'Clubs' }));
  });

  test('pressing a tab chooses it and taps back; the chosen tab again calls onSelect quietly', async () => {
    const onSelect = jest.fn();
    await render(<Trips onSelect={onSelect} />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Completed' }));
    expect(onSelect).toHaveBeenLastCalledWith('completed');
    expect(screen.getByRole('tab', { name: 'Completed' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Upcoming' })).not.toBeSelected();
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('tab', { name: 'Completed' }));
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  test('a badge count shows and is read after the tab name', async () => {
    await render(<Trips />);
    expect(screen.getByRole('tab', { name: 'Completed' })).toHaveAccessibilityValue({ text: '3' });
    expect(screen.getByText('3')).toBeOnTheScreen();
  });

  test('pill: the ivory pill waits for the measured tabs, then sits on the chosen one', async () => {
    jest.useFakeTimers();
    await render(<Trips />);
    expect(screen.queryByTestId('trips-indicator', { includeHiddenElements: true })).toBeNull();
    await layOutTrips();
    const pill = indicator();
    expect(isHiddenFromAccessibility(pill)).toBe(true);
    expect(pill).toHaveStyle({ backgroundColor: c.primary, borderRadius: theme.radius.pill, height: 40, top: 0, overflow: 'hidden' });
    await advance(16);
    expectAnimated(pill).toHaveAnimatedStyle({ width: 110, transform: [{ translateX: 0 }] });
  });

  test('pill: the chosen words are redrawn in obsidian inside the pill, hidden from screen readers', async () => {
    await render(<Trips />);
    await layOutTrips();
    expect(screen.getAllByText('Upcoming')).toHaveLength(1);
    expect(screen.getByText('Upcoming')).toHaveStyle({ color: c.text });
    const both = screen.getAllByText('Upcoming', { includeHiddenElements: true });
    expect(both).toHaveLength(2);
    const inside = both.find((node) => isHiddenFromAccessibility(node))!;
    expect(inside).toHaveStyle({ color: c.onPrimary });
    // Each copy sits exactly over its tab.
    expect(inside.parent).toHaveStyle({ position: 'absolute', left: 0, width: 110, height: 40 });
    const completed = screen.getAllByText('Completed', { includeHiddenElements: true }).find((node) => isHiddenFromAccessibility(node))!;
    expect(completed.parent).toHaveStyle({ left: 110, width: 130 });
  });

  test('the pill glides to a new tab in about 200 ms, its words held over their tabs', async () => {
    jest.useFakeTimers();
    await render(<Trips />);
    await layOutTrips();
    const pill = indicator();
    const words = pill.children[0];
    await advance(16);

    await fireEvent.press(screen.getByRole('tab', { name: 'Completed' }));
    await advance(100);
    const midway = animatedNow(pill);
    expect(midway.transform![0].translateX!).toBeGreaterThan(0);
    expect(midway.transform![0].translateX!).toBeLessThan(110);
    expect(midway.width!).toBeGreaterThan(110);
    expect(midway.width!).toBeLessThan(130);

    await advance(motionTokens.duration.card + 50);
    expectAnimated(pill).toHaveAnimatedStyle({ width: 130, transform: [{ translateX: 110 }] });
    expectAnimated(words).toHaveAnimatedStyle({ transform: [{ translateX: -110 }] });
  });

  test('with reduced motion the pill jumps to the new tab', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await render(<Trips />);
    await layOutTrips();
    await fireEvent.press(screen.getByRole('tab', { name: 'Private' }));
    await advance(16);
    expectAnimated(indicator()).toHaveAnimatedStyle({ width: 100, transform: [{ translateX: 240 }] });
  });

  test('underline: a 2-point gold bar under the chosen tab; its words ivory, the others mist', async () => {
    jest.useFakeTimers();
    await render(<Trips variant="underline" />);
    await layOutTrips([110, 130, 100], 0, 44);
    const bar = indicator();
    expect(bar).toHaveStyle({ height: 2, top: 42, backgroundColor: c.gold });
    await advance(16);
    expectAnimated(bar).toHaveAnimatedStyle({ width: 110, transform: [{ translateX: 0 }] });
    expect(screen.getAllByText('Upcoming', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByText('Upcoming')).toHaveStyle({ color: c.text });
    expect(screen.getByText('Completed')).toHaveStyle({ color: c.textMuted });
    expect(screen.getByTestId('trips')).toHaveStyle({ borderBottomWidth: 1, borderBottomColor: c.border });
  });

  test('equal tabs shrink a long label to fit, never below 12 points; touch areas reach 48', async () => {
    await render(<Trips size="sm" />);
    const label = screen.getByText('Upcoming');
    expect(label.props.adjustsFontSizeToFit).toBe(true);
    expect(label.props.minimumFontScale * (flat(label.props.style).fontSize as number)).toBeCloseTo(12);
    const tab = screen.getByRole('tab', { name: 'Upcoming' });
    expect(tab.props.hitSlop).toEqual({ top: 8, bottom: 8 });
    expect(tab).toHaveStyle({ flex: 1 });
  });

  test('scrollable: edge to edge in a rail that keeps the chosen tab in view', async () => {
    await render(<Trips scrollable selected="private" />);
    const rail = screen.getByTestId('trips');
    expectTabList(rail, 'Trips');
    expect(rail).toHaveStyle({ marginHorizontal: -layout.gutter });
    await layOutTrips([110, 130, 100], 6, 40);
    await fireEvent(rail, 'layout', laidOut(0, 320, 52));
    await fireEvent(rail, 'contentSizeChange', 400, 52);
    // Private ends at 340; a gutter and a peek (44) must show past it too: 384 − 320 = 64.
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 64, animated: false });
    expect(screen.getByText('Upcoming').props.adjustsFontSizeToFit).toBe(false);
  });

  test('side room: 12 a side on fixed pills and small scrolling pills, 16 on medium scrolling pills, 4 on equal underline tabs', async () => {
    const room = () => tabBoxOf('Upcoming').paddingHorizontal;
    await render(<Trips />);
    expect(room()).toBe(theme.space[3]);
    await render(<Trips scrollable size="sm" />);
    expect(room()).toBe(theme.space[3]);
    await render(<Trips scrollable />);
    expect(room()).toBe(theme.space[4]);
    // "Activities | Communities | Events" must fit a 360-point phone at full size.
    await render(<Trips variant="underline" />);
    expect(room()).toBe(theme.space[1]);
  });

  test('pill: the redrawn words keep a point of slack a side, so a width rounded down never cuts them', async () => {
    // The web rounds a measured width down (89.4 → 89): the copy in the pill must still fit its words.
    await render(<Trips />);
    await layOutTrips();
    const copy = () => screen.getAllByText('Upcoming', { includeHiddenElements: true }).find((node) => isHiddenFromAccessibility(node))!.parent!;
    expect(copy()).toHaveStyle({ left: 0, width: 110, paddingHorizontal: theme.space[3] - 1 });
    await render(<Trips scrollable size="sm" />);
    await layOutTrips([89, 98, 80], 6, 32);
    expect(copy()).toHaveStyle({ width: 89, height: 32, paddingHorizontal: theme.space[3] - 1 });
    // Tabs and copy share every other part of the box, so the words sit in the same place.
    const tabBox = tabBoxOf('Upcoming');
    expect(copy()).toHaveStyle({ gap: tabBox.gap as number, minHeight: tabBox.minHeight as number, justifyContent: 'center' });
  });

  test('trailing: an action pinned after a scrolling row, outside the part that scrolls', async () => {
    await render(<Trips scrollable size="sm" selected="private" trailing={<View testID="pinned" />} />);
    const rail = screen.getByTestId('trips');
    const pinned = screen.getByTestId('pinned');
    expectTabList(rail, 'Trips');
    // Side by side in one row that bleeds to the screen edges; the slot keeps the right gutter.
    expect(pinned.parent).toBe(rail.parent);
    expect(rail.parent).toHaveStyle({ flexDirection: 'row', marginHorizontal: -layout.gutter, paddingRight: layout.gutter });
    expect(rail).toHaveStyle({ flex: 1, minWidth: 0 });
    expect(flat(rail.props.contentContainerStyle)).toMatchObject({ paddingLeft: layout.gutter, paddingRight: theme.space[2] });
    // The chosen tab is kept in view up to the slot: Private ends at 270, plus 8 and a 24 peek, less a 240 viewport.
    await layOutTrips([90, 100, 80], 6, 32);
    await fireEvent(rail, 'layout', laidOut(0, 240, 44));
    await fireEvent(rail, 'contentSizeChange', 400, 44);
    expect(scrollTo()).toHaveBeenLastCalledWith({ x: 62, animated: false });
  });

  test('trailing on fixed tabs: the track takes the room the slot leaves', async () => {
    await render(<Trips trailing={<View testID="pinned" />} />);
    const pinned = screen.getByTestId('pinned');
    expect(pinned.parent).toHaveStyle({ flexDirection: 'row', gap: theme.space[2] });
    expect(screen.getByTestId('trips')).toBeTruthy();
    // Nothing pinned: no extra row.
    await render(<Trips />);
    expect(screen.queryByTestId('pinned')).toBeNull();
  });
});

describe('colours come from the theme', () => {
  test.each(['IconButton', 'Chip', 'HRail', 'FilterChips', 'SearchField', 'SegmentedTabs'])('%s has no hex or rgb colour of its own', (name) => {
    const source = readFileSync(join(__dirname, '..', 'src', 'ui', `${name}.tsx`), 'utf8');
    expect(source).not.toMatch(/(['"`])#[0-9a-f]{3,8}\1/i);
    expect(source).not.toMatch(/\brgba?\(/i);
  });
});
