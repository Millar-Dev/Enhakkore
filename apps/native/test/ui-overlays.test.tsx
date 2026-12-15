/* States and overlays: skeletons, empty and error states, the sheet, dialogs, toasts, confirm and the success confirmation. */
import { themes } from '@enhakkore/design-tokens';
import { act, fireEvent, isHiddenFromAccessibility, render, renderHook, screen, within } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { readFileSync } from 'fs';
import { join } from 'path';
import { AccessibilityInfo, Text as RNText } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { initI18n } from '@/core/i18n';
import en from '../src/core/i18n/locales/en.json';
import sw from '../src/core/i18n/locales/sw.json';
import { Confirmation } from '../src/ui/Confirmation';
import { Dialog } from '../src/ui/Dialog';
import { EmptyState } from '../src/ui/EmptyState';
import { ErrorState } from '../src/ui/ErrorState';
import * as motionModule from '../src/ui/motion';
import { Sheet } from '../src/ui/Sheet';
import { Skeleton } from '../src/ui/Skeleton';
import { TOAST_DURATION, ToastProvider, useToast, useToastInset, type ToastApi } from '../src/ui/Toast';
import { ConfirmProvider, useConfirm } from '../src/ui/useConfirm';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const c = themes.dark;
const hidden = { includeHiddenElements: true } as const;

beforeAll(() => {
  initI18n('en');
});
beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** Reanimated's matcher and style reader (added by setUpTests in test/setup.ts; missing from its typings). */
type Drawn = { opacity?: number; transform?: Array<{ scale?: number; translateY?: number }> };
const animated = (element: unknown) => (getAnimatedStyle as unknown as (el: unknown) => Drawn)(element);
const translateYOf = (element: unknown) => animated(element).transform?.[0]?.translateY;
const later = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const reduceMotion = () => jest.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
/** What Android's back button calls: the Modal's onRequestClose. */
const pressBack = (modalTestID: string) =>
  act(async () => {
    (screen.getByTestId(modalTestID).props as { onRequestClose: () => void }).onRequestClose();
  });
/** Host SVG elements of one kind (react-native-svg draws RNSVGPath, RNSVGCircle...). */
const svg = (kind: string) => screen.container.queryAll((n) => n.type === kind);

describe('EmptyState', () => {
  test('shows only the text it is given, in a soft gold circle, and calls its actions', async () => {
    const explore = jest.fn();
    const create = jest.fn();
    await render(
      <EmptyState
        icon="calendar"
        title="No events yet"
        body="Events you join show up here."
        action={{ label: 'Explore events', onPress: explore, testID: 'empty-go' }}
        secondaryAction={{ label: 'Create one', onPress: create }}
        testID="empty"
      />,
    );
    expect(screen.getByRole('header', { name: 'No events yet' })).toBeTruthy();
    expect(screen.getByText('Events you join show up here.')).toBeTruthy();
    expect(screen.getByTestId('empty-icon', hidden)).toHaveStyle({ width: 72, height: 72, backgroundColor: c.goldSoft });

    await fireEvent.press(screen.getByTestId('empty-go'));
    expect(explore).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Create one' }));
    expect(create).toHaveBeenCalledTimes(1);
  });

  test('without a body or actions it shows the title alone; compact is smaller', async () => {
    await render(<EmptyState title="Nothing here" compact testID="small" icon="search" />);
    expect(screen.getByText('Nothing here')).toHaveStyle({ fontSize: 14 });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByTestId('small-icon', hidden)).toHaveStyle({ width: 48, height: 48 });
    // Not a page heading when it is a section inside a screen.
    expect(screen.queryByRole('header')).toBeNull();
  });

  test('tone colours the circle', async () => {
    await render(<EmptyState title="Blocked" icon="triangle-alert" tone="danger" testID="bad" />);
    expect(screen.getByTestId('bad-icon', hidden)).toHaveStyle({ backgroundColor: c.dangerSurface });
  });
});

describe('ErrorState', () => {
  test('has translated default texts, is read out at once and retries', async () => {
    const retry = jest.fn();
    await render(<ErrorState onRetry={retry} />);
    expect(screen.getByText(en.states.error.title)).toBeTruthy();
    expect(screen.getByText(en.states.error.body)).toBeTruthy();
    const box = screen.getByTestId('error-state');
    expect(box).toHaveProp('accessibilityRole', 'alert');
    expect(box).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(screen.getByTestId('error-state-icon', hidden)).toHaveStyle({ backgroundColor: c.dangerSurface });

    await fireEvent.press(screen.getByRole('button', { name: en.common.retry }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test('offline wording and icon, and no retry button without onRetry', async () => {
    await render(<ErrorState offline testID="feed-error" />);
    expect(screen.getByText(en.states.offline.title)).toBeTruthy();
    expect(screen.getByText(en.states.offline.body)).toBeTruthy();
    expect(screen.getByTestId('feed-error-icon', hidden)).toHaveStyle({ backgroundColor: c.warningSurface });
    expect(screen.queryByRole('button')).toBeNull();
  });

  test('the caller can replace the texts, hide the body and name the retry button', async () => {
    await render(<ErrorState title="Trip not found" body={null} onRetry={jest.fn()} testID="trip" />);
    expect(screen.getByText('Trip not found')).toBeTruthy();
    expect(screen.queryByText(en.states.error.body)).toBeNull();
    expect(screen.getByTestId('trip-retry')).toBeTruthy();
  });

  test('speaks Swahili', async () => {
    await act(async () => {
      initI18n('sw');
    });
    try {
      await render(<ErrorState onRetry={jest.fn()} />);
      expect(screen.getByText(sw.states.error.title)).toBeTruthy();
      expect(screen.getByRole('button', { name: sw.common.retry })).toBeTruthy();
    } finally {
      await act(async () => {
        initI18n('en');
      });
    }
  });

  test('the Swahili texts are real translations, not copies of the English', () => {
    for (const kind of ['error', 'offline'] as const) {
      for (const part of ['title', 'body'] as const) {
        expect(sw.states[kind][part].length).toBeGreaterThan(0);
        expect(sw.states[kind][part]).not.toBe(en.states[kind][part]);
      }
    }
  });
});

describe('Skeleton', () => {
  test('lines: the last one is shorter, and plain shapes are hidden from screen readers', async () => {
    await render(<Skeleton lines={3} testID="text" />);
    const box = screen.getByTestId('text', hidden);
    expect(box.children).toHaveLength(3);
    expect(box.children[2]).toHaveStyle({ width: '60%', height: 14, backgroundColor: c.skeleton });
    expect(isHiddenFromAccessibility(box)).toBe(true);
  });

  test('a circle takes its size from height', async () => {
    await render(<Skeleton circle height={44} testID="avatar" />);
    expect(screen.getByTestId('avatar', hidden)).toHaveStyle({ width: 44, height: 44, borderRadius: 22 });
  });

  test('presets are read once as "Loading…" and repeat with count', async () => {
    await render(<Skeleton.Card count={3} testID="cards" />);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByRole('progressbar', { name: en.common.loading })).toBeTruthy();
    expect(screen.getByTestId('cards').children).toHaveLength(3);
  });

  test('a preset label can be hidden, and Media keeps its photo shape', async () => {
    await render(<Skeleton.Media ratio="hero" accessibilityLabel={null} testID="hero" />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    const photo = screen.getByTestId('hero', hidden).children[0];
    expect(photo).toHaveStyle({ aspectRatio: 16 / 9, borderRadius: 16 });
  });

  test('Row leads with an avatar, a photo or nothing', async () => {
    await render(<Skeleton.Row leading="thumbnail" testID="row" />);
    const row = screen.getByTestId('row', hidden).children[0] as unknown as { children: unknown[] };
    expect(row.children[0]).toHaveStyle({ width: 96, height: 96 });
  });

  test('one shared glow pulses while mounted, then rests (no endless loop)', async () => {
    jest.useFakeTimers();
    await render(
      <>
        <Skeleton testID="one" />
        <Skeleton.Row testID="two" />
      </>,
    );
    const glows = screen.getAllByTestId('skeleton-glow', hidden);
    expect(glows.length).toBeGreaterThan(1);
    await later(800);
    // Every shape brightens together.
    for (const g of glows) expect(animated(g).opacity).toBeCloseTo(1, 1);
    await later(800 * 12);
    expect(animated(glows[0]).opacity).toBeCloseTo(0, 2);
    await later(5000);
    expect(animated(glows[0]).opacity).toBeCloseTo(0, 2);
  });

  test('with reduced motion the shapes are still: no glow at all', async () => {
    reduceMotion();
    await render(
      <>
        <Skeleton lines={2} />
        <Skeleton.Card />
      </>,
    );
    expect(screen.queryAllByTestId('skeleton-glow', hidden)).toHaveLength(0);
  });
});

describe('Sheet', () => {
  test('shows its title and content and closes from the button, the veil and Android back', async () => {
    jest.useFakeTimers();
    const onClose = jest.fn();
    await render(
      <Sheet visible onClose={onClose} title="Filters" testID="filters">
        <RNText>Price range</RNText>
      </Sheet>,
    );
    expect(screen.getByRole('header', { name: 'Filters' })).toBeTruthy();
    expect(screen.getByText('Price range')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: en.common.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('filters-scrim', hidden));
    expect(onClose).toHaveBeenCalledTimes(2);
    await pressBack('filters-modal');
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  test('slides up when opened and stays mounted until it has slid away', async () => {
    jest.useFakeTimers();
    const sheet = (visible: boolean) => (
      <Sheet visible={visible} onClose={jest.fn()} testID="s">
        <RNText>Body</RNText>
      </Sheet>
    );
    const view = await render(sheet(true));
    expect(translateYOf(screen.getByTestId('s'))).toBeGreaterThan(0);
    expect(animated(screen.getByTestId('s-scrim', hidden).parent).opacity).toBe(0);
    await later(400);
    expect(translateYOf(screen.getByTestId('s'))).toBe(0);
    expect(animated(screen.getByTestId('s-scrim', hidden).parent).opacity).toBe(1);

    await view.rerender(sheet(false));
    expect(screen.getByText('Body')).toBeTruthy();
    await later(400);
    expect(screen.queryByText('Body')).toBeNull();
    expect(screen.queryByTestId('s-modal')).toBeNull();
  });

  test('renders nothing while closed', async () => {
    await render(
      <Sheet visible={false} onClose={jest.fn()} testID="s">
        <RNText>Body</RNText>
      </Sheet>,
    );
    expect(screen.queryByTestId('s-modal')).toBeNull();
    expect(screen.queryByText('Body')).toBeNull();
  });

  test('when not dismissible there is no close button and the veil and back do nothing', async () => {
    const onClose = jest.fn();
    await render(
      <Sheet visible onClose={onClose} dismissible={false} title="Paying" footer={<RNText>Pay now</RNText>} keyboard testID="pay">
        <RNText>Card details</RNText>
      </Sheet>,
    );
    expect(screen.queryByRole('button', { name: en.common.close })).toBeNull();
    await fireEvent.press(screen.getByTestId('pay-scrim', hidden));
    await pressBack('pay-modal');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Pay now')).toBeTruthy();
  });

  test('with reduced motion it fades instead of sliding', async () => {
    jest.useFakeTimers();
    reduceMotion();
    await render(
      <Sheet visible onClose={jest.fn()} testID="calm">
        <RNText>Body</RNText>
      </Sheet>,
    );
    const panel = screen.getByTestId('calm');
    expect(animated(panel).transform).toBeUndefined();
    expect(animated(panel).opacity).toBe(0);
    await later(300);
    expect(animated(panel).opacity).toBe(1);
    expect(animated(panel).transform).toBeUndefined();
  });
});

describe('Dialog', () => {
  test('shows the question and calls each action; the veil and back call onClose', async () => {
    jest.useFakeTimers();
    const leave = jest.fn();
    const stay = jest.fn();
    const onClose = jest.fn();
    await render(
      <Dialog
        visible
        title="Leave group?"
        body="You can join again later."
        onClose={onClose}
        actions={[
          { label: 'Leave', onPress: leave, variant: 'danger' },
          { label: 'Stay', onPress: stay },
        ]}
        testID="leave"
      />,
    );
    expect(screen.getByRole('header', { name: 'Leave group?' })).toBeTruthy();
    expect(screen.getByText('You can join again later.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Leave' }));
    expect(leave).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('leave-action-1'));
    expect(stay).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('leave-scrim', hidden));
    await pressBack('leave-modal');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('grows in slightly; with reduced motion it only fades', async () => {
    jest.useFakeTimers();
    const dialog = <Dialog visible title="Hi" onClose={jest.fn()} actions={[{ label: 'OK', onPress: jest.fn() }]} testID="d" />;
    const view = await render(dialog);
    expect(animated(screen.getByTestId('d')).transform?.[0]?.scale).toBeCloseTo(0.96, 2);
    await later(400);
    expect(animated(screen.getByTestId('d')).transform?.[0]?.scale).toBe(1);
    await view.unmount();

    reduceMotion();
    await render(dialog);
    expect(animated(screen.getByTestId('d')).transform?.[0]?.scale).toBe(1);
    expect(animated(screen.getByTestId('d')).opacity).toBe(0);
    await later(300);
    expect(animated(screen.getByTestId('d')).opacity).toBe(1);
  });
});

describe('Toast', () => {
  const setUp = async () => (await renderHook(() => useToast(), { wrapper: ToastProvider })).result;

  test('shows, announces and hides itself after 3.5 seconds', async () => {
    jest.useFakeTimers();
    const toast = await setUp();
    await act(async () => toast.current.show({ message: 'Saved to your list', tone: 'success' }));
    expect(screen.getByText('Saved to your list')).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Saved to your list');

    await later(TOAST_DURATION - 1);
    expect(screen.getByText('Saved to your list')).toBeTruthy();
    await later(1);
    await later(300);
    expect(screen.queryByText('Saved to your list')).toBeNull();
  });

  test('one at a time: a new toast replaces the old one', async () => {
    jest.useFakeTimers();
    const toast = await setUp();
    await act(async () => toast.current.show({ message: 'First' }));
    await act(async () => toast.current.show({ message: 'Second', tone: 'danger' }));
    expect(screen.queryByText('First')).toBeNull();
    expect(screen.getByText('Second')).toBeTruthy();
  });

  test('its action runs and hides it; hide() hides it too', async () => {
    jest.useFakeTimers();
    const undo = jest.fn();
    const toast = await setUp();
    await act(async () => toast.current.show({ message: 'Removed', action: { label: 'Undo', onPress: undo } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    await later(300);
    expect(screen.queryByText('Removed')).toBeNull();

    await act(async () => toast.current.show({ message: 'Again', duration: 60_000 }));
    await act(async () => toast.current.hide());
    await later(300);
    expect(screen.queryByText('Again')).toBeNull();
  });

  test('a toast that its action shows next stays on screen', async () => {
    jest.useFakeTimers();
    const toast = await setUp();
    const undo = () => toast.current.show({ message: 'Restored' });
    await act(async () => toast.current.show({ message: 'Removed', action: { label: 'Undo', onPress: undo } }));
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    await later(300);
    expect(screen.queryByText('Removed')).toBeNull();
    expect(screen.getByText('Restored')).toBeTruthy();
  });

  test('stays longer for screen-reader users when it has an action', async () => {
    jest.useFakeTimers();
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const toast = await setUp();
    await act(async () => toast.current.show({ message: 'Removed', action: { label: 'Undo', onPress: jest.fn() } }));
    await later(TOAST_DURATION + 500);
    expect(screen.getByText('Removed')).toBeTruthy();
    await later(TOAST_DURATION * 2);
    await later(300);
    expect(screen.queryByText('Removed')).toBeNull();
  });

  test('rises as it fades in; with reduced motion it only fades', async () => {
    jest.useFakeTimers();
    const toast = await setUp();
    await act(async () => toast.current.show({ message: 'Hello', testID: 'hello' }));
    expect(translateYOf(screen.getByTestId('hello'))).toBeGreaterThan(0);
    await later(250);
    expect(translateYOf(screen.getByTestId('hello'))).toBe(0);
    expect(animated(screen.getByTestId('hello')).opacity).toBe(1);

    reduceMotion();
    await act(async () => toast.current.show({ message: 'Calm', testID: 'calm' }));
    expect(animated(screen.getByTestId('calm')).transform).toBeUndefined();
    await later(250);
    expect(animated(screen.getByTestId('calm')).opacity).toBe(1);
  });

  test('keeps clear of a registered inset such as the tab bar', async () => {
    function TabBarStandIn({ active }: { active: boolean }) {
      useToastInset(64, active);
      return null;
    }
    const view = await render(
      <ToastProvider>
        <TabBarStandIn active />
      </ToastProvider>,
    );
    // Safe area 0 (test default) + inset + 12 points of air.
    expect(screen.getByTestId('toast-host', hidden)).toHaveStyle({ bottom: 64 + 12 });
    await view.rerender(
      <ToastProvider>
        <TabBarStandIn active={false} />
      </ToastProvider>,
    );
    expect(screen.getByTestId('toast-host', hidden)).toHaveStyle({ bottom: 12 });
  });

  test('while a sheet is open, toasts show inside its window, not behind it', async () => {
    jest.useFakeTimers();
    let api!: ToastApi;
    function Grab() {
      api = useToast();
      return null;
    }
    const ui = (open: boolean) => (
      <ToastProvider>
        <Grab />
        <Sheet visible={open} onClose={jest.fn()} testID="share">
          <RNText>Share</RNText>
        </Sheet>
      </ToastProvider>
    );
    const view = await render(ui(true));
    await act(async () => api.show({ message: 'Link copied', duration: Infinity }));
    expect(within(screen.getByTestId('share-modal')).getByText('Link copied')).toBeTruthy();

    // Closing hands it back to the screen at once, while the sheet's window fades away.
    await view.rerender(ui(false));
    expect(within(screen.getByTestId('share-modal')).queryByText('Link copied')).toBeNull();
    expect(screen.getByText('Link copied')).toBeTruthy();
    // Infinity: it stays until hidden.
    await later(60_000);
    expect(screen.getByText('Link copied')).toBeTruthy();
  });

  test('outside a provider it does nothing and does not throw', async () => {
    const { result } = await renderHook(() => useToast());
    expect(() => result.current.show({ message: 'Nobody sees this' })).not.toThrow();
    expect(() => result.current.hide()).not.toThrow();
    expect(screen.queryByText('Nobody sees this')).toBeNull();
  });
});

describe('useConfirm', () => {
  const setUp = async () => (await renderHook(() => useConfirm(), { wrapper: ConfirmProvider })).result;

  test('resolves true when confirmed', async () => {
    jest.useFakeTimers();
    const confirm = await setUp();
    let answer!: Promise<boolean>;
    await act(async () => {
      answer = confirm.current({ title: 'Leave group?', body: 'You can join again.', confirmLabel: 'Leave', destructive: true });
    });
    expect(screen.getByRole('header', { name: 'Leave group?' })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.common.cancel })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await expect(answer).resolves.toBe(true);
    await later(300);
    expect(screen.queryByText('Leave group?')).toBeNull();
  });

  test('resolves false from cancel, the veil or Android back', async () => {
    jest.useFakeTimers();
    const confirm = await setUp();
    // Returned in a box: an async function returning the promise itself would wait for the answer.
    const ask = async () => {
      const box: { answer?: Promise<boolean> } = {};
      await act(async () => {
        box.answer = confirm.current({ title: 'Delete draft?', confirmLabel: 'Delete', cancelLabel: 'Keep' });
      });
      return box;
    };

    const first = await ask();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep' }));
    await expect(first.answer).resolves.toBe(false);
    await later(300);

    const second = await ask();
    await fireEvent.press(screen.getByTestId('confirm-dialog-scrim', hidden));
    await expect(second.answer).resolves.toBe(false);
    await later(300);

    const third = await ask();
    await pressBack('confirm-dialog-modal');
    await expect(third.answer).resolves.toBe(false);
  });

  test('asks one question at a time', async () => {
    jest.useFakeTimers();
    const confirm = await setUp();
    let a!: Promise<boolean>;
    let b!: Promise<boolean>;
    await act(async () => {
      a = confirm.current({ title: 'First question', confirmLabel: 'Yes' });
      b = confirm.current({ title: 'Second question', confirmLabel: 'Yes' });
    });
    expect(screen.getByText('First question')).toBeTruthy();
    expect(screen.queryByText('Second question')).toBeNull();
    await fireEvent.press(screen.getByTestId('confirm-ok'));
    await expect(a).resolves.toBe(true);
    expect(screen.getByText('Second question')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-cancel'));
    await expect(b).resolves.toBe(false);
  });

  test('outside a provider the answer is always no', async () => {
    const { result } = await renderHook(() => useConfirm());
    await expect(result.current({ title: 'Anyone?', confirmLabel: 'Yes' })).resolves.toBe(false);
  });

  test('open questions are answered no when the provider goes away', async () => {
    const view = await renderHook(() => useConfirm(), { wrapper: ConfirmProvider });
    let answer!: Promise<boolean>;
    await act(async () => {
      answer = view.result.current({ title: 'Still there?', confirmLabel: 'Yes' });
    });
    await view.unmount();
    await expect(answer).resolves.toBe(false);
  });
});

describe('Confirmation', () => {
  test('success tap, the given texts and both actions; the veil closes with the secondary action', async () => {
    jest.useFakeTimers();
    const open = jest.fn();
    const done = jest.fn();
    await render(
      <Confirmation
        visible
        title="You're in!"
        body="We saved your place."
        primaryAction={{ label: 'Open chat', onPress: open }}
        secondaryAction={{ label: 'Done', onPress: done }}
      />,
    );
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
    expect(screen.getByRole('header', { name: "You're in!" })).toBeTruthy();
    expect(screen.getByText('We saved your place.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('confirmation-primary'));
    expect(open).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(done).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('confirmation-scrim', hidden));
    expect(done).toHaveBeenCalledTimes(2);
  });

  test('the check starts hidden and draws itself (circle-check)', async () => {
    jest.useFakeTimers();
    await render(<Confirmation visible title="Joined" primaryAction={{ label: 'OK', onPress: jest.fn() }} />);
    expect(svg('RNSVGCircle')).toHaveLength(1);
    const [check] = svg('RNSVGPath');
    expect((check.props as { strokeDashoffset?: number }).strokeDashoffset).toBeGreaterThan(8);
  });

  test('with reduced motion the check is simply there; ticket has no circle', async () => {
    reduceMotion();
    await render(<Confirmation visible icon="ticket" title="Booked" primaryAction={{ label: 'View booking', onPress: jest.fn() }} />);
    expect(svg('RNSVGCircle')).toHaveLength(0);
    // The Lucide ticket is drawn in paths too; the check is the one path with Lucide's check shape.
    const checks = svg('RNSVGPath').filter((path) => (path.props as { d?: string }).d === 'M9 12l2 2 4-4');
    expect(checks).toHaveLength(1);
    expect((checks[0].props as { strokeDashoffset?: number }).strokeDashoffset ?? 0).toBe(0);
  });

  test('without a secondary action or onClose only its button closes it', async () => {
    const primary = jest.fn();
    const view = await render(<Confirmation visible title="Booked" primaryAction={{ label: 'OK', onPress: primary }} testID="booked" />);
    await fireEvent.press(screen.getByTestId('booked-scrim', hidden));
    await pressBack('booked-modal');
    expect(primary).not.toHaveBeenCalled();

    const onClose = jest.fn();
    await view.rerender(<Confirmation visible title="Booked" primaryAction={{ label: 'OK', onPress: primary }} onClose={onClose} testID="booked" />);
    await pressBack('booked-modal');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

test.each(['Skeleton', 'EmptyState', 'ErrorState', 'Sheet', 'Dialog', 'Toast', 'useConfirm', 'Confirmation'])('%s has no hex or rgb colour of its own', (name) => {
  const source = readFileSync(join(__dirname, '..', 'src', 'ui', `${name}.tsx`), 'utf8');
  expect(source).not.toMatch(/(['"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\1/);
  expect(source).not.toMatch(/\brgba?\(/i);
});
