import { themes } from '@enhakkore/design-tokens';
import { fireEvent, isHiddenFromAccessibility, render, screen } from '@testing-library/react-native';
import { Keyboard, StyleSheet, Text as RNText, View } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { initI18n } from '@/core/i18n';
import { CountryPill } from '../src/ui/CountryPill';
import { IconButton } from '../src/ui/IconButton';
import { GutterContext } from '../src/ui/layout';
import * as motionModule from '../src/ui/motion';
import { TopBar } from '../src/ui/TopBar';

/*
 * The compact top bar of the content-first tab screens (Explore first) and the
 * shared country pill it holds.
 */

jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false };
  return { router, useRouter: () => router };
});

const c = themes.dark;
const hidden = { includeHiddenElements: true };
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const laidOut = (width: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height: 40 } } });

beforeAll(() => initI18n('en'));
afterEach(() => jest.restoreAllMocks());

function Bar(props: Partial<React.ComponentProps<typeof TopBar>>) {
  return (
    <GutterContext.Provider value={20}>
      <TopBar
        title="Explore"
        testID="bar"
        leading={<RNText testID="lead">Tanzania</RNText>}
        actions={
          <>
            <IconButton icon="search" label="Search" onPress={jest.fn()} testID="find" />
            <IconButton icon="sliders-horizontal" label="Filters" onPress={jest.fn()} testID="filters" />
          </>
        }
        {...props}
      />
    </GutterContext.Provider>
  );
}

describe('TopBar', () => {
  test('one 48-point row: brand mark, leading slot, actions and the account button, 8 apart', async () => {
    await render(<Bar />);
    const bar = screen.getByTestId('bar');
    expect(bar).toHaveStyle({ minHeight: 48, paddingHorizontal: 20 });
    // The mark comes first and is decoration: screen readers skip it.
    const row = screen.getByTestId('lead').parent!.parent!;
    expect(row).toHaveStyle({ minHeight: 48, flexDirection: 'row', gap: 8 });
    expect(row.children).toHaveLength(3);
    expect(row.children[0]).toHaveStyle({ width: 28, height: 28 });
    expect(isHiddenFromAccessibility(row.children[0] as never)).toBe(true);
    // The leading slot takes the width the buttons leave.
    expect(screen.getByTestId('lead').parent).toHaveStyle({ flex: 1, minWidth: 0 });
    const buttons = screen.getByTestId('find').parent!;
    expect(buttons).toHaveStyle({ flexDirection: 'row', gap: 8, flexShrink: 0 });
    expect(screen.getByTestId('filters').parent).toBe(buttons);
    expect(screen.getByTestId('account-button').parent).toBe(buttons);
    // 8 apart, 40 visual, 48 to the finger: the touch areas meet but never overlap.
    expect(screen.getByTestId('find').props.hitSlop).toBe(4);
  });

  test('the screen’s name is a header only screen readers hear', async () => {
    await render(<Bar />);
    const title = screen.getByRole('header', { name: 'Explore' });
    expect(title).toBe(screen.getByTestId('bar-title'));
    expect(flat(title.props.style)).toMatchObject({ position: 'absolute', width: 1, height: 1, overflow: 'hidden', color: c.background });
  });

  test('without the brand or the account button when asked', async () => {
    await render(<Bar brand={false} account={false} />);
    expect(screen.queryByTestId('account-button')).toBeNull();
    // The row starts with the leading slot.
    const row = screen.getByTestId('lead').parent!.parent!;
    expect(row.children).toHaveLength(2);
    expect(row.children[0]).toBe(screen.getByTestId('lead').parent);
  });

  test('search mode: the field and Cancel take the same row; Cancel closes the keyboard and leaves search mode', async () => {
    const onCancel = jest.fn();
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await render(<Bar search={{ field: <View testID="field" />, onCancel, cancelTestID: 'cancel' }} />);
    expect(screen.getByTestId('field').parent).toHaveStyle({ flex: 1, minWidth: 0 });
    expect(screen.queryByTestId('lead')).toBeNull();
    expect(screen.queryByTestId('find')).toBeNull();
    // The hidden header stays: the screen keeps its name.
    expect(screen.getByRole('header', { name: 'Explore' })).toBeTruthy();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toBe(screen.getByTestId('cancel'));
    expect(cancel.children[0]).toHaveStyle({ minHeight: 48, minWidth: 48 });
    await fireEvent.press(cancel);
    expect(dismiss).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('search mode: a custom Cancel word; with reduced motion the row shows at once', async () => {
    jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    await render(<Bar search={{ field: <View testID="field" />, onCancel: jest.fn(), cancelLabel: 'Ghairi' }} />);
    expect(screen.getByRole('button', { name: 'Ghairi' })).toBeTruthy();
    const row = screen.getByTestId('field').parent!.parent!;
    expect((getAnimatedStyle as unknown as (e: unknown) => { opacity?: number })(row).opacity).toBe(1);
  });
});

describe('CountryPill', () => {
  const pill = (props: Partial<React.ComponentProps<typeof CountryPill>> = {}) => (
    <CountryPill flag="🇹🇿" name="Tanzania" label="Country: Tanzania. Change" onPress={jest.fn()} testID="country" {...props} />
  );

  test('a 40-point pill (48 to the finger) with flag, name and chevron, as Experiences draws it', async () => {
    const onPress = jest.fn();
    await render(pill({ compact: false, onPress }));
    const button = screen.getByRole('button', { name: 'Country: Tanzania. Change' });
    expect(button).toBe(screen.getByTestId('country'));
    expect(button.props.hitSlop).toBe(4);
    expect(button.children[0]).toHaveStyle({ minHeight: 40, paddingLeft: 10, paddingRight: 8, borderWidth: 1, borderColor: c.borderControl, backgroundColor: c.surface });
    expect(screen.getByTestId('country-name')).toHaveTextContent('Tanzania');
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('compact: flag and chevron only; screen readers still hear the country', async () => {
    await render(pill({ compact: true }));
    expect(screen.queryByTestId('country-name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Country: Tanzania. Change' })).toBeTruthy();
  });

  test('left to itself it measures: the name shows while the whole pill fits, and goes (never cut) when it does not', async () => {
    await render(pill());
    // Before anything is measured the name shows.
    expect(screen.getByTestId('country-name')).toBeTruthy();
    const room = screen.getByTestId('country').parent!;
    const face = screen.getAllByText('Tanzania', hidden).find((node) => isHiddenFromAccessibility(node))!.parent!;
    expect(room).toHaveStyle({ flex: 1, minWidth: 0 });
    await fireEvent(room, 'layout', laidOut(160));
    await fireEvent(face, 'layout', laidOut(122));
    expect(screen.getByTestId('country-name')).toBeTruthy();
    // Larger text, or a long name: the pill would need more than the room.
    await fireEvent(face, 'layout', laidOut(190));
    expect(screen.queryByTestId('country-name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Country: Tanzania. Change' })).toBeTruthy();
    // More room (a wider phone): the name comes back.
    await fireEvent(room, 'layout', laidOut(240));
    expect(screen.getByTestId('country-name')).toBeTruthy();
  });

  test('no flag: a globe, for all countries', async () => {
    await render(pill({ flag: null, name: 'All countries', label: 'Country: All countries. Change', compact: false }));
    expect(screen.getByTestId('country-name')).toHaveTextContent('All countries');
    expect(screen.queryByText('🇹🇿')).toBeNull();
  });
});
