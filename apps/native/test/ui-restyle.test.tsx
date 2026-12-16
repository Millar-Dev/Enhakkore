/*
 * Stage 2 restyle: the primitives every screen already uses, now in Midnight Horizon, with
 * their props, testIDs and labels unchanged. Button, Card, TextField, Banner, the account
 * and back buttons, the logo, the crash screen and the report sheet.
 */
import { fonts, horizon, layout, motion as motionTokens, radius } from '@enhakkore/design-tokens';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createRef, type ComponentProps } from 'react';
import { Text as RNText, StyleSheet } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { initI18n } from '@/core/i18n';
import * as onlineModule from '@/core/net/useOnline';
import { signOutOnThisPhone } from '@/core/session/SessionProvider';
import en from '../src/core/i18n/locales/en.json';
import { AccountButton, BackButton } from '../src/ui/AccountButton';
import { Banner, bannerColors, OfflineBanner } from '../src/ui/Banner';
import { Button, buttonLook } from '../src/ui/Button';
import { Card, cardLook } from '../src/ui/Card';
import { CrashScreen } from '../src/ui/CrashScreen';
import { REGISTRY } from '../src/ui/icons/registry';
import { Logo } from '../src/ui/Logo';
import * as motionModule from '../src/ui/motion';
import { ReportSheet } from '../src/ui/ReportSheet';
import { TextField, type TextFieldHandle } from '../src/ui/TextField';
import { buildTheme } from '../src/ui/theme';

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

// The crash screen's "Sign out and start again" clears this phone; here it only records the call.
jest.mock('@/core/session/SessionProvider', () => ({ signOutOnThisPhone: jest.fn(async () => undefined) }));

const t = buildTheme();
const c = t.colors;
const hidden = { includeHiddenElements: true } as const;

/** Icon drawings swapped for a recorder by spyGlyph, put back after each test. */
const restoreGlyphs: Array<() => void> = [];

beforeAll(() => initI18n('en'));
beforeEach(() => {
  jest.clearAllMocks();
  mockRouter.canGoBack.mockImplementation(() => true);
});
afterEach(() => {
  while (restoreGlyphs.length) restoreGlyphs.pop()!();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** Reanimated's style reader (added by setUpTests in test/setup.ts; missing from its typings). */
type Drawn = { opacity?: number; transform?: Array<{ scale?: number; translateY?: number }> };
const animated = (element: unknown) => (getAnimatedStyle as unknown as (el: unknown) => Drawn)(element);
const flat = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
const later = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const reduceMotion = () => jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
/** A drawn host element, as the queries return it. */
type Host = ReturnType<typeof screen.getByTestId>;
/** The box that moves inside a PressableScale (its touch area keeps the testID). */
const boxOf = (testID: string) => screen.getByTestId(testID).children[0] as Host;
/** Host elements of one kind, such as 'ActivityIndicator' or 'RCTScrollView'. */
const hostsOf = (kind: string) => screen.container.queryAll((n) => n.type === kind);

/** What Icon hands the drawing it picks from the registry. */
type GlyphSeen = { size?: number; color?: string; strokeWidth?: number; fill?: string };
/** Records every time an icon is drawn, with the size, colour and stroke it was given. */
function spyGlyph(name: string): GlyphSeen[] {
  const drawings = REGISTRY as unknown as Record<string, unknown>;
  const real = drawings[name];
  const seen: GlyphSeen[] = [];
  drawings[name] = (props: GlyphSeen) => {
    seen.push(props);
    return null;
  };
  restoreGlyphs.push(() => {
    drawings[name] = real;
  });
  return seen;
}

describe('Button', () => {
  test('primary: champagne gold with an obsidian label, 16-point corners, 48 tall and as wide as its container', async () => {
    const onPress = jest.fn();
    await render(<Button label="Donate" onPress={onPress} testID="donate" />);
    const button = screen.getByRole('button', { name: 'Donate' });
    expect(button).toBe(screen.getByTestId('donate'));
    expect(button).toHaveStyle({ alignSelf: 'stretch' });
    expect(button.props.hitSlop).toBeUndefined();
    expect(boxOf('donate')).toHaveStyle({
      backgroundColor: horizon.gold,
      borderColor: horizon.gold,
      borderWidth: 1,
      borderRadius: 16,
      minHeight: 48,
      paddingHorizontal: 24,
    });
    expect(screen.getByText('Donate')).toHaveStyle({ color: horizon.obsidian, fontSize: 15, lineHeight: 22, fontFamily: fonts.bodySemibold });

    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    // The main action taps back lightly.
    expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });

  test('pressing turns primary a deeper gold until it is released', async () => {
    await render(<Button label="Donate" onPress={jest.fn()} testID="donate" />);
    await fireEvent(screen.getByTestId('donate'), 'pressIn');
    expect(boxOf('donate')).toHaveStyle({ backgroundColor: c.goldPressed, borderColor: c.goldPressed });
    await fireEvent(screen.getByTestId('donate'), 'pressOut');
    expect(boxOf('donate')).toHaveStyle({ backgroundColor: c.gold });
  });

  test('gives under the finger (0.97) and springs back, through PressableScale', async () => {
    jest.useFakeTimers();
    await render(<Button label="Donate" onPress={jest.fn()} testID="donate" />);
    const button = screen.getByTestId('donate');
    await fireEvent(button, 'pressIn');
    await later(motionTokens.duration.pressIn + 100);
    expect(animated(boxOf('donate')).transform?.[0]?.scale).toBeCloseTo(motionTokens.scale.press, 3);
    await fireEvent(button, 'pressOut');
    await later(1000);
    expect(animated(boxOf('donate')).transform?.[0]?.scale).toBeCloseTo(1, 3);
  });

  test('outline: a 1.5-point gold border with gold words, softly filled while pressed, and no haptic', async () => {
    await render(<Button label="Get involved" variant="outline" onPress={jest.fn()} testID="involved" />);
    expect(boxOf('involved')).toHaveStyle({ backgroundColor: 'transparent', borderColor: c.gold, borderWidth: 1.5 });
    expect(screen.getByText('Get involved')).toHaveStyle({ color: c.gold });
    await fireEvent(screen.getByTestId('involved'), 'pressIn');
    expect(boxOf('involved')).toHaveStyle({ backgroundColor: c.goldSoft, borderColor: c.gold });
    await fireEvent(screen.getByTestId('involved'), 'pressOut');
    await fireEvent.press(screen.getByTestId('involved'));
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
  });

  test('the look of every variant names the Midnight Horizon colours', () => {
    expect(buttonLook(t, 'primary')).toEqual({ fill: horizon.gold, ink: horizon.obsidian, border: horizon.gold, borderWidth: 1 });
    expect(buttonLook(t, 'primary', { pressed: true })).toEqual({ fill: horizon.goldPressed, ink: horizon.obsidian, border: horizon.goldPressed, borderWidth: 1 });
    expect(buttonLook(t, 'secondary')).toEqual({ fill: horizon.slate, ink: horizon.ivory, border: horizon.borderControl, borderWidth: 1 });
    expect(buttonLook(t, 'outline')).toEqual({ fill: 'transparent', ink: horizon.gold, border: horizon.gold, borderWidth: 1.5 });
    expect(buttonLook(t, 'ghost')).toEqual({ fill: 'transparent', ink: horizon.ivory, border: 'transparent', borderWidth: 1 });
    expect(buttonLook(t, 'danger')).toEqual({ fill: horizon.error, ink: horizon.obsidian, border: horizon.error, borderWidth: 1 });
  });

  test('danger is red with an obsidian label and taps back like the main action; secondary and ghost stay quiet', async () => {
    await render(
      <>
        <Button label="Delete" variant="danger" onPress={jest.fn()} testID="del" />
        <Button label="Cancel" variant="secondary" onPress={jest.fn()} testID="cancel" />
        <Button label="Skip" variant="ghost" onPress={jest.fn()} testID="skip" />
      </>,
    );
    expect(boxOf('del')).toHaveStyle({ backgroundColor: c.danger, borderColor: c.danger });
    expect(screen.getByText('Delete')).toHaveStyle({ color: c.onStatus });
    expect(boxOf('cancel')).toHaveStyle({ backgroundColor: c.surfaceRaised, borderColor: c.borderControl, borderWidth: 1 });
    expect(screen.getByText('Cancel')).toHaveStyle({ color: c.text });
    expect(boxOf('skip')).toHaveStyle({ backgroundColor: 'transparent', borderColor: 'transparent' });
    expect(screen.getByText('Skip')).toHaveStyle({ color: c.text });

    await fireEvent.press(screen.getByTestId('cancel'));
    await fireEvent.press(screen.getByTestId('skip'));
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('del'));
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
  });

  test('disabled: slate with faint words, announced as disabled, and does nothing', async () => {
    const onPress = jest.fn();
    await render(<Button label="Send" disabled onPress={onPress} testID="send" />);
    const button = screen.getByTestId('send');
    expect(button).toBeDisabled();
    expect(boxOf('send')).toHaveStyle({ backgroundColor: c.surfaceRaised, borderColor: c.border });
    expect(screen.getByText('Send')).toHaveStyle({ color: c.textFaint });
    await fireEvent(button, 'pressIn');
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
    // Every variant rests the same way; a ghost keeps no fill.
    expect(buttonLook(t, 'outline', { disabled: true })).toEqual({ fill: c.surfaceRaised, ink: c.textFaint, border: c.border, borderWidth: 1 });
    expect(buttonLook(t, 'ghost', { disabled: true })).toEqual({ fill: 'transparent', ink: c.textFaint, border: 'transparent', borderWidth: 1 });
  });

  test('loading: a spinner in place of the icon, the button keeps its colours, is announced busy and takes no presses', async () => {
    const check = spyGlyph('check');
    const onPress = jest.fn();
    await render(<Button label="Saving" loading icon="check" onPress={onPress} testID="saving" />);
    const button = screen.getByTestId('saving');
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ busy: true, disabled: true }));
    expect(button).toBeDisabled();
    expect(boxOf('saving')).toHaveStyle({ backgroundColor: c.gold });
    expect(screen.getByText('Saving')).toHaveStyle({ color: c.onGold });
    const spinners = hostsOf('ActivityIndicator');
    expect(spinners).toHaveLength(1);
    expect(spinners[0].props.color).toBe(c.onGold);
    expect(check).toHaveLength(0);
    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  test.each([
    ['lg', 52, undefined, 16],
    ['md', 48, undefined, 15],
    ['sm', 40, 4, 14],
  ] as const)('size %s is %i tall and its touch area still reaches 48', async (size, height, slop, fontSize) => {
    await render(<Button label="Go" size={size} onPress={jest.fn()} testID="go" />);
    expect(boxOf('go')).toHaveStyle({ minHeight: height });
    expect(screen.getByTestId('go').props.hitSlop).toBe(slop);
    expect(height + 2 * (slop ?? 0)).toBeGreaterThanOrEqual(t.touchTarget);
    expect(screen.getByText('Go')).toHaveStyle({ fontSize });
  });

  test('shape="pill" is fully rounded; full={false} is only as wide as its label', async () => {
    await render(<Button label="View package" shape="pill" full={false} onPress={jest.fn()} testID="pkg" />);
    expect(boxOf('pkg')).toHaveStyle({ borderRadius: radius.pill });
    expect(screen.getByTestId('pkg')).toHaveStyle({ alignSelf: 'flex-start' });
  });

  test('an icon sits before the label, or after it with iconPosition="end", in the label colour', async () => {
    const heart = spyGlyph('heart');
    const arrow = spyGlyph('arrow-right');
    await render(
      <>
        <Button label="Donate" icon="heart" onPress={jest.fn()} testID="start" />
        <Button label="Get involved" variant="outline" icon="arrow-right" iconPosition="end" onPress={jest.fn()} testID="end" />
      </>,
    );
    const kinds = (testID: string) => boxOf(testID).children.map((n) => (typeof n === 'string' ? 'string' : n.type));
    expect(kinds('start')).toEqual(['View', 'Text']);
    expect(kinds('end')).toEqual(['Text', 'View']);
    expect(heart[0]).toEqual({ size: 18, color: c.onGold, strokeWidth: layout.icon.strokeActive, fill: 'none' });
    expect(arrow[0]).toEqual(expect.objectContaining({ size: 18, color: c.gold }));
  });

  test("keeps what callers pass: accessibilityState, a hint and their own press handlers", async () => {
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    await render(
      <Button
        label="Popular"
        variant="secondary"
        accessibilityState={{ selected: true }}
        accessibilityHint="Shows the most popular first"
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        onPress={jest.fn()}
        testID="popular"
      />,
    );
    const button = screen.getByTestId('popular');
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ selected: true, disabled: false, busy: false }));
    expect(button.props.accessibilityHint).toBe('Shows the most popular first');
    await fireEvent(button, 'pressIn');
    await fireEvent(button, 'pressOut');
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
  });
});

describe('Card', () => {
  test('default: midnight with a hairline, 20-point corners, 16 padding and 12 between children', async () => {
    await render(
      <Card testID="card">
        <RNText>Inside</RNText>
      </Card>,
    );
    expect(screen.getByTestId('card')).toHaveStyle({
      backgroundColor: horizon.midnight,
      borderColor: horizon.border,
      borderWidth: 1,
      borderRadius: 20,
      padding: 16,
      gap: 12,
    });
    expect(screen.getByText('Inside')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('variants: surface, raised slate with a soft shadow, outline, ghost and gold', () => {
    expect(cardLook(t, 'surface')).toEqual({ backgroundColor: c.surface, borderColor: c.border });
    expect(cardLook(t, 'raised')).toEqual({ backgroundColor: c.surfaceRaised, borderColor: c.border, ...t.elevation.raised });
    expect(cardLook(t, 'outline')).toEqual({ backgroundColor: 'transparent', borderColor: c.border });
    expect(cardLook(t, 'ghost')).toEqual({ backgroundColor: 'transparent', borderColor: 'transparent' });
    expect(cardLook(t, 'gold')).toEqual({ backgroundColor: c.goldSoft, borderColor: c.gold });
  });

  test.each([
    ['none', { padding: 0, gap: 0, overflow: 'hidden' }],
    ['sm', { padding: 12, gap: 8 }],
    ['lg', { padding: 24, gap: 16 }],
  ] as const)('padding %s', async (padding, expected) => {
    await render(<Card padding={padding} variant="gold" testID="card" />);
    expect(screen.getByTestId('card')).toHaveStyle({ ...expected, backgroundColor: c.goldSoft, borderColor: c.gold });
  });

  test("the caller's style and props win (screens set their own gap, padding and layout)", async () => {
    await render(<Card style={{ padding: 0, gap: 4, flexDirection: 'row', marginTop: 8 }} accessibilityRole="summary" testID="card" />);
    const card = screen.getByTestId('card');
    expect(card).toHaveStyle({ padding: 0, gap: 4, flexDirection: 'row', marginTop: 8, borderRadius: 20 });
    expect(card.props.accessibilityRole).toBe('summary');
  });

  test('with onPress the whole card is a button that shrinks to 0.98 and springs back; placement stays on the touch area', async () => {
    jest.useFakeTimers();
    const onPress = jest.fn();
    await render(
      <Card onPress={onPress} accessibilityLabel="Open the trip" style={{ marginBottom: 12, flex: 1, backgroundColor: c.surfaceRaised }} testID="trip">
        <RNText>Trip</RNText>
      </Card>,
    );
    const button = screen.getByRole('button', { name: 'Open the trip' });
    expect(button).toBe(screen.getByTestId('trip'));
    expect(button).toHaveStyle({ marginBottom: 12, flex: 1 });
    const box = boxOf('trip');
    expect(box).toHaveStyle({ backgroundColor: c.surfaceRaised, borderColor: c.border, borderRadius: 20, padding: 16, gap: 12, flexGrow: 1 });
    expect(flat(box.props.style).marginBottom).toBeUndefined();

    await fireEvent(button, 'pressIn');
    await later(motionTokens.duration.pressIn + 100);
    expect(animated(box).transform?.[0]?.scale).toBeCloseTo(motionTokens.scale.card, 3);
    await fireEvent(button, 'pressOut');
    await later(1000);
    expect(animated(box).transform?.[0]?.scale).toBeCloseTo(1, 3);

    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('a card that opens a page can be a link; a disabled card is announced and does nothing', async () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    await render(
      <>
        <Card onPress={onPress} accessibilityRole="link" accessibilityLabel="Read more" testID="more" />
        <Card onPress={onPress} disabled accessibilityLabel="Closed" testID="closed" />
        <Card onLongPress={onLongPress} accessibilityLabel="Hold for options" testID="hold" />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Read more' })).toBe(screen.getByTestId('more'));
    const closed = screen.getByTestId('closed');
    expect(closed).toBeDisabled();
    await fireEvent.press(closed);
    expect(onPress).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('hold'), 'longPress');
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });
});

describe('TextField', () => {
  test('a labelled field: a midnight box with a control outline, 16-point corners and 16-point text', async () => {
    await render(<TextField label="Email" placeholder="you@example.com" testID="email" />);
    const input = screen.getByLabelText('Email');
    expect(input).toBe(screen.getByTestId('email'));
    expect(screen.getByText('Email')).toHaveStyle({ color: c.textMuted, fontFamily: fonts.bodyMedium });
    expect(input).toHaveStyle({ fontSize: 16, color: c.text, fontFamily: fonts.body });
    // No browser focus ring on the web (Chrome draws its "auto" ring at any width): the gold ring marks focus.
    expect(input).toHaveStyle({ outlineWidth: 0, outlineStyle: 'solid' });
    expect(input.props.placeholderTextColor).toBe(c.textFaint);
    expect(input.props.selectionColor).toBe(c.gold);
    expect(input.parent).toHaveStyle({
      backgroundColor: horizon.midnight,
      borderColor: horizon.borderControl,
      borderWidth: 1,
      borderRadius: 16,
      minHeight: 48,
    });
  });

  test('a 1.5-point gold ring fades in on focus and out on blur, moving nothing', async () => {
    jest.useFakeTimers();
    await render(<TextField label="Email" testID="email" />);
    const ring = screen.getByTestId('email-focus', hidden);
    expect(ring).toHaveStyle({ borderWidth: 1.5, borderColor: c.gold, position: 'absolute', top: -1, left: -1, right: -1, bottom: -1, borderRadius: 17 });
    expect(animated(ring).opacity).toBe(0);

    await fireEvent(screen.getByTestId('email'), 'focus');
    await later(motionTokens.duration.micro + 50);
    expect(animated(ring).opacity).toBe(1);
    // The box itself keeps its 1-point outline: nothing shifts.
    expect(screen.getByTestId('email').parent).toHaveStyle({ borderWidth: 1, borderColor: c.borderControl });

    await fireEvent(screen.getByTestId('email'), 'blur');
    await later(motionTokens.duration.micro + 50);
    expect(animated(ring).opacity).toBe(0);
  });

  test("the caller's onFocus and onBlur still run, and the ring still shows", async () => {
    jest.useFakeTimers();
    const onFocus = jest.fn();
    const onBlur = jest.fn();
    await render(<TextField label="Search" onFocus={onFocus} onBlur={onBlur} testID="q" />);
    await fireEvent(screen.getByTestId('q'), 'focus');
    await later(300);
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(animated(screen.getByTestId('q-focus', hidden)).opacity).toBe(1);
    await fireEvent(screen.getByTestId('q'), 'blur');
    await later(300);
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(animated(screen.getByTestId('q-focus', hidden)).opacity).toBe(0);
  });

  test('with reduced motion the ring appears at once', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await render(<TextField label="Email" testID="email" />);
    await fireEvent(screen.getByTestId('email'), 'focus');
    // A fade would still be near 0 this early.
    await later(20);
    expect(animated(screen.getByTestId('email-focus', hidden)).opacity).toBe(1);
  });

  test('an error turns the outline and the ring red and is read out; otherwise the hint shows', async () => {
    const view = await render(<TextField label="Password" hint="At least 8 characters" testID="pw" />);
    expect(screen.getByText('At least 8 characters')).toHaveStyle({ color: c.textFaint });
    expect(screen.getByTestId('pw').props.accessibilityHint).toBe('At least 8 characters');

    await view.rerender(<TextField label="Password" hint="At least 8 characters" error="Too short" testID="pw" />);
    expect(screen.queryByText('At least 8 characters')).toBeNull();
    const error = screen.getByText('Too short');
    expect(error).toHaveStyle({ color: c.danger });
    expect(error.props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByTestId('pw').props.accessibilityHint).toBe('Too short');
    expect(screen.getByTestId('pw').parent).toHaveStyle({ borderColor: c.danger });
    expect(screen.getByTestId('pw-focus', hidden)).toHaveStyle({ borderColor: c.danger });
  });

  test('secret: hidden by default, with a Show/Hide control that is at least 48 tall', async () => {
    await render(<TextField label="Password" secret showLabel="Show password" hideLabel="Hide password" testID="pw" />);
    expect(screen.getByTestId('pw').props.secureTextEntry).toBe(true);
    const show = screen.getByRole('button', { name: 'Show password' });
    expect(show).toHaveStyle({ minHeight: 48 });
    await fireEvent.press(show);
    expect(screen.getByTestId('pw').props.secureTextEntry).toBe(false);
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeOnTheScreen();
  });

  test('forwards its ref to the text input and puts style on the input itself (multiline fields)', async () => {
    const ref = createRef<TextFieldHandle>();
    await render(<TextField ref={ref} label="Message" multiline style={{ minHeight: 120, textAlignVertical: 'top' }} testID="msg" />);
    expect(ref.current).toBeTruthy();
    expect(screen.getByTestId('msg')).toHaveStyle({ minHeight: 120, textAlignVertical: 'top', fontSize: 16 });
  });
});

describe('Banner', () => {
  test.each([
    ['info', 'infoSurface', 'info'],
    ['success', 'successSurface', 'success'],
    ['warning', 'warningSurface', 'warning'],
    ['danger', 'dangerSurface', 'danger'],
  ] as const)('%s: its colour on a soft tint of it', (tone, background, text) => {
    expect(bannerColors(t, tone)).toEqual({ background: c[background], text: c[text] });
  });

  test('read out as an alert: the message beside the tone icon, in a rounded box among content', async () => {
    const triangle = spyGlyph('triangle-alert');
    await render(<Banner message="Check the dates" tone="warning" testID="b" />);
    const banner = screen.getByTestId('b');
    expect(banner.props.accessibilityRole).toBe('alert');
    expect(banner).toHaveStyle({ backgroundColor: c.warningSurface, borderRadius: 12, paddingHorizontal: 16 });
    expect(screen.getByText('Check the dates')).toHaveStyle({ color: c.warning, fontSize: 13, fontFamily: fonts.bodyMedium });
    expect(triangle[0]).toEqual(expect.objectContaining({ size: 16, color: c.warning }));
  });

  test('default tone is info; icon={null} shows none; a strip is square and edge to edge', async () => {
    const info = spyGlyph('info');
    await render(
      <>
        <Banner message="Saved" testID="a" />
        <Banner message="Not available" tone="danger" icon={null} variant="strip" testID="s" />
      </>,
    );
    expect(screen.getByTestId('a')).toHaveStyle({ backgroundColor: c.infoSurface, borderRadius: 12 });
    expect(info).toHaveLength(1);
    const strip = screen.getByTestId('s');
    expect(strip).toHaveStyle({ backgroundColor: c.dangerSurface, borderRadius: 0, paddingHorizontal: layout.gutter });
    expect(strip.children).toHaveLength(1);
  });

  test('OfflineBanner: the saved-on-this-phone note across the top, only while offline', async () => {
    jest.spyOn(onlineModule, 'useOnline').mockReturnValue(false);
    const wifi = spyGlyph('wifi-off');
    await render(<OfflineBanner />);
    expect(screen.getByText(en.common.offline)).toBeOnTheScreen();
    expect(screen.getByTestId('offline-banner')).toHaveStyle({ backgroundColor: c.infoSurface, borderRadius: 0 });
    expect(wifi.length).toBeGreaterThan(0);
  });

  test('OfflineBanner shows nothing while online', async () => {
    jest.spyOn(onlineModule, 'useOnline').mockReturnValue(true);
    await render(<OfflineBanner />);
    expect(screen.queryByTestId('offline-banner')).toBeNull();
    expect(screen.queryByText(en.common.offline)).toBeNull();
  });
});

describe('AccountButton', () => {
  test('a 40-point midnight circle with the user icon that opens My Account', async () => {
    const user = spyGlyph('user');
    await render(<AccountButton />);
    const button = screen.getByRole('button', { name: en.tabs.me });
    expect(button).toBe(screen.getByTestId('account-button'));
    expect(button).toHaveStyle({ width: 40, height: 40 });
    expect(button.props.hitSlop).toBe(4);
    expect(button.children[0]).toHaveStyle({ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, borderColor: c.border, borderWidth: 1 });
    expect(user[0]).toEqual(expect.objectContaining({ size: 20, color: c.text }));
    await fireEvent.press(button);
    expect(mockRouter.push).toHaveBeenCalledWith('/me');
  });
});

describe('BackButton', () => {
  test('an ivory chevron that goes back, with a touch area past its 40-point box', async () => {
    const chevron = spyGlyph('chevron-left');
    await render(<BackButton />);
    const button = screen.getByRole('button', { name: en.common.back });
    expect(button).toBe(screen.getByTestId('back-button'));
    expect(button.props.hitSlop).toBe(8);
    expect(button).toHaveStyle({ width: 40, height: 40, marginLeft: -8 });
    expect(chevron[0]).toEqual(expect.objectContaining({ size: 24, color: c.text }));
    await fireEvent.press(button);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  test('opened from a link, with nothing to go back to, it goes to Explore', async () => {
    mockRouter.canGoBack.mockImplementation(() => false);
    await render(<BackButton />);
    await fireEvent.press(screen.getByTestId('back-button'));
    expect(mockRouter.replace).toHaveBeenCalledWith('/');
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  test('its own onPress runs instead of the router', async () => {
    const onPress = jest.fn();
    await render(<BackButton onPress={onPress} />);
    await fireEvent.press(screen.getByTestId('back-button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  test('variant="overlay": the chevron in a dark scrim circle for the top of a photo, same testID and label', async () => {
    const chevron = spyGlyph('chevron-left');
    await render(<BackButton variant="overlay" />);
    const button = screen.getByRole('button', { name: en.common.back });
    expect(button).toBe(screen.getByTestId('back-button'));
    expect(button.children[0]).toHaveStyle({ backgroundColor: c.scrim, width: 40, height: 40 });
    expect(chevron[0]).toEqual(expect.objectContaining({ color: c.onImage }));
    await fireEvent.press(button);
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });
});

describe('Logo', () => {
  test('one image named Enhakkore: the gold mark above the ivory wordmark', async () => {
    await render(<Logo width={140} />);
    const logo = screen.getByRole('image', { name: en.common.appName });
    expect(logo).toHaveStyle({ alignSelf: 'center', gap: 10 });
    expect(screen.getByText('ENHAKKORE', hidden)).toHaveStyle({ color: horizon.ivory });
    // The mark's gradient runs from champagne gold to its deeper end.
    expect(c.gradientStart).toBe(horizon.gold);
    expect(c.gradientEnd).toBe(horizon.goldDeep);
  });

  test('fades and rises in once, over a page-length moment', async () => {
    jest.useFakeTimers();
    await render(<Logo />);
    const logo = screen.getByRole('image', { name: en.common.appName });
    expect(animated(logo).opacity).toBe(0);
    expect(animated(logo).transform?.[0]?.translateY).toBe(8);
    await later(motionTokens.duration.page + 50);
    expect(animated(logo).opacity).toBe(1);
    expect(animated(logo).transform?.[0]?.translateY).toBe(0);
  });

  test('with reduced motion it is simply there from the first frame', async () => {
    reduceMotion();
    await render(<Logo />);
    const logo = screen.getByRole('image', { name: en.common.appName });
    expect(animated(logo).opacity).toBe(1);
    expect(animated(logo).transform?.[0]?.translateY).toBe(0);
  });
});

describe('CrashScreen', () => {
  const source = readFileSync(join(__dirname, '../src/ui/CrashScreen.tsx'), 'utf8');
  /** One of the screen's own colour constants, read from its source. */
  const local = (name: string) => source.match(new RegExp(`\\b${name}: '(#[0-9A-Fa-f]{6})'`))?.[1]?.toUpperCase();

  test("its own colour constants are still Midnight Horizon's", () => {
    expect(local('page')).toBe(horizon.obsidian.toUpperCase());
    expect(local('text')).toBe(horizon.ivory.toUpperCase());
    expect(local('muted')).toBe(horizon.mist.toUpperCase());
    expect(local('panel')).toBe(horizon.midnight.toUpperCase());
    expect(local('raised')).toBe(horizon.slate.toUpperCase());
    expect(local('hairline')).toBe(horizon.border.toUpperCase());
    expect(local('line')).toBe(horizon.borderControl.toUpperCase());
    expect(local('gold')).toBe(horizon.gold.toUpperCase());
    expect(local('goldPressed')).toBe(horizon.goldPressed.toUpperCase());
    expect(local('onGold')).toBe(horizon.obsidian.toUpperCase());
  });

  test('depends on nothing that might be what broke: no theme, tokens, app fonts, icons or translation hook', () => {
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imports).toEqual(['expo-router', 'i18next', 'react', 'react-native', '@/core/session/SessionProvider']);
    expect(source).not.toMatch(/useTheme\(|useTranslation\(/);
  });

  test('a gold "Try again" with obsidian words on the obsidian page; the texts are unchanged', async () => {
    const retry = jest.fn(async () => undefined);
    await render(<CrashScreen error={new Error('A screen failed to draw')} retry={retry} />);
    expect(screen.getByRole('header', { name: 'Something went wrong' })).toBeOnTheScreen();
    expect(screen.getByText('Error: A screen failed to draw')).toBeOnTheScreen();
    expect(hostsOf('RCTScrollView')[0]).toHaveStyle({ backgroundColor: horizon.obsidian });

    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    expect(tryAgain).toHaveStyle({ backgroundColor: horizon.gold, borderRadius: 16, minHeight: 52 });
    expect(screen.getByText('Try again')).toHaveStyle({ color: horizon.obsidian });
    await fireEvent.press(tryAgain);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(signOutOnThisPhone).not.toHaveBeenCalled();
  });

  test('"Sign out and start again" (slate with a control outline) clears this phone, then tries again', async () => {
    const retry = jest.fn(async () => undefined);
    await render(<CrashScreen error={new Error('x')} retry={retry} />);
    const reset = screen.getByRole('button', { name: 'Sign out and start again' });
    expect(reset).toHaveStyle({ backgroundColor: horizon.slate, borderColor: horizon.borderControl, borderRadius: 16 });
    expect(screen.getByText('Sign out and start again')).toHaveStyle({ color: horizon.ivory });
    await fireEvent.press(reset);
    expect(signOutOnThisPhone).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe('ReportSheet', () => {
  const reasons = [
    { key: 'spam', label: en.report.reason.spam, sendAs: 'Spam or scam' },
    { key: 'harassment', label: en.report.reason.harassment, sendAs: 'Harassment' },
  ];
  const sheet = (props: Partial<ComponentProps<typeof ReportSheet>> = {}) => (
    <ReportSheet
      visible
      title={en.report.reportMessage}
      body={en.report.body}
      reasons={reasons}
      onSubmit={jest.fn(async () => undefined)}
      onClose={jest.fn()}
      {...props}
    />
  );

  test('slides up as the app sheet: the title, the body and one radio per reason; Send waits for a choice', async () => {
    await render(sheet());
    expect(screen.getByTestId('report-sheet')).toHaveStyle({ backgroundColor: c.surfaceRaised });
    expect(screen.getByRole('header', { name: en.report.reportMessage })).toBeOnTheScreen();
    expect(screen.getByText(en.report.body)).toBeOnTheScreen();
    const spam = screen.getByRole('radio', { name: en.report.reason.spam });
    expect(spam).toBe(screen.getByTestId('report-reason-spam'));
    expect(spam.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
    expect(screen.getByTestId('report-reason-harassment')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: en.report.send })).toBe(screen.getByTestId('report-send'));
    expect(screen.getByTestId('report-send')).toBeDisabled();
    expect(screen.queryByTestId('report-also-block')).toBeNull();
  });

  test('choosing a reason checks it in gold, then Send sends its English text and closes', async () => {
    const onSubmit = jest.fn(async () => undefined);
    const onClose = jest.fn();
    await render(sheet({ onSubmit, onClose }));
    await fireEvent.press(screen.getByTestId('report-reason-harassment'));
    const chosen = screen.getByTestId('report-reason-harassment');
    expect(chosen.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(chosen.children[0]).toHaveStyle({ borderColor: c.gold, backgroundColor: c.goldSoft, minHeight: 52 });
    expect(boxOf('report-reason-spam')).toHaveStyle({ borderColor: c.border, backgroundColor: c.surface });
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

    const send = screen.getByTestId('report-send');
    expect(send).toBeEnabled();
    expect(boxOf('report-send')).toHaveStyle({ backgroundColor: c.gold });
    await fireEvent.press(send);
    expect(onSubmit).toHaveBeenCalledWith('Harassment', false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('with blockName the member can also block that person in the same step', async () => {
    const onSubmit = jest.fn(async () => undefined);
    await render(sheet({ onSubmit, blockName: 'Sam' }));
    const toggle = screen.getByTestId('report-also-block');
    expect(toggle.props.accessibilityLabel).toBe('Also block Sam');
    expect(screen.getByText('Also block Sam')).toBeOnTheScreen();
    await fireEvent(toggle, 'valueChange', true);
    await fireEvent.press(screen.getByTestId('report-reason-spam'));
    await fireEvent.press(screen.getByTestId('report-send'));
    expect(onSubmit).toHaveBeenCalledWith('Spam or scam', true);
  });

  test('a send that fails shows the problem above Send and keeps the sheet open', async () => {
    const onSubmit = jest.fn(async () => {
      throw new Error('Network request failed');
    });
    const onClose = jest.fn();
    await render(sheet({ onSubmit, onClose }));
    await fireEvent.press(screen.getByTestId('report-reason-spam'));
    await fireEvent.press(screen.getByTestId('report-send'));
    const problem = screen.getByText(en.errors.generic);
    expect(problem).toHaveStyle({ color: c.danger });
    expect(problem.props.accessibilityLiveRegion).toBe('polite');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('report-send')).toBeEnabled();
  });

  test('the close button and the veil call onClose', async () => {
    const onClose = jest.fn();
    await render(sheet({ onClose }));
    const close = screen.getByRole('button', { name: en.common.close });
    expect(close).toBe(screen.getByTestId('report-sheet-close'));
    await fireEvent.press(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('report-sheet-scrim', hidden));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('opening it again starts fresh', async () => {
    jest.useFakeTimers();
    const view = await render(sheet());
    await fireEvent.press(screen.getByTestId('report-reason-spam'));
    expect(screen.getByTestId('report-send')).toBeEnabled();
    await view.rerender(sheet({ visible: false }));
    await later(500);
    expect(screen.queryByTestId('report-sheet')).toBeNull();
    await view.rerender(sheet({ visible: true }));
    expect(screen.getByTestId('report-send')).toBeDisabled();
    expect(screen.getByTestId('report-reason-spam').props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
  });
});

describe('restyled sources', () => {
  test.each(['Button', 'Card', 'TextField', 'Banner', 'AccountButton', 'Logo', 'ReportSheet'])(
    '%s takes every colour from the theme and every icon from Icon',
    (name) => {
      const source = readFileSync(join(__dirname, `../src/ui/${name}.tsx`), 'utf8');
      expect(source.match(/(['"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\1/g)).toBeNull();
      expect(source.match(/\brgba?\(/g)).toBeNull();
      expect(source).not.toMatch(/@expo\/vector-icons|lucide-react-native/);
    },
  );
});
