/* The design system's chrome: the screen header, the Screen frame, numbers that count and section headers. */
import { fonts, layout, motion, type as typeScale } from '@enhakkore/design-tokens';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react-native';
import { Dimensions, FlatList, Platform, Text as RNText, StyleSheet, TextInput, View } from 'react-native';
import { initI18n } from '@/core/i18n';
import * as onlineModule from '@/core/net/useOnline';
import { AnimatedCounter, decimalsOf } from '../src/ui/AnimatedCounter';
import { REGISTRY } from '../src/ui/icons/registry';
import { GutterContext, useGutter } from '../src/ui/layout';
import * as motionModule from '../src/ui/motion';
import { Screen, useRefreshControl, type ScreenRefresh } from '../src/ui/Screen';
import { ScreenHeader } from '../src/ui/ScreenHeader';
import { SectionHeader } from '../src/ui/SectionHeader';
import { buildTheme } from '../src/ui/theme';
import { usePullRefresh } from '../src/ui/usePullRefresh';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

/** The router the back and account buttons use (read only when they render, so it can be set up below). */
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

const theme = buildTheme();
const phoneWindow = Dimensions.get('window');
const phoneScreen = Dimensions.get('screen');

beforeAll(() => initI18n('en'));
beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockImplementation(() => true);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Dimensions.set({ window: phoneWindow, screen: phoneScreen });
});

const flat = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
const later = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
/** The screen width the app sees (set before rendering, or inside act while rendered). */
const setWidth = (width: number) => Dimensions.set({ window: { ...phoneWindow, width }, screen: { ...phoneScreen, width } });
const reduceMotion = () => jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
/** The phone reports no internet, so the offline note shows. */
const goOffline = () => jest.spyOn(onlineModule, 'useOnline').mockReturnValue(false);
/** Where something sits in the drawn tree, to check what comes before what. */
const at = (needle: string) => {
  const index = JSON.stringify(screen.toJSON()).indexOf(needle);
  if (index < 0) throw new Error(`${needle} is not on the screen`);
  return index;
};
const safeArea = () => screen.container.queryAll((n) => n.type === 'RNCSafeAreaView')[0];
const scrollViews = () => screen.container.queryAll((n) => n.type === 'RCTScrollView');
/** What a counter shows right now. */
const shown = (testID = 'n') => String(screen.getByTestId(testID).props.children);
/** What a counter shows on each of the next `count` frames. */
async function frames(count: number, testID = 'n') {
  const seen: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await later(16);
    seen.push(shown(testID));
  }
  return seen;
}

/** Shows the gutter it is given, the way a rail or a list reads it. */
function GutterProbe({ testID }: { testID: string }) {
  return <RNText testID={testID}>{String(useGutter())}</RNText>;
}

describe('ScreenHeader', () => {
  test('large: a serif page title read as a header, then the actions and the account button, the subtitle under them', async () => {
    await render(
      <ScreenHeader
        variant="large"
        title="Explore"
        subtitle="Places, food and nights out"
        kicker="Tanzania"
        actions={<View testID="country-pill" />}
        testID="hdr"
      />,
    );
    const title = screen.getByRole('header', { name: 'Explore' });
    expect(title).toBe(screen.getByTestId('hdr-title'));
    expect(flat(title.props.style)).toMatchObject({ fontFamily: fonts.display, fontSize: typeScale.title.size });
    // One line that shrinks a little rather than breaking a long word.
    expect(title.props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });

    const subtitle = screen.getByTestId('hdr-subtitle');
    expect(subtitle).toHaveTextContent('Places, food and nights out');
    expect(flat(subtitle.props.style)).toMatchObject({ color: theme.colors.textMuted, fontSize: typeScale.body.size });
    expect(flat(screen.getByText('Tanzania').props.style)).toMatchObject({ color: theme.colors.highlightText, textTransform: 'uppercase' });

    // The account button is still there (same testID and name), after the screen's own actions.
    const account = screen.getByTestId('account-button');
    expect(account).toBe(screen.getByRole('button', { name: 'My Account' }));
    expect(at('"Tanzania"')).toBeLessThan(at('"hdr-title"'));
    expect(at('"hdr-title"')).toBeLessThan(at('"country-pill"'));
    expect(at('"country-pill"')).toBeLessThan(at('"account-button"'));
    expect(at('"account-button"')).toBeLessThan(at('"hdr-subtitle"'));
    expect(screen.queryByTestId('back-button')).toBeNull();

    await fireEvent.press(account);
    expect(mockRouter.push).toHaveBeenCalledWith('/me');
  });

  test('large: account={false} leaves the account button out', async () => {
    await render(<ScreenHeader variant="large" title="Impact" account={false} actions={<View testID="act" />} />);
    expect(screen.getByRole('header', { name: 'Impact' })).toBeOnTheScreen();
    expect(screen.getByTestId('act')).toBeOnTheScreen();
    expect(screen.queryByTestId('account-button')).toBeNull();
  });

  test('large with back: back, the actions and the account button share a bar above the title', async () => {
    await render(<ScreenHeader variant="large" title="Travel" back actions={<View testID="act" />} testID="hdr" />);
    expect(at('"back-button"')).toBeLessThan(at('"act"'));
    expect(at('"act"')).toBeLessThan(at('"account-button"'));
    expect(at('"account-button"')).toBeLessThan(at('"hdr-title"'));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  test('compact: a 56-point bar with back on the left, an 18-point semibold title read as a header, actions on the right', async () => {
    await render(<ScreenHeader variant="compact" title="Edit profile" back actions={<View testID="save" />} testID="bar" />);
    expect(flat(screen.getByTestId('bar').props.style)).toMatchObject({
      minHeight: layout.headerCompact,
      flexDirection: 'row',
      alignItems: 'center',
    });
    const title = screen.getByRole('header', { name: 'Edit profile' });
    expect(title).toBe(screen.getByTestId('bar-title'));
    expect(flat(title.props.style)).toMatchObject({ fontFamily: fonts.bodySemibold, fontSize: typeScale.heading.size });
    expect(title.props.numberOfLines).toBe(1);
    expect(at('"back-button"')).toBeLessThan(at('"bar-title"'));
    expect(at('"bar-title"')).toBeLessThan(at('"save"'));
    // No account button on a compact bar unless asked.
    expect(screen.queryByTestId('account-button')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  test('compact: with nowhere to go back to, back opens Explore; a function given as back runs instead', async () => {
    mockRouter.canGoBack.mockImplementation(() => false);
    const view = await render(<ScreenHeader variant="compact" title="Settings" back />);
    await fireEvent.press(screen.getByTestId('back-button'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
    expect(mockRouter.back).not.toHaveBeenCalled();

    const close = jest.fn();
    await view.rerender(<ScreenHeader variant="compact" title="Settings" back={close} />);
    await fireEvent.press(screen.getByTestId('back-button'));
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  test('compact: no back button unless asked, the account button when asked, a muted subtitle', async () => {
    await render(<ScreenHeader variant="compact" title="Weekend hikers" subtitle="Chat" account testID="c" />);
    expect(screen.queryByTestId('back-button')).toBeNull();
    expect(screen.getByTestId('account-button')).toBeOnTheScreen();
    expect(screen.getByTestId('c-subtitle')).toHaveTextContent('Chat');
    expect(flat(screen.getByTestId('c-subtitle').props.style).color).toBe(theme.colors.textMuted);
  });

  test('pads itself with the gutter of the screen it is on', async () => {
    await render(
      <GutterContext.Provider value={24}>
        <ScreenHeader variant="large" title="Chats" testID="lg" />
        <ScreenHeader variant="compact" title="Donate" testID="cp" />
      </GutterContext.Provider>,
    );
    expect(flat(screen.getByTestId('lg').props.style).paddingHorizontal).toBe(24);
    expect(flat(screen.getByTestId('cp').props.style).paddingHorizontal).toBe(24);
  });
});

describe('Screen', () => {
  test('old props: a padded ScrollView between the top and bottom safe areas that keeps taps while typing', async () => {
    setWidth(360);
    await render(
      <Screen>
        <RNText>Hello</RNText>
      </Screen>,
    );
    expect(screen.getByText('Hello')).toBeOnTheScreen();
    const [scroller] = scrollViews();
    expect(scroller.props.keyboardShouldPersistTaps).toBe('handled');
    expect(scroller.props.refreshControl).toBeUndefined();
    expect(scroller.props.bottomOffset).toBeUndefined();
    expect(flat(scroller.props.contentContainerStyle)).toMatchObject({ paddingHorizontal: 20, paddingVertical: 20, gap: 16, flexGrow: 1 });
    expect(safeArea().props.edges).toEqual({ top: 'additive', bottom: 'additive', left: 'off', right: 'off' });
    expect(flat(safeArea().props.style)).toMatchObject({ flex: 1, backgroundColor: theme.colors.background });
  });

  test('scroll={false} keeps the content still, with the same padding', async () => {
    setWidth(360);
    await render(
      <Screen scroll={false} testID="box">
        <RNText>Update the app</RNText>
      </Screen>,
    );
    expect(scrollViews()).toHaveLength(0);
    expect(flat(screen.getByTestId('box').props.style)).toMatchObject({ flex: 1, paddingHorizontal: 20, paddingVertical: 20, gap: 16 });
  });

  test('keyboard: a form scrolls the focused field 24 points clear of the keyboard on phones', async () => {
    await render(
      <Screen keyboard testID="form">
        <TextInput accessibilityLabel="Email" />
      </Screen>,
    );
    const form = screen.getByTestId('form');
    expect(form.props.bottomOffset).toBe(24);
    expect(form.props.keyboardShouldPersistTaps).toBe('handled');
    expect(screen.getByLabelText('Email')).toBeOnTheScreen();
  });

  test('keyboard on the web: a plain ScrollView (the browser scrolls fields into view)', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    await render(
      <Screen keyboard testID="form">
        <TextInput accessibilityLabel="Email" />
      </Screen>,
    );
    expect(screen.getByTestId('form').props.bottomOffset).toBeUndefined();
    expect(screen.getByTestId('form').props.keyboardShouldPersistTaps).toBe('handled');
  });

  test('keyboard on a still screen keeps the keyboard-avoiding box it had', async () => {
    await render(
      <Screen scroll={false} keyboard testID="box">
        <TextInput accessibilityLabel="Code" />
      </Screen>,
    );
    const avoiding = screen.container.queryAll((n) => n.props.behavior === 'padding');
    expect(avoiding).toHaveLength(1);
    expect(within(avoiding[0]).getByTestId('box')).toBeOnTheScreen();
  });

  test('tabRoot pads only the top (the tab bar sits below); an edges list given still wins', async () => {
    const view = await render(
      <Screen tabRoot>
        <RNText>Explore</RNText>
      </Screen>,
    );
    expect(safeArea().props.edges).toEqual({ top: 'additive', bottom: 'off', left: 'off', right: 'off' });
    await view.rerender(
      <Screen tabRoot edges={['bottom']}>
        <RNText>Explore</RNText>
      </Screen>,
    );
    expect(safeArea().props.edges).toEqual({ top: 'off', bottom: 'additive', left: 'off', right: 'off' });
  });

  test('gives everything inside it, the header too, the gutter: 20 on phones, 24 from 600 wide, or the one asked for', async () => {
    setWidth(360);
    const view = await render(
      <Screen header={<GutterProbe testID="header-gutter" />} testID="s">
        <GutterProbe testID="gutter" />
      </Screen>,
    );
    expect(screen.getByTestId('gutter')).toHaveTextContent('20');
    expect(screen.getByTestId('header-gutter')).toHaveTextContent('20');

    await act(async () => {
      setWidth(768);
    });
    expect(screen.getByTestId('gutter')).toHaveTextContent('24');
    expect(screen.getByTestId('header-gutter')).toHaveTextContent('24');
    expect(flat(screen.getByTestId('s').props.contentContainerStyle).paddingHorizontal).toBe(24);

    await view.rerender(
      <Screen gutter={16} testID="s">
        <GutterProbe testID="gutter" />
      </Screen>,
    );
    expect(screen.getByTestId('gutter')).toHaveTextContent('16');
    expect(flat(screen.getByTestId('s').props.contentContainerStyle).paddingHorizontal).toBe(16);
  });

  test('pull to refresh: an ivory spinner on the ScrollView, wired to the refresh it is given', async () => {
    let finish: () => void = () => undefined;
    const load = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    function Feed() {
      return (
        <Screen refresh={usePullRefresh(load)} testID="feed">
          <RNText>Feed</RNText>
        </Screen>
      );
    }
    await render(<Feed />);
    const control = () => screen.getByTestId('feed').props.refreshControl;
    expect(control().props).toMatchObject({
      refreshing: false,
      tintColor: theme.colors.primary,
      colors: [theme.colors.primary],
      progressBackgroundColor: theme.colors.surfaceRaised,
    });

    await act(async () => {
      control().props.onRefresh();
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(control().props.refreshing).toBe(true);
    await act(async () => {
      finish();
    });
    expect(control().props.refreshing).toBe(false);
  });

  test('refresh is left off a still screen; a list takes useRefreshControl and pads itself', async () => {
    setWidth(360);
    const refresh: ScreenRefresh = { refreshing: false, onRefresh: jest.fn() };
    const view = await render(
      <Screen scroll={false} refresh={refresh} testID="box">
        <RNText>Still</RNText>
      </Screen>,
    );
    expect(screen.getByTestId('box').props.refreshControl).toBeUndefined();
    expect(screen.container.queryAll((n) => n.props.refreshControl !== undefined)).toHaveLength(0);

    function Places() {
      const gutter = useGutter();
      return (
        <FlatList
          testID="places"
          data={['Arusha', 'Moshi']}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <RNText>{item}</RNText>}
          refreshControl={useRefreshControl(refresh)}
          contentContainerStyle={{ paddingHorizontal: gutter }}
        />
      );
    }
    await view.rerender(
      <Screen variant="list" refresh={refresh} testID="box">
        <Places />
      </Screen>,
    );
    const box = flat(screen.getByTestId('box').props.style);
    expect(box.flex).toBe(1);
    expect(box.paddingHorizontal).toBeUndefined();
    expect(box.paddingVertical).toBeUndefined();
    // The list is the only thing that scrolls, and it has the spinner.
    expect(scrollViews()).toHaveLength(1);
    const list = screen.getByTestId('places');
    expect(flat(list.props.contentContainerStyle).paddingHorizontal).toBe(20);
    expect(list.props.refreshControl.props).toMatchObject({ refreshing: false, tintColor: theme.colors.primary });
    list.props.refreshControl.props.onRefresh();
    expect(refresh.onRefresh).toHaveBeenCalledTimes(1);

    const { result } = await renderHook(() => useRefreshControl(undefined));
    expect(result.current).toBeUndefined();
  });

  test('the offline note stays at the very top, then the fixed header, then the content', async () => {
    goOffline();
    await render(
      <Screen header={<ScreenHeader variant="compact" title="Nearby" testID="hdr" />} testID="body">
        <RNText>Content</RNText>
      </Screen>,
    );
    expect(screen.getByText("You're offline. Showing what was saved on this phone.")).toBeOnTheScreen();
    expect(screen.container.queryAll((n) => n.props.accessibilityRole === 'alert')).toHaveLength(1);
    expect(at("You're offline")).toBeLessThan(at('"hdr"'));
    expect(at('"hdr"')).toBeLessThan(at('"body"'));
    // The header does not scroll away with the content.
    expect(within(screen.getByTestId('body')).queryByTestId('hdr')).toBeNull();
    expect(screen.getByRole('header', { name: 'Nearby' })).toBeOnTheScreen();
  });

  test('wide screens: the header and content share a centred column, 720 plus its gutters; maxWidth={null} lifts it', async () => {
    setWidth(1200);
    const view = await render(
      <Screen header={<View testID="head" />} testID="wide">
        <RNText>Wide</RNText>
      </Screen>,
    );
    const column = { width: '100%', maxWidth: layout.maxContent + 2 * layout.gutterWide, alignSelf: 'center' };
    expect(flat(screen.getByTestId('wide').props.contentContainerStyle)).toMatchObject({ ...column, paddingHorizontal: layout.gutterWide });
    const headerBox = screen.container.queryAll((n) => flat(n.props.style).maxWidth === column.maxWidth);
    expect(headerBox).toHaveLength(1);
    expect(within(headerBox[0]).getByTestId('head')).toBeOnTheScreen();
    expect(flat(headerBox[0].props.style)).toMatchObject(column);

    await view.rerender(
      <Screen maxWidth={null} testID="wide">
        <RNText>Wide</RNText>
      </Screen>,
    );
    const full = flat(screen.getByTestId('wide').props.contentContainerStyle);
    expect(full.maxWidth).toBeUndefined();
    expect(full.alignSelf).toBeUndefined();
  });
});

describe('AnimatedCounter', () => {
  test('shows the number it is given at once, in tabular stat digits, and does not count on the first render', async () => {
    jest.useFakeTimers();
    await render(<AnimatedCounter value={83} testID="n" />);
    const n = screen.getByTestId('n');
    expect(n).toHaveTextContent('83');
    expect(n.props.accessibilityLabel).toBe('83');
    expect(flat(n.props.style)).toMatchObject({ fontSize: typeScale.stat.size, fontVariant: ['tabular-nums'] });
    expect(new Set(await frames(40))).toEqual(new Set(['83']));
  });

  test('a new value counts up through whole numbers and ends on exactly that number; screen readers hear only the final value', async () => {
    jest.useFakeTimers();
    const view = await render(<AnimatedCounter value={8} testID="n" />);
    await view.rerender(<AnimatedCounter value={80} testID="n" />);
    const seen: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      await later(16);
      seen.push(Number(shown()));
      expect(screen.getByTestId('n').props.accessibilityLabel).toBe('80');
    }
    expect(seen.some((x) => x > 8 && x < 80)).toBe(true);
    expect(seen.every(Number.isInteger)).toBe(true);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(80);
    expect(shown()).toBe('80');
  });

  test('duration sets how long the count takes (the motion token, motion.duration.counter, unless told)', async () => {
    jest.useFakeTimers();
    const quick = await render(<AnimatedCounter value={10} duration={200} testID="n" />);
    await quick.rerender(<AnimatedCounter value={1000} duration={200} testID="n" />);
    await later(260);
    expect(shown()).toBe('1000');
    await quick.unmount();

    // One source of truth: the counter follows the token the rest of the motion system uses.
    const token = motion.duration.counter;
    const usual = await render(<AnimatedCounter value={10} testID="n" />);
    await usual.rerender(<AnimatedCounter value={1000} testID="n" />);
    await later(token / 2);
    expect(Number(shown())).toBeLessThan(1000);
    await later(token / 2 + 40);
    expect(shown()).toBe('1000');
  });

  test('a change while counting heads for the newest value and ends on it', async () => {
    jest.useFakeTimers();
    const view = await render(<AnimatedCounter value={8} testID="n" />);
    await view.rerender(<AnimatedCounter value={80} testID="n" />);
    await later(160);
    await view.rerender(<AnimatedCounter value={20} testID="n" />);
    await later(800);
    expect(shown()).toBe('20');
    expect(screen.getByTestId('n').props.accessibilityLabel).toBe('20');
  });

  test('with reduced motion a new value appears at once', async () => {
    jest.useFakeTimers();
    reduceMotion();
    const view = await render(<AnimatedCounter value={8} testID="n" />);
    await view.rerender(<AnimatedCounter value={80} testID="n" />);
    expect(shown()).toBe('80');
    expect(screen.getByTestId('n').props.accessibilityLabel).toBe('80');
    expect(new Set(await frames(10))).toEqual(new Set(['80']));
  });

  test('shows exactly the number given: its decimals, a prefix and suffix, or the caller’s own format', async () => {
    await render(
      <>
        <AnimatedCounter value={4.6} variant="heading" testID="rating" />
        <AnimatedCounter value={12500} prefix="TZS " format={(n) => Math.round(n).toLocaleString('en-US')} testID="price" />
        <AnimatedCounter value={75} suffix="%" variant="body" accessibilityLabel="75 percent" testID="share" />
      </>,
    );
    expect(shown('rating')).toBe('4.6');
    expect(flat(screen.getByTestId('rating').props.style).fontSize).toBe(typeScale.heading.size);
    expect(shown('price')).toBe('TZS 12,500');
    expect(screen.getByTestId('price').props.accessibilityLabel).toBe('TZS 12,500');
    expect(shown('share')).toBe('75%');
    expect(screen.getByTestId('share').props.accessibilityLabel).toBe('75 percent');
    expect(flat(screen.getByTestId('share').props.style).fontSize).toBe(typeScale.body.size);
  });

  test('counts in the decimals of the new value and never shows -0 on the way through zero', async () => {
    jest.useFakeTimers();
    const view = await render(<AnimatedCounter value={4.6} testID="n" />);
    await view.rerender(<AnimatedCounter value={4.9} testID="n" />);
    const tenths = await frames(45);
    expect(tenths.every((s) => /^4\.\d$/.test(s))).toBe(true);
    expect(tenths.at(-1)).toBe('4.9');

    await view.rerender(<AnimatedCounter value={-3} testID="n" />);
    await view.rerender(<AnimatedCounter value={3} testID="n" />);
    const through = await frames(45);
    expect(through).not.toContain('-0');
    expect(through.at(-1)).toBe('3');
  });

  test('stops counting when it leaves the screen', async () => {
    jest.useFakeTimers();
    const errors = jest.spyOn(console, 'error');
    const view = await render(<AnimatedCounter value={1} testID="n" />);
    await view.rerender(<AnimatedCounter value={500} testID="n" />);
    await later(100);
    await view.unmount();
    await later(1000);
    expect(errors).not.toHaveBeenCalled();
  });

  test('decimalsOf: the decimals a number is written with', () => {
    expect(decimalsOf(80)).toBe(0);
    expect(decimalsOf(4.6)).toBe(1);
    expect(decimalsOf(-12.75)).toBe(2);
    expect(decimalsOf(1.5e-7)).toBe(8);
    expect(decimalsOf(2e21)).toBe(0);
    expect(decimalsOf(Number.NaN)).toBe(0);
  });
});

describe('SectionHeader', () => {
  test('a section title read as a header, and a gold "See all" with a chevron that runs the action', async () => {
    const drawings = REGISTRY as unknown as Record<string, unknown>;
    const real = drawings['chevron-right'];
    const chevrons: Array<{ color?: string; size?: number }> = [];
    drawings['chevron-right'] = (props: { color?: string; size?: number }) => {
      chevrons.push(props);
      return null;
    };
    const onPress = jest.fn();
    try {
      await render(<SectionHeader title="Featured activities" action={{ label: 'See all', onPress }} testID="featured" />);
    } finally {
      drawings['chevron-right'] = real;
    }
    const title = screen.getByRole('header', { name: 'Featured activities' });
    expect(title).toBe(screen.getByTestId('featured-title'));
    expect(flat(title.props.style)).toMatchObject({ fontFamily: fonts.bodySemibold, fontSize: typeScale.section.size });

    const link = screen.getByRole('button', { name: 'See all, Featured activities' });
    expect(link).toBe(screen.getByTestId('featured-action'));
    expect(flat(screen.getByText('See all').props.style)).toMatchObject({ color: theme.colors.highlightText, fontSize: typeScale.label.size });
    expect(chevrons.at(-1)).toMatchObject({ color: theme.colors.highlightText, size: layout.icon.sm });
    // 44 points high, and hitSlop takes it to the 48-point touch target.
    expect(link.props.hitSlop).toBe(2);

    await fireEvent.press(link);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('no link without an action; a short muted note when one is given', async () => {
    await render(<SectionHeader title="All places" meta="83 places · All countries" />);
    expect(screen.getByRole('header', { name: 'All places' })).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
    expect(flat(screen.getByText('83 places · All countries').props.style)).toMatchObject({ color: theme.colors.textMuted });
  });

  test('the link can be named differently for screen readers', async () => {
    const onPress = jest.fn();
    await render(<SectionHeader title="Trips" action={{ label: 'See all', onPress, accessibilityLabel: 'See all trips' }} />);
    await fireEvent.press(screen.getByRole('button', { name: 'See all trips' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
