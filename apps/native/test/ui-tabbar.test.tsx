/* The bottom tab bar and the tabs layout that uses it, plus the rest of the navigation chrome: the opening animation, the sign-in sky and the sign-in headline. */
import { themes, type as typeScale } from '@enhakkore/design-tokens';
import { act, fireEvent, isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { renderRouter } from 'expo-router/testing-library';
import { BottomTabBarHeightCallbackContext, type BottomTabBarProps, type BottomTabNavigationOptions } from 'expo-router/tabs';
import { readFileSync } from 'fs';
import { join } from 'path';
import { useState, type ReactNode } from 'react';
import { Dimensions, Keyboard, StyleSheet, Text } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { i18n, initI18n } from '@/core/i18n';
import SignInScreen from '../app/(auth)/index';
import TabsLayout from '../app/(tabs)/_layout';
import { Aurora, starField } from '../src/ui/Aurora';
import { BrandIntro, INTRO_PLAY } from '../src/ui/BrandIntro';
import type { IconName } from '../src/ui/Icon';
import { REGISTRY } from '../src/ui/icons/registry';
import * as motionModule from '../src/ui/motion';
import * as tabBarModule from '../src/ui/TabBar';
import { TAB_LABEL_MAX_SCALE, TabBar, tabIcon } from '../src/ui/TabBar';
import { buildTheme } from '../src/ui/theme';
import { ToastProvider } from '../src/ui/Toast';

// expo-router's testing library swaps Reanimated and worklets for stand-ins in which every
// animation ends at once. Point those stand-ins at the real modules (the ones the other UI tests
// use), so the pill's spring, the intro's timing and the sky's entrance play out as on a phone.
jest.mock('react-native-reanimated/mock', () => jest.requireActual('react-native-reanimated'));
jest.mock('react-native-worklets/src/mock', () => jest.requireActual('react-native-worklets'));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));
// The tabs layout quietly warms other tabs' data; nothing here reaches the network.
jest.mock('@/features/travel/data', () => ({ usePrefetchTrips: () => undefined }));
jest.mock('@/features/predictions/data', () => ({ usePrefetchPredictions: () => undefined }));
jest.mock('@/features/warmup', () => ({ useWarmTabs: () => undefined }));
// The sign-in screen only needs signIn from the session.
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ signIn: jest.fn() }) }));

const c = themes.dark;
const theme = buildTheme();
const phoneWindow = Dimensions.get('window');
const phoneScreen = Dimensions.get('screen');

beforeAll(() => initI18n('en'));
beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Dimensions.set({ window: phoneWindow, screen: phoneScreen });
});

/** Reanimated's matcher (added by setUpTests in test/setup.ts); its typings leave it out. */
const expectAnimated = (element: unknown) =>
  expect(element) as unknown as { toHaveAnimatedStyle(style: Record<string, unknown>, config?: { shouldMatchAllProps?: boolean }): void };
/** The animated style an element has right now (typed here for the same reason). */
const animatedNow = getAnimatedStyle as unknown as (element: unknown) => { opacity?: number; transform?: Array<{ translateX?: number; translateY?: number }> };
const advance = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const reduceMotion = () => jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
/** What a phone reports when it lays an element out. */
const laidOut = (width: number, height = 63) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });
const hidden = { includeHiddenElements: true };
/** A phone of this width (and text size), as useWindowDimensions reports it. */
const setWindow = (width: number, fontScale = 1) =>
  Dimensions.set({ window: { ...phoneWindow, width, fontScale }, screen: { ...phoneScreen, width, fontScale } });

/** The six tabs as app/(tabs)/_layout.tsx declares them. */
const TABS: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'tabs.explore', icon: 'compass' },
  { name: 'experiences', label: 'tabs.experiences', icon: 'map-pin' },
  { name: 'chats', label: 'tabs.chats', icon: 'message-circle' },
  { name: 'travel', label: 'tabs.travel', icon: 'plane' },
  { name: 'impact', label: 'tabs.impact', icon: 'hand-heart' },
  { name: 'predictions', label: 'tabs.predictions', icon: 'target' },
];
const ENGLISH = ['Explore', 'Experiences', 'Chats', 'Travel', 'Impact', 'Predictions'];
const ROUTES = TABS.map(({ name }) => ({ key: `${name}-1`, name }));
const INSETS = { top: 0, right: 0, bottom: 34, left: 0 };
type Options = Partial<BottomTabNavigationOptions>;

/** What the navigator hands the bar for each tab: its translated title and its icon. */
function descriptorsFor(extra: (name: string) => Options = () => ({})) {
  return Object.fromEntries(
    ROUTES.map((route, i) => [route.key, { options: { title: i18n.t(TABS[i].label), tabBarIcon: tabIcon(TABS[i].icon), ...extra(route.name) } }]),
  ) as unknown as BottomTabBarProps['descriptors'];
}

/** The navigator's event emitter; `prevent` stands for a tabPress listener that calls preventDefault(). */
function emitterFor(prevent = false) {
  const emit = jest.fn((event: { type: string; target?: string; canPreventDefault?: boolean }) => ({ ...event, defaultPrevented: prevent && event.type === 'tabPress' }));
  return { emit, emitter: { emit } as unknown as BottomTabBarProps['emitter'] };
}

/** The bar as the navigator draws it: when a press navigates, the chosen tab moves. */
async function mountBar({ initial = 0, prevent = false, extra }: { initial?: number; prevent?: boolean; extra?: (name: string) => Options } = {}) {
  const { emit, emitter } = emitterFor(prevent);
  const navigate = jest.fn();
  const descriptors = descriptorsFor(extra);
  function Navigator() {
    const [index, setIndex] = useState(initial);
    return (
      <TabBar
        state={{ index, routes: ROUTES }}
        descriptors={descriptors}
        emitter={emitter}
        navigateToTab={(key) => {
          navigate(key);
          setIndex(ROUTES.findIndex((route) => route.key === key));
        }}
        insets={INSETS}
      />
    );
  }
  await render(<Navigator />);
  return { emit, navigate };
}

const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel as string);
const pill = () => screen.getByTestId('tab-indicator', hidden);

describe('TabBar', () => {
  test('six tabs in order, each a tab named by its translated label, with testID tab-<route>', async () => {
    await mountBar();
    expect(tabNames()).toEqual(ENGLISH);
    expect(screen.getAllByRole('tab').map((tab) => tab.props.testID)).toEqual(['tab-index', 'tab-experiences', 'tab-chats', 'tab-travel', 'tab-impact', 'tab-predictions']);
    for (const name of ENGLISH) expect(screen.getByText(name)).toBeOnTheScreen();
    // A tab list is a container, not one accessibility element, so role queries skip it.
    expect(screen.getByTestId('tab-list').props.accessibilityRole).toBe('tablist');
  });

  test('in the page flow on midnight with a hairline on top: 64 high plus the bottom safe area', async () => {
    await mountBar();
    const bar = screen.getByTestId('tab-bar');
    expect(bar).toHaveStyle({ height: theme.layout.tabBarHeight + INSETS.bottom, paddingBottom: INSETS.bottom, backgroundColor: c.tabBar, borderTopWidth: 1, borderTopColor: c.border });
    expect(flat(bar.props.style).position).toBeUndefined();
    expect(screen.getByTestId('tab-list')).toHaveStyle({ maxWidth: theme.layout.maxContent, flexDirection: 'row' });
  });

  test('the chosen tab follows the route: selected, gold, and drawn with the thicker stroke', async () => {
    // Lucide drawings are forwardRef objects, which jest cannot spy on: for this test two of
    // them are wrapped so the props the tab bar hands them are recorded, then put back.
    type Drawn = { size: number; color: string; strokeWidth: number };
    const drawings = REGISTRY as unknown as Record<IconName, unknown>;
    const watched = ['compass', 'message-circle'] as const;
    const real = { compass: drawings.compass, 'message-circle': drawings['message-circle'] };
    const seen: Record<(typeof watched)[number], Drawn[]> = { compass: [], 'message-circle': [] };
    for (const name of watched) {
      const Drawing = real[name] as (props: Drawn) => ReactNode;
      drawings[name] = (props: Drawn) => {
        seen[name].push(props);
        return <Drawing {...props} />;
      };
    }
    try {
      const { emitter } = emitterFor();
      const descriptors = descriptorsFor();
      const bar = (index: number) => <TabBar state={{ index, routes: ROUTES }} descriptors={descriptors} emitter={emitter} navigateToTab={jest.fn()} insets={INSETS} />;
      const view = await render(bar(2));
      expect(screen.getByRole('tab', { name: 'Chats' })).toBeSelected();
      expect(screen.getByRole('tab', { name: 'Explore' })).not.toBeSelected();
      expect(screen.getByText('Chats')).toHaveStyle({ color: c.tabActive });
      expect(screen.getByText('Explore')).toHaveStyle({ color: c.tabInactive });
      expect(seen['message-circle'].at(-1)).toEqual(expect.objectContaining({ size: theme.layout.icon.lg, color: c.tabActive, strokeWidth: theme.layout.icon.strokeActive }));
      expect(seen.compass.at(-1)).toEqual(expect.objectContaining({ size: theme.layout.icon.lg, color: c.tabInactive, strokeWidth: theme.layout.icon.stroke }));

      await view.rerender(bar(4));
      expect(screen.getByRole('tab', { name: 'Impact' })).toBeSelected();
      expect(screen.getByRole('tab', { name: 'Chats' })).not.toBeSelected();
      expect(screen.getByText('Impact')).toHaveStyle({ color: c.tabActive });
    } finally {
      drawings.compass = real.compass;
      drawings['message-circle'] = real['message-circle'];
    }
  });

  test('pressing another tab emits tabPress, taps back once and navigates there', async () => {
    const { emit, navigate } = await mountBar();
    await fireEvent.press(screen.getByRole('tab', { name: 'Travel' }));
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'travel-1', canPreventDefault: true });
    expect(navigate).toHaveBeenCalledWith('travel-1');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { name: 'Travel' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Explore' })).not.toBeSelected();
  });

  test('pressing the chosen tab only emits tabPress (screens use it to scroll to the top)', async () => {
    const { emit, navigate } = await mountBar({ initial: 1 });
    await fireEvent.press(screen.getByRole('tab', { name: 'Experiences' }));
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'experiences-1', canPreventDefault: true });
    expect(navigate).not.toHaveBeenCalled();
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });

  test('a tabPress listener that calls preventDefault() keeps the current tab', async () => {
    const { emit, navigate } = await mountBar({ prevent: true });
    await fireEvent.press(screen.getByRole('tab', { name: 'Chats' }));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'tabPress', target: 'chats-1' }));
    expect(navigate).not.toHaveBeenCalled();
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Explore' })).toBeSelected();
  });

  test('a long press emits tabLongPress and stays on the current tab', async () => {
    const { emit, navigate } = await mountBar();
    await fireEvent(screen.getByRole('tab', { name: 'Impact' }), 'longPress');
    expect(emit).toHaveBeenCalledWith({ type: 'tabLongPress', target: 'impact-1' });
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'tabPress' }));
    expect(navigate).not.toHaveBeenCalled();
  });

  test('the soft gold pill sits behind the chosen icon and springs to a newly chosen tab', async () => {
    jest.useFakeTimers();
    await mountBar();
    // 360 points across six tabs: 60 each, so the pill is 52 wide and 4 in from its tab's edge.
    await fireEvent(screen.getByTestId('tab-list'), 'layout', laidOut(360));
    expect(isHiddenFromAccessibility(pill())).toBe(true);
    expect(pill()).toHaveStyle({ width: 52, height: 32, top: theme.space[2], borderRadius: theme.radius.pill, backgroundColor: c.goldSoft });
    await advance(16);
    expectAnimated(pill()).toHaveAnimatedStyle({ transform: [{ translateX: 4 }] });

    await fireEvent.press(screen.getByRole('tab', { name: 'Travel' }));
    await advance(60);
    const midway = animatedNow(pill()).transform![0].translateX!;
    expect(midway).toBeGreaterThan(4);
    expect(midway).toBeLessThan(184);
    await advance(600);
    expectAnimated(pill()).toHaveAnimatedStyle({ transform: [{ translateX: 3 * 60 + 4 }] });
  });

  test('with reduced motion the pill jumps straight to the new tab', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await mountBar();
    await fireEvent(screen.getByTestId('tab-list'), 'layout', laidOut(360));
    await fireEvent.press(screen.getByRole('tab', { name: 'Predictions' }));
    await advance(16);
    expectAnimated(pill()).toHaveAnimatedStyle({ transform: [{ translateX: 5 * 60 + 4 }] });
    expect(screen.getByRole('tab', { name: 'Predictions' })).toBeSelected();
  });

  test('a new width alone moves the pill without a glide', async () => {
    jest.useFakeTimers();
    await mountBar({ initial: 2 });
    await fireEvent(screen.getByTestId('tab-list'), 'layout', laidOut(360));
    await advance(16);
    expectAnimated(pill()).toHaveAnimatedStyle({ transform: [{ translateX: 2 * 60 + 4 }] });
    await fireEvent(screen.getByTestId('tab-list'), 'layout', laidOut(720));
    await advance(16);
    // 120-point tabs: the full 56-point pill, 32 in from the edge of the third tab.
    expectAnimated(pill()).toHaveAnimatedStyle({ transform: [{ translateX: 2 * 120 + 32 }] });
    expect(pill()).toHaveStyle({ width: 56 });
  });

  test('labels are 11 points and never shrink below 10 to fit', async () => {
    setWindow(400);
    await mountBar();
    const label = screen.getByText('Experiences');
    expect(label).toHaveStyle({ fontSize: typeScale.tabLabel.size, lineHeight: typeScale.tabLabel.lineHeight, fontFamily: theme.fonts.bodyMedium });
    expect(label.props.numberOfLines).toBe(1);
    expect(label.props.adjustsFontSizeToFit).toBe(true);
    expect(label.props.maxFontSizeMultiplier).toBe(TAB_LABEL_MAX_SCALE);
    expect(TAB_LABEL_MAX_SCALE).toBe(1.2);
    expect(label.props.minimumFontScale * typeScale.tabLabel.size).toBeCloseTo(typeScale.tabLabel.minSize);
  });

  test('on phones narrower than 375 the labels are 10 points', async () => {
    setWindow(360);
    await mountBar();
    const label = screen.getByText('Predictions');
    expect(label).toHaveStyle({ fontSize: typeScale.tabLabel.minSize });
    expect(label.props.minimumFontScale).toBe(1);
  });

  test('with large text a label grows at most 1.2 times and may shrink back to no less than 10', async () => {
    setWindow(400, 2);
    await mountBar();
    const label = screen.getByText('Travel');
    expect(label.props.maxFontSizeMultiplier).toBe(1.2);
    // Grown to 13.2 points, it may shrink to fit, but not below 10.
    expect(label.props.minimumFontScale * typeScale.tabLabel.size * 1.2).toBeCloseTo(typeScale.tabLabel.minSize);
  });

  test('with tabBarHideOnKeyboard it steps aside while the keyboard is up', async () => {
    const handlers: Record<string, () => void> = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, handler: () => void) => {
      handlers[event] = handler;
      return { remove: jest.fn() };
    }) as never);
    await mountBar({ extra: () => ({ tabBarHideOnKeyboard: true }) });
    const show = handlers.keyboardWillShow ?? handlers.keyboardDidShow;
    const hide = handlers.keyboardWillHide ?? handlers.keyboardDidHide;
    expect(screen.getByTestId('tab-bar')).toBeOnTheScreen();
    await act(async () => show());
    expect(screen.queryByTestId('tab-bar')).toBeNull();
    await act(async () => hide());
    expect(screen.getByTestId('tab-bar')).toBeOnTheScreen();
    expect(tabNames()).toEqual(ENGLISH);
  });

  test('without tabBarHideOnKeyboard it stays put when the keyboard opens', async () => {
    const handlers: Record<string, () => void> = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, handler: () => void) => {
      handlers[event] = handler;
      return { remove: jest.fn() };
    }) as never);
    await mountBar();
    await act(async () => (handlers.keyboardWillShow ?? handlers.keyboardDidShow)());
    expect(screen.getByTestId('tab-bar')).toBeOnTheScreen();
  });

  test('reports its height to the navigator, so useBottomTabBarHeight() stays right', async () => {
    const onHeight = jest.fn();
    const { emitter } = emitterFor();
    await render(
      <BottomTabBarHeightCallbackContext.Provider value={onHeight}>
        <TabBar state={{ index: 0, routes: ROUTES }} descriptors={descriptorsFor()} emitter={emitter} navigateToTab={jest.fn()} insets={INSETS} />
      </BottomTabBarHeightCallbackContext.Provider>,
    );
    await fireEvent(screen.getByTestId('tab-bar'), 'layout', laidOut(390, 98));
    expect(onHeight).toHaveBeenCalledWith(98);
  });

  test('a badge count shows on the icon and is read after the tab name', async () => {
    await mountBar({ extra: (name) => (name === 'chats' ? { tabBarBadge: 3 } : {}) });
    expect(screen.getByRole('tab', { name: 'Chats' })).toHaveAccessibilityValue({ text: '3' });
    expect(screen.getByTestId('tab-chats-badge')).toHaveTextContent('3');
    expect(screen.queryByTestId('tab-index-badge')).toBeNull();
  });
});

/** The real tabs layout with a stand-in for each tab's screen. */
const stub = (name: string) =>
  function StubScreen() {
    return <Text>{`${name} screen`}</Text>;
  };
const TAB_ROUTES = {
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': stub('Explore'),
  '(tabs)/experiences': stub('Experiences'),
  '(tabs)/chats': stub('Chats'),
  '(tabs)/travel': stub('Travel'),
  '(tabs)/impact': stub('Impact'),
  '(tabs)/predictions': stub('Predictions'),
};

describe('tabs layout', () => {
  test('the same six routes in the same order, with English names; Explore first and chosen', async () => {
    await renderRouter(TAB_ROUTES, { initialUrl: '/' });
    expect(tabNames()).toEqual(ENGLISH);
    expect(screen.getAllByRole('tab').map((tab) => tab.props.testID)).toEqual(['tab-index', 'tab-experiences', 'tab-chats', 'tab-travel', 'tab-impact', 'tab-predictions']);
    expect(screen.getByRole('tab', { name: 'Explore' })).toBeSelected();
    expect(screen.getByText('Explore screen')).toBeOnTheScreen();
  });

  test('pressing a tab opens its route and the bar follows', async () => {
    const app = await renderRouter(TAB_ROUTES, { initialUrl: '/' });
    await fireEvent.press(screen.getByRole('tab', { name: 'Travel' }));
    expect(app.getPathname()).toBe('/travel');
    expect(screen.getByRole('tab', { name: 'Travel' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Explore' })).not.toBeSelected();
    expect(screen.getByText('Travel screen')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Predictions' }));
    expect(app.getPathname()).toBe('/predictions');
    expect(screen.getByRole('tab', { name: 'Predictions' })).toBeSelected();
  });

  test('a link straight to a tab opens with that tab chosen', async () => {
    const app = await renderRouter(TAB_ROUTES, { initialUrl: '/chats' });
    expect(app.getPathname()).toBe('/chats');
    expect(screen.getByRole('tab', { name: 'Chats' })).toBeSelected();
  });

  test('Swahili names come from the translations', async () => {
    initI18n('sw');
    try {
      await renderRouter(TAB_ROUTES, { initialUrl: '/' });
      expect(tabNames()).toEqual(['Gundua', 'Matukio', 'Gumzo', 'Safari', 'Athari', 'Utabiri']);
    } finally {
      // Switching back re-renders the mounted tabs, so let React finish that inside act().
      await act(async () => {
        initI18n('en');
      });
    }
  });

  test('tabs cross-fade at the page pace and the bar steps aside for the keyboard', async () => {
    const bar = jest.spyOn(tabBarModule, 'TabBar');
    await renderRouter(TAB_ROUTES, { initialUrl: '/' });
    const props = bar.mock.calls.at(-1)![0];
    const options = Object.values(props.descriptors).map((d) => d.options);
    expect(options).toHaveLength(6);
    for (const o of options) {
      expect(o).toEqual(expect.objectContaining({ headerShown: false, animation: 'fade', tabBarHideOnKeyboard: true }));
      expect(o.transitionSpec).toEqual(expect.objectContaining({ animation: 'timing', config: expect.objectContaining({ duration: theme.motion.duration.page }) }));
    }
  });

  test('with reduced motion the tabs simply switch', async () => {
    reduceMotion();
    const bar = jest.spyOn(tabBarModule, 'TabBar');
    await renderRouter(TAB_ROUTES, { initialUrl: '/' });
    const props = bar.mock.calls.at(-1)![0];
    for (const d of Object.values(props.descriptors)) expect(d.options.animation).toBe('none');
  });

  test('toasts float just above the bar while the tabs are on screen', async () => {
    await renderRouter(TAB_ROUTES, { initialUrl: '/', wrapper: ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider> });
    // Safe area 0 (test default) + the bar + 12 points of air.
    expect(screen.getByTestId('toast-host', hidden)).toHaveStyle({ bottom: theme.layout.tabBarHeight + 12 });
  });
});

describe('BrandIntro', () => {
  test('plays once and hands over to the app in about 900 ms', async () => {
    jest.useFakeTimers();
    const onDone = jest.fn();
    await render(<BrandIntro onDone={onDone} />);
    expect(screen.getByTestId('brand-intro')).toHaveStyle({ backgroundColor: c.background });
    expect(screen.getAllByText('K')).toHaveLength(2);
    await advance(INTRO_PLAY - 100);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByTestId('brand-intro')).toBeOnTheScreen();
    await advance(300);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('brand-intro')).toBeNull();
    // Never twice, and nothing keeps running.
    await advance(5000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  test('a tap skips straight to the fade', async () => {
    jest.useFakeTimers();
    const onDone = jest.fn();
    await render(<BrandIntro onDone={onDone} />);
    await advance(100);
    const skip = screen.getByRole('button', { name: 'Enhakkore' });
    expect(skip).toHaveProp('accessibilityHint', 'Skip');
    await fireEvent.press(skip);
    await fireEvent.press(skip);
    await advance(250);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('brand-intro')).toBeNull();
  });

  test('with reduced motion it is never shown and hands over at once', async () => {
    reduceMotion();
    const onDone = jest.fn();
    await render(<BrandIntro onDone={onDone} />);
    expect(screen.queryByTestId('brand-intro')).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('Aurora', () => {
  const glow = () => screen.getByTestId('aurora-glow', hidden);
  const stars = () => screen.getByTestId('aurora-stars', hidden);

  test('a night sky on obsidian that never takes a touch', async () => {
    await render(<Aurora />);
    const sky = screen.getByTestId('aurora', hidden);
    expect(sky).toHaveStyle({ backgroundColor: c.background, overflow: 'hidden' });
    expect(sky.props.pointerEvents).toBe('none');
  });

  test('arrives once within 1.2 s, then holds perfectly still', async () => {
    jest.useFakeTimers();
    await render(<Aurora />);
    await advance(16);
    expect(animatedNow(glow()).opacity!).toBeLessThan(1);
    expect(animatedNow(stars()).opacity!).toBeLessThan(1);
    await advance(1200);
    expectAnimated(glow()).toHaveAnimatedStyle({ opacity: 1, transform: [{ translateY: 0 }] });
    expectAnimated(stars()).toHaveAnimatedStyle({ opacity: 1 });
    await advance(10_000);
    expectAnimated(glow()).toHaveAnimatedStyle({ opacity: 1, transform: [{ translateY: 0 }] });
    expectAnimated(stars()).toHaveAnimatedStyle({ opacity: 1 });
  });

  test('with reduced motion the finished sky is there from the start', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await render(<Aurora />);
    await advance(16);
    expectAnimated(glow()).toHaveAnimatedStyle({ opacity: 1, transform: [{ translateY: 0 }] });
    expectAnimated(stars()).toHaveAnimatedStyle({ opacity: 1 });
  });

  test('a fixed star field: the same stars every time, all in the upper sky', () => {
    const a = starField(24, 400, 800);
    expect(a).toHaveLength(24);
    expect(starField(24, 400, 800)).toEqual(a);
    for (const s of a) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(400);
      expect(s.y).toBeLessThanOrEqual(800 * 0.62);
      expect(s.o).toBeGreaterThan(0);
      expect(s.o).toBeLessThanOrEqual(1);
    }
  });
});

/** The sign-in screen with stand-ins for the pages its links open. */
const AUTH_ROUTES = { index: SignInScreen, forgot: stub('Forgot'), 'sign-up': stub('Sign up') };
const headline = () => screen.getByTestId('sign-in-headline');

describe('sign-in headline', () => {
  test('each promise shows once, then the last one stays', async () => {
    await renderRouter(AUTH_ROUTES, { initialUrl: '/' });
    expect(headline()).toHaveTextContent('Travel further.');
    expect(headline().props.accessibilityRole).toBe('header');
    await advance(3200 + 150 + 30);
    expect(headline()).toHaveTextContent('Connect deeper.');
    await advance(3200 + 150 + 30);
    expect(headline()).toHaveTextContent('Create impact.');
    await advance(20_000);
    expect(headline()).toHaveTextContent('Create impact.');
    // The sign-in form is untouched.
    expect(screen.getByLabelText('Email')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeOnTheScreen();
  });

  test('with reduced motion the last promise is there from the start', async () => {
    reduceMotion();
    await renderRouter(AUTH_ROUTES, { initialUrl: '/' });
    expect(headline()).toHaveTextContent('Create impact.');
    await advance(10_000);
    expect(headline()).toHaveTextContent('Create impact.');
  });

  test('the kicker is gold and the screen sits on the obsidian ground', async () => {
    await renderRouter(AUTH_ROUTES, { initialUrl: '/' });
    expect(screen.getByText('WELCOME TO ENHAKKORE')).toHaveStyle({ color: c.gold, fontSize: typeScale.micro.size, letterSpacing: 2.4 });
    expect(headline()).toHaveStyle({ fontFamily: theme.fonts.display, color: c.text });
  });
});

describe('colours and motion rules', () => {
  const read = (...parts: string[]) => readFileSync(join(__dirname, '..', ...parts), 'utf8');

  test.each(['TabBar', 'BrandIntro', 'Aurora'])('%s has no hex or rgb colour of its own and nothing that loops', (name) => {
    const source = read('src', 'ui', `${name}.tsx`);
    expect(source).not.toMatch(/['"`]#[0-9a-fA-F]{3,8}['"`]/);
    expect(source).not.toMatch(/\brgba?\(/);
    expect(source).not.toMatch(/withRepeat|Animated\.loop|setInterval/);
  });

  test('the opening animation runs on the UI thread (Reanimated), not through the JS-driven Animated API', () => {
    const source = read('src', 'ui', 'BrandIntro.tsx');
    expect(source).not.toMatch(/useNativeDriver/);
    expect(source).toMatch(/useAnimatedProps/);
  });

  test.each([['index.tsx'], ['_layout.tsx']])('app/(auth)/%s uses theme colours and nothing that loops', (file) => {
    const source = read('app', '(auth)', file);
    expect(source).not.toMatch(/palette\./);
    expect(source).not.toMatch(/['"`]#[0-9a-fA-F]{3,8}['"`]|\brgba?\(/);
    expect(source).not.toMatch(/setInterval/);
  });
});
