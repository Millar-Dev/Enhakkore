/* The redesign's shared parts (src/redesign), and that nothing in the app uses them yet. */
import { destinations, palettes } from '@enhakkore/design-tokens/redesign';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { getAnimatedStyle } from 'react-native-reanimated';
import { initI18n } from '@/core/i18n';
import * as motion from '../src/ui/motion';
import {
  AvatarStack, Button, Card, Chip, EmptyState, ErrorState, HoldButton, IconButton, Loading, MainTabBar, Notice, PickField, RedesignThemeProvider, Row, RowList, SearchField, Segments, Sheet, Stepper, Switch, Tabs, Tag, Text, TextField, ToggleButton,
} from '../src/redesign';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined), notificationAsync: jest.fn(async () => undefined), ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 'success', Warning: 'warning' } }));

const In = ({ children }: { children: ReactNode }) => <RedesignThemeProvider theme="light">{children}</RedesignThemeProvider>;
const show = (ui: ReactNode) => render(ui as never, { wrapper: In });
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const now = getAnimatedStyle as unknown as (e: unknown) => { width?: string; height?: number; transform?: { translateX?: number; translateY?: number; scale?: number }[] };
const laid = (x: number, width: number, height = 40) => ({ nativeEvent: { layout: { x, y: 0, width, height } } });
const people = ['Ash', 'Bex', 'Cai', 'Dee'].map((n) => ({ id: n, name: `${n} Sample` }));

beforeAll(() => initI18n('en'));
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('buttons', () => {
  it('keeps its name and ignores presses while it works', async () => {
    const press = jest.fn();
    await show(<Button busy onPress={press}>Join</Button>);
    const b = screen.getByRole('button', { name: 'Join' });
    expect(b.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await fireEvent.press(b);
    expect(press).not.toHaveBeenCalled();
  });

  it('says the unread count, and 99+ above ninety-nine', async () => {
    await show(<IconButton icon="messages-square" label="Chats" count={240} onPress={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Chats, 99+' })).toBeTruthy();
  });

  it('a toggle reports on and off, and turns round mid-way without a jump', async () => {
    const Like = () => { const [on, set] = useState(false); return <ToggleButton icon="bookmark" label="Save" on={on} onChange={set} testID="save" />; };
    await show(<Like />);
    const b = screen.getByTestId('save');
    await fireEvent.press(b);
    expect(screen.getByTestId('save').props.accessibilityState.checked).toBe(true);
    await wait(80);
    await fireEvent.press(screen.getByTestId('save'));
    expect(screen.getByTestId('save').props.accessibilityState.checked).toBe(false);
  });

  it('hold to delete: early release does nothing, a full second deletes once', async () => {
    const gone = jest.fn();
    await show(<HoldButton hint="Hold for one second" confirmLabel="Press again" onConfirm={gone} testID="hold">Hold to delete</HoldButton>);
    const b = () => screen.getByTestId('hold');
    await fireEvent(b(), 'pressIn');
    await wait(700);
    expect(parseFloat(now(screen.getByTestId('hold-bar', { includeHiddenElements: true })).width ?? '0')).toBeGreaterThan(40);
    await fireEvent(b(), 'pressOut');
    await fireEvent.press(b());
    await wait(1500);
    expect(gone).not.toHaveBeenCalled();
    await fireEvent(b(), 'pressIn');
    await wait(1050);
    await fireEvent(b(), 'pressOut');
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('hold to delete: with a screen reader it asks first', async () => {
    jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
    const gone = jest.fn();
    await show(<HoldButton hint="" confirmLabel="Press again" onConfirm={gone}>Delete</HoldButton>);
    await wait(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(gone).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Press again' }));
    expect(gone).toHaveBeenCalledTimes(1);
  });
});

describe('people', () => {
  it('a visitor never gets a face, a name or a way in, even if a list is passed by mistake', async () => {
    await show(<AvatarStack testID="who" viewer="visitor" people={people} total={12} noun="going" empty="None" onOpen={jest.fn()} />);
    expect(screen.getByTestId('who').props.accessibilityLabel).toBe('12 going');
    expect(JSON.stringify(screen.toJSON())).not.toMatch(/Sample|Ash/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a member hears the names and can open the list', async () => {
    const open = jest.fn();
    await show(<AvatarStack viewer="member" people={people} total={12} noun="going" empty="None" onOpen={open} />);
    await fireEvent.press(screen.getByRole('button', { name: '12 going: Ash Sample, Bex Sample, Cai Sample and 9 others' }));
    expect(open).toHaveBeenCalled();
  });

  it('with only a count from the server, only a count is shown', async () => {
    await show(<AvatarStack testID="who" viewer="member" total={7} noun="members" empty="None" />);
    expect(screen.getByTestId('who').props.accessibilityLabel).toBe('7 members');
  });
});

describe('tabs', () => {
  const items = [{ key: 'a', label: 'Activities' }, { key: 'b', label: 'Communities', count: 3 }, { key: 'c', label: 'Events' }] as const;
  it('the marker glides to the choice and can be turned round', async () => {
    const T = () => { const [k, set] = useState<'a' | 'b' | 'c'>('a'); return <Tabs testID="t" label="Explore" items={items} chosen={k} onChoose={set} />; };
    await show(<T />);
    const tab = (name: string) => screen.getByRole('tab', { name });
    const lay = async (name: string, x: number, w: number) => { let n = tab(name).parent; while (n && !n.props.onLayout) n = n.parent; await fireEvent(n!, 'layout', laid(x, w)); };
    await lay('Activities', 0, 80); await lay('Communities, 3', 100, 120); await lay('Events', 240, 60);
    await wait(50);
    const mark = () => now(screen.getByTestId('t-mark', { includeHiddenElements: true }));
    expect(mark()).toMatchObject({ width: 80, transform: [{ translateX: 0 }] });
    await fireEvent.press(tab('Events'));
    await wait(100);
    const mid = mark().transform![0].translateX!;
    expect(mid).toBeGreaterThan(5);
    expect(mid).toBeLessThan(240);
    await fireEvent.press(tab('Activities'));
    await wait(16);
    expect(Math.abs(mark().transform![0].translateX! - mid)).toBeLessThan(60);
    await wait(900);
    expect(mark().transform![0].translateX).toBeCloseTo(0, 0);
    expect(tab('Activities').props.accessibilityState.selected).toBe(true);
  });

  it('segments are one choice of a set, and chips are each on or off', async () => {
    await show(<><Segments label="Show" chosen="b" onChoose={jest.fn()} items={items} /><Chip on onToggle={jest.fn()}>Free</Chip></>);
    expect(screen.getByRole('radio', { name: 'Communities' }).props.accessibilityState.checked).toBe(true);
    expect(screen.getByRole('radio', { name: 'Events' }).props.accessibilityState.checked).toBe(false);
    expect(screen.getByRole('togglebutton', { name: 'Free' }).props.accessibilityState.checked).toBe(true);
  });

  it('the bottom bar has the six destinations, with Travel on its own', async () => {
    const go = jest.fn();
    await show(<MainTabBar current="explore" onChoose={go} counts={{ chats: 4 }} />);
    expect(screen.getAllByRole('tab').map((t) => t.props.accessibilityLabel)).toEqual(['Explore', 'Experiences', 'Chats, 4 unread', 'Travel', 'Impact', 'Predictions']);
    await fireEvent.press(screen.getByTestId('tab-travel'));
    expect(go).toHaveBeenCalledWith('travel');
    expect(destinations).toHaveLength(6);
  });
});

describe('sheet', () => {
  const at = () => now(screen.getByTestId('sheet')).transform![0].translateY!;
  const S = ({ open, onClose = jest.fn(), dismissible }: { open: boolean; onClose?: () => void; dismissible?: boolean }) => <Sheet open={open} onClose={onClose} dismissible={dismissible} title="Share"><Text>Inside</Text></Sheet>;
  it('rises, can be closed on the way up, and is gone once out of sight', async () => {
    const r = await show(<S open />);
    await fireEvent(screen.getByTestId('sheet'), 'layout', laid(0, 390, 300));
    await wait(80);
    const mid = at();
    expect(mid).toBeGreaterThan(5);
    expect(mid).toBeLessThan(300);
    await r.rerender(<S open={false} />);
    await wait(16);
    expect(Math.abs(at() - mid)).toBeLessThan(60);
    await wait(900);
    expect(screen.queryByText('Inside')).toBeNull();
  });

  it('closes from its button, the scrim, back and the escape gesture', async () => {
    const close = jest.fn();
    await show(<S open onClose={close} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('sheet-scrim', { includeHiddenElements: true }));
    await fireEvent(screen.getByTestId('sheet-modal'), 'requestClose');
    expect(close).toHaveBeenCalledTimes(3);
  });

  it('one that needs an answer has no way round it', async () => {
    const close = jest.fn();
    await show(<S open dismissible={false} onClose={close} />);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    await fireEvent(screen.getByTestId('sheet-modal'), 'requestClose');
    expect(close).not.toHaveBeenCalled();
  });

  it('with less motion it is simply there', async () => {
    jest.spyOn(motion, 'useReducedMotion').mockReturnValue(true);
    await show(<S open />);
    await fireEvent(screen.getByTestId('sheet'), 'layout', laid(0, 390, 300));
    await wait(16);
    expect(at()).toBeCloseTo(0, 0);
  });
});

describe('fields', () => {
  it('ties the error to the field', async () => {
    await show(<TextField label="Name" value="a" error="Use at least 3 letters" />);
    const f = screen.getByLabelText('Name');
    expect(f.props['aria-invalid']).toBe(true);
    expect(f.props.accessibilityHint).toBe('Use at least 3 letters');
    expect(screen.getByText('Use at least 3 letters')).toBeTruthy();
  });

  it('shows and hides a password', async () => {
    await show(<TextField label="Password" secureTextEntry value="x" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Hide password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  });

  it('searches once per pause and cancels the older search', async () => {
    const run = jest.fn();
    const F = () => { const [q, set] = useState(''); return <SearchField testID="q" label="Search" value={q} onChange={set} onSearch={run} />; };
    await show(<F />);
    for (const q of ['a', 'ar', 'aru']) await fireEvent.changeText(screen.getByTestId('q'), q);
    expect(run).not.toHaveBeenCalled();
    await wait(320);
    expect(run.mock.calls.map((c) => c[0])).toEqual(['aru']);
    await fireEvent.changeText(screen.getByTestId('q'), 'mwanza');
    await wait(320);
    expect(run.mock.calls[0][1].aborted).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    expect(run).toHaveBeenLastCalledWith('', expect.anything());
  });

  it('the switch, stepper and picker work and say their state', async () => {
    const on = jest.fn(); const n = jest.fn(); const pick = jest.fn();
    await show(<><Switch label="Reminders" on onChange={on} /><Stepper label="Seats" value={1} min={1} max={6} onChange={n} less="One fewer" more="One more" /><PickField label="City" placeholder="Choose" value={null} onChange={pick} options={[{ key: 'a', label: 'Arusha' }]} /></>);
    await fireEvent.press(screen.getByRole('switch', { name: 'Reminders' }));
    expect(on).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'One fewer' }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'One more' }));
    await fireEvent(screen.getByRole('adjustable', { name: 'Seats' }), 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(n.mock.calls).toEqual([[2], [2]]);
    await fireEvent.press(screen.getByRole('button', { name: 'City: Choose' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Arusha' }));
    expect(pick).toHaveBeenCalledWith('a');
  });
});

describe('cards, rows and states', () => {
  it('a card opens from anywhere, leaves out unknown facts, and its save button is separate', async () => {
    const open = jest.fn(); const save = jest.fn();
    await show(<Card width={200} title="Sample hike" facts={['Saturday', null, undefined, 'Arusha']} status="Confirmed" tag={<Tag tone="good">Confirmed</Tag>} onPress={open} action={<ToggleButton icon="bookmark" label="Save" on={false} onChange={save} />} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sample hike, Confirmed, Saturday, Arusha' }));
    await fireEvent.press(screen.getByRole('togglebutton', { name: 'Save' }));
    expect([open.mock.calls.length, save.mock.calls.length]).toEqual([1, 1]);
  });

  it('a row without an action is not a button', async () => {
    await show(<RowList title="Trip"><Row title="Starts" value="Saturday" /><Row title="Language" value="English" onPress={jest.fn()} /></RowList>);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByLabelText('Starts, Saturday')).toBeTruthy();
  });

  it('loading waits a moment, so a quick answer never flashes grey', async () => {
    await show(<Loading label="Loading" testID="l" />);
    expect(screen.getByTestId('l').children).toHaveLength(0);
    await wait(200);
    expect(screen.getByTestId('l').children).toHaveLength(1);
    expect(screen.getByTestId('l').props.accessibilityState.busy).toBe(true);
  });

  it('errors are announced and offer the way on; empty states are not alarms', async () => {
    const again = jest.fn();
    await show(<><ErrorState kind="offline" title="You are offline" action={{ label: 'Try again', onPress: again }} /><EmptyState icon="calendar" title="Nothing yet" /><Notice tone="bad" action={{ label: 'Resend', onPress: again }}>Not sent</Notice></>);
    expect(JSON.stringify(screen.toJSON()).match(/"accessibilityRole":"alert"/g)).toHaveLength(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Resend' }));
    expect(again).toHaveBeenCalledTimes(2);
  });
});

describe('theme', () => {
  it('light and dark share the same pink', async () => {
    const bg = async (theme: 'light' | 'dark') => {
      const r = await render(<RedesignThemeProvider theme={theme}><Button testID="b" onPress={jest.fn()}>Go</Button></RedesignThemeProvider>);
      let n = screen.getByTestId('b').parent;
      while (n && !StyleSheet.flatten(n.props.style)?.backgroundColor) n = n.parent;
      const c = StyleSheet.flatten(n!.props.style).backgroundColor;
      await r.unmount();
      return c;
    };
    expect(await bg('light')).toBe(palettes.light.accent);
    expect(await bg('dark')).toBe(await bg('light'));
  });
});

describe('kept apart from the app', () => {
  const root = path.resolve(__dirname, '..');
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => { const f = path.join(dir, e.name); return e.isDirectory() ? files(f) : /\.tsx?$/.test(f) ? [f] : []; });
  it('no screen or existing part imports the redesign or the test screen; only the light/dark choice is shared', () => {
    const own = path.join(root, 'src', 'redesign') + path.sep;
    const users = [...files(path.join(root, 'app')), ...files(path.join(root, 'src'))].filter((f) => !f.startsWith(own) && /(from|import|require)\W[^;\n]*(\/redesign|design-lab)/.test(fs.readFileSync(f, 'utf8').replace(/'(@\/redesign\/themeChoice|@enhakkore\/design-tokens\/redesign)'/g, '')));
    expect(users.map((f) => path.relative(root, f))).toEqual([]);
    expect(files(path.join(root, 'app')).some((f) => f.includes('design-lab'))).toBe(false);
  });
});
