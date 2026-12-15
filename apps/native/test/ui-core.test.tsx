/* The design system's core: icons, the pressable that gives under the finger, the one dark theme, the type scale. */
import { brand, fonts, horizon, layout, motion as motionTokens, themes, type } from '@enhakkore/design-tokens';
import { act, fireEvent, isHiddenFromAccessibility, render, renderHook, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import type { ReactElement, ReactNode } from 'react';
import { AccessibilityInfo, Appearance, Platform, Text as RNText, useColorScheme } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { impactLight, selection, success, warning } from '../src/ui/haptics';
import { ICON_NAMES, Icon } from '../src/ui/Icon';
import { REGISTRY } from '../src/ui/icons/registry';
import { WhatsAppIcon } from '../src/ui/icons/WhatsAppIcon';
import { GutterContext, gutterFor, useGutter } from '../src/ui/layout';
import * as motionModule from '../src/ui/motion';
import { spring, timing } from '../src/ui/motion';
import { PressableScale } from '../src/ui/PressableScale';
import { Text } from '../src/ui/Text';
import { buildTheme, ThemeProvider, useTheme } from '../src/ui/theme';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/**
 * Reanimated's own matcher, added by setUpTests() in test/setup.ts. The package's
 * typings (its web build) leave it out, so it is typed here.
 */
const expectAnimated = (element: unknown) =>
  expect(element) as unknown as { toHaveAnimatedStyle(style: Record<string, unknown>, config?: { shouldMatchAllProps?: boolean }): void };

/** What the Icon hands to the drawing it picks from the registry. */
type GlyphSeen = { size?: number; color?: string; strokeWidth?: number; fill?: string };

describe('Icon', () => {
  test('every name in the set has a drawing, and each one renders', async () => {
    for (const name of ICON_NAMES) expect(['function', 'object']).toContain(typeof REGISTRY[name]);
    await render(
      <>
        {ICON_NAMES.map((name) => (
          <Icon key={name} name={name} testID={`icon-${name}`} />
        ))}
      </>,
    );
    expect(screen.getAllByTestId(/^icon-/, { includeHiddenElements: true })).toHaveLength(ICON_NAMES.length);
  });

  test('defaults: 20 points, stroke 1.75, the theme text colour, outline only', async () => {
    const seen: GlyphSeen[] = [];
    const drawings = REGISTRY as unknown as Record<string, unknown>;
    const real = drawings.star;
    drawings.star = (props: GlyphSeen) => {
      seen.push(props);
      return null;
    };
    try {
      await render(
        <>
          <Icon name="star" testID="plain" />
          <Icon name="star" size={layout.icon.lg} color={themes.dark.gold} strokeWidth={layout.icon.strokeActive} filled />
        </>,
      );
    } finally {
      drawings.star = real;
    }
    expect(seen[0]).toEqual({ size: 20, color: themes.dark.text, strokeWidth: 1.75, fill: 'none' });
    expect(seen[1]).toEqual({ size: layout.icon.lg, color: themes.dark.gold, strokeWidth: layout.icon.strokeActive, fill: themes.dark.gold });
    expect(screen.getByTestId('plain', { includeHiddenElements: true })).toHaveStyle({ width: 20, height: 20 });
  });

  test('filled draws the shape solid (a saved heart)', async () => {
    const outline = await render(<Icon name="heart" color={themes.dark.gold} />);
    const outlineTree = JSON.stringify(outline.toJSON());
    await outline.unmount();
    const solid = await render(<Icon name="heart" color={themes.dark.gold} filled />);
    expect(JSON.stringify(solid.toJSON())).not.toEqual(outlineTree);
  });

  test('without a label it is hidden from screen readers', async () => {
    await render(<Icon name="chevron-right" testID="decor" />);
    expect(screen.queryByTestId('decor')).toBeNull();
    expect(isHiddenFromAccessibility(screen.getByTestId('decor', { includeHiddenElements: true }))).toBe(true);
  });

  test('with a label it is an image screen readers announce', async () => {
    await render(<Icon name="badge-check" accessibilityLabel="Verified" />);
    expect(screen.getByRole('image', { name: 'Verified' })).toBeOnTheScreen();
  });
});

// Renders the real Lucide SVG through the CommonJS build that jest.config.js
// maps lucide-react-native/icons/* to.
describe('Icon draws Lucide', () => {
  const tree = async (element: ReactElement) => {
    const view = await render(element);
    const json = JSON.stringify(view.toJSON());
    await view.unmount();
    return json;
  };

  test('the real Lucide heart, as react-native-svg paths', async () => {
    const json = await tree(<Icon name="heart" />);
    expect(json).toMatch(/RNSVG/);
    expect(json).toContain('M2 9.5a5.5 5.5 0 0 1 9.591-3.676');
  });

  test('stroke width and fill reach the drawing', async () => {
    const plain = await tree(<Icon name="heart" color={themes.dark.gold} />);
    const bolder = await tree(<Icon name="heart" color={themes.dark.gold} strokeWidth={layout.icon.strokeActive} />);
    const solid = await tree(<Icon name="heart" color={themes.dark.gold} filled />);
    expect(bolder).not.toEqual(plain);
    expect(solid).not.toEqual(plain);
  });

  test('every registry entry is a Lucide component', () => {
    for (const name of ICON_NAMES) expect(REGISTRY[name]).toHaveProperty('$$typeof');
  });
});

describe('WhatsAppIcon', () => {
  test('draws the mark at 20 points, hidden from screen readers next to the word', async () => {
    await render(<WhatsAppIcon testID="wa" />);
    const mark = screen.getByTestId('wa', { includeHiddenElements: true });
    expect(isHiddenFromAccessibility(mark)).toBe(true);
    expect(mark).toHaveStyle({ width: 20, height: 20 });
    expect(JSON.stringify(screen.toJSON())).toMatch(/"d":"M12 2\.2A9\.8/);
  });

  test('labelled when it stands alone; size and colour can change', async () => {
    const green = await render(<WhatsAppIcon />);
    const greenTree = JSON.stringify(green.toJSON());
    await green.unmount();
    await render(<WhatsAppIcon accessibilityLabel="WhatsApp" size={24} color={themes.dark.text} />);
    expect(screen.getByRole('image', { name: 'WhatsApp' })).toHaveStyle({ width: 24, height: 24 });
    expect(JSON.stringify(screen.toJSON())).not.toEqual(greenTree);
    expect(brand.whatsapp).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe('PressableScale', () => {
  const press = (props: Partial<React.ComponentProps<typeof PressableScale>> = {}) => (
    <PressableScale testID="join" accessibilityLabel="Join the trip" onPress={jest.fn()} {...props}>
      <RNText>Join</RNText>
    </PressableScale>
  );

  test('a button that keeps its testID and label and calls onPress, with no haptic by default', async () => {
    const onPress = jest.fn();
    await render(press({ onPress }));
    const button = screen.getByRole('button', { name: 'Join the trip' });
    expect(button).toBe(screen.getByTestId('join'));
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
  });

  test('another role can be given', async () => {
    await render(press({ accessibilityRole: 'link' }));
    expect(screen.getByRole('link', { name: 'Join the trip' })).toBeOnTheScreen();
  });

  test('disabled: announced as disabled and does nothing', async () => {
    const onPress = jest.fn();
    await render(press({ onPress, disabled: true }));
    const button = screen.getByTestId('join');
    expect(button).toBeDisabled();
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  test('haptic taps back when the press lands', async () => {
    await render(press({ haptic: 'selection' }));
    await fireEvent.press(screen.getByTestId('join'));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  test('gives under the finger and springs back; the touch area never moves', async () => {
    jest.useFakeTimers();
    await render(press({ containerStyle: { alignSelf: 'flex-start' } }));
    const button = screen.getByTestId('join');
    const box = screen.getByText('Join').parent!;
    expect(button).toHaveStyle({ alignSelf: 'flex-start' });
    expectAnimated(box).toHaveAnimatedStyle({ opacity: 1, transform: [{ scale: 1 }] });

    await fireEvent(button, 'pressIn');
    await act(async () => {
      jest.advanceTimersByTime(motionTokens.duration.pressIn + 100);
    });
    expectAnimated(box).toHaveAnimatedStyle({ opacity: 1, transform: [{ scale: motionTokens.scale.press }] });

    await fireEvent(button, 'pressOut');
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expectAnimated(box).toHaveAnimatedStyle({ opacity: 1, transform: [{ scale: 1 }] });
  });

  test('when the phone asks for less motion it only dims, never scales', async () => {
    jest.useFakeTimers();
    jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    await render(press());
    const button = screen.getByTestId('join');
    const box = screen.getByText('Join').parent!;

    await fireEvent(button, 'pressIn');
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expectAnimated(box).toHaveAnimatedStyle({ opacity: 0.7, transform: [{ scale: 1 }] });

    await fireEvent(button, 'pressOut');
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expectAnimated(box).toHaveAnimatedStyle({ opacity: 1, transform: [{ scale: 1 }] });
  });
});

describe('one dark theme', () => {
  test('dark even when the phone is set to light, with or without the old override', async () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    const seen: Array<{ scheme: string | null | undefined; name: string; background: string }> = [];
    function Probe() {
      const t = useTheme();
      seen.push({ scheme: useColorScheme(), name: t.name, background: t.colors.background });
      return null;
    }
    await render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await render(
      <ThemeProvider override="light">
        <Probe />
      </ThemeProvider>,
    );
    await render(<Probe />);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    for (const s of seen) expect(s).toEqual({ scheme: 'light', name: 'dark', background: horizon.obsidian });
  });

  test('buildTheme gives the same dark theme for any name', () => {
    expect(buildTheme('light')).toEqual(buildTheme('dark'));
    expect(buildTheme('light').colors).toBe(themes.dark);
    expect(themes.light).toBe(themes.dark);
  });
});

describe('Text', () => {
  test.each([
    ['display', fonts.display, type.display],
    ['title', fonts.display, type.title],
    ['section', fonts.bodySemibold, type.section],
    ['heading', fonts.bodySemibold, type.heading],
    ['body', fonts.body, type.body],
    ['label', fonts.bodyMedium, type.label],
    ['caption', fonts.body, type.caption],
    ['micro', fonts.bodyMedium, type.micro],
    ['stat', fonts.bodySemibold, type.stat],
  ] as const)('%s: its own font, size and line height, never below 12', async (variant, family, scale) => {
    await render(<Text variant={variant}>Arusha</Text>);
    expect(screen.getByText('Arusha')).toHaveStyle({ fontFamily: family, fontSize: scale.size, lineHeight: scale.lineHeight, color: themes.dark.text });
    expect(scale.size).toBeGreaterThanOrEqual(12);
  });

  test('stat has digits of equal width; tabular adds them anywhere and can turn them off', async () => {
    await render(
      <>
        <Text variant="stat">128</Text>
        <Text tabular>42</Text>
        <Text variant="stat" tabular={false}>
          7
        </Text>
        <Text>9</Text>
      </>,
    );
    expect(screen.getByText('128')).toHaveStyle({ fontVariant: ['tabular-nums'] });
    expect(screen.getByText('42')).toHaveStyle({ fontVariant: ['tabular-nums'] });
    expect(screen.getByText('7')).not.toHaveStyle({ fontVariant: ['tabular-nums'] });
    expect(screen.getByText('9')).not.toHaveStyle({ fontVariant: ['tabular-nums'] });
  });

  test('weight can make a variant heavier, never lighter; the serif ignores it', async () => {
    await render(
      <>
        <Text weight="bold">a</Text>
        <Text variant="section" weight="regular">
          b
        </Text>
        <Text variant="title" weight="bold">
          c
        </Text>
      </>,
    );
    expect(screen.getByText('a')).toHaveStyle({ fontFamily: fonts.bodyBold });
    expect(screen.getByText('b')).toHaveStyle({ fontFamily: fonts.bodySemibold });
    expect(screen.getByText('c')).toHaveStyle({ fontFamily: fonts.display });
  });

  test('tones come from the theme; the phone text size can grow it up to 1.6 times', async () => {
    await render(
      <>
        <Text tone="gold">g</Text>
        <Text tone="muted">m</Text>
        <Text tone="onGold">o</Text>
        <Text tone="onImage">i</Text>
      </>,
    );
    expect(screen.getByText('g')).toHaveStyle({ color: themes.dark.gold });
    expect(screen.getByText('m')).toHaveStyle({ color: themes.dark.textMuted });
    expect(screen.getByText('o')).toHaveStyle({ color: themes.dark.onGold });
    expect(screen.getByText('i')).toHaveStyle({ color: themes.dark.onImage });
    expect(screen.getByText('g')).toHaveProp('maxFontSizeMultiplier', 1.6);
  });
});

describe('haptics', () => {
  test('each one asks the phone for its effect', () => {
    selection();
    impactLight();
    success();
    warning();
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Warning);
  });

  test('never throw, even on a phone without haptics', async () => {
    jest.mocked(Haptics.selectionAsync).mockImplementationOnce(() => {
      throw new Error('no haptics here');
    });
    jest.mocked(Haptics.impactAsync).mockImplementationOnce(() => Promise.reject(new Error('refused')));
    expect(() => {
      selection();
      impactLight();
    }).not.toThrow();
    await Promise.resolve();
  });

  test('do nothing on the web', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    selection();
    success();
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });

  test('lightTap still works for the screens that use it', () => {
    motionModule.lightTap();
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });
});

describe('motion', () => {
  test('every timing and spring follows the phone reduce-motion setting', () => {
    for (const config of [...Object.values(timing), ...Object.values(spring)]) expect(config.reduceMotion).toBe(ReduceMotion.System);
  });

  test('durations stay inside the agreed ranges', () => {
    const within = (ms: number | undefined, low: number, high: number) => {
      expect(ms).toBeGreaterThanOrEqual(low);
      expect(ms).toBeLessThanOrEqual(high);
    };
    within(timing.pressIn.duration, 120, 180);
    within(timing.micro.duration, 120, 180);
    within(timing.exit.duration, 120, 180);
    within(timing.press.duration, 160, 220);
    within(timing.card.duration, 160, 220);
    within(timing.page.duration, 220, 320);
    within(timing.modal.duration, 250, 350);
    within(timing.counter.duration, 220, 320);
  });

  test('useReducedMotion follows the setting when it changes while the app is open', async () => {
    let phone = false;
    const listeners: Array<(reduce: boolean) => void> = [];
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(async () => phone);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, handler: (reduce: boolean) => void) => {
      if (event === 'reduceMotionChanged') listeners.push(handler);
      return { remove: jest.fn() };
    }) as never);
    const tell = (reduce: boolean) => {
      phone = reduce;
      listeners.forEach((listener) => listener(reduce));
    };

    const open = await renderHook(() => motionModule.useReducedMotion());
    expect(open.result.current).toBe(false);
    await act(async () => tell(true));
    expect(open.result.current).toBe(true);

    // A screen opened after the change has reduced motion from its very first frame.
    const firstFrames: boolean[] = [];
    const later = await renderHook(() => {
      const reduce = motionModule.useReducedMotion();
      firstFrames.push(reduce);
      return reduce;
    });
    expect(firstFrames[0]).toBe(true);
    expect(later.result.current).toBe(true);

    await act(async () => tell(false));
    expect(open.result.current).toBe(false);
    expect(later.result.current).toBe(false);
  });

  test('useReducedMotion asks the phone once, in case the setting changed while nothing listened', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const { result } = await renderHook(() => motionModule.useReducedMotion());
    expect(result.current).toBe(true);
    // Back to the normal setting so later tests start with motion on.
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    await renderHook(() => motionModule.useReducedMotion());
  });
});

describe('gutter', () => {
  test('20 on phones, 24 from 600 wide', () => {
    expect(gutterFor(360)).toBe(layout.gutter);
    expect(gutterFor(599)).toBe(20);
    expect(gutterFor(600)).toBe(layout.gutterWide);
    expect(layout.gutterWide).toBe(24);
  });

  test('useGutter reads the screen it sits in', async () => {
    const outside = await renderHook(() => useGutter());
    expect(outside.result.current).toBe(layout.gutter);
    const wide = ({ children }: { children: ReactNode }) => <GutterContext.Provider value={layout.gutterWide}>{children}</GutterContext.Provider>;
    const inside = await renderHook(() => useGutter(), { wrapper: wide });
    expect(inside.result.current).toBe(layout.gutterWide);
  });
});
