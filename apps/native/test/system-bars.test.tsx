import { act, render } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { REPEATS, SystemBars } from '../src/ui/SystemBars';

const mockSent: string[] = [];
jest.mock('expo-status-bar', () => {
  const React = jest.requireActual('react');
  return {
    StatusBar: ({ style }: { style: string }) => {
      React.useEffect(() => { mockSent.push(style); }, [style]);
      return null;
    },
  };
});

describe('the colour of the phone\'s clock', () => {
  const os = Platform.OS;
  let front: (state: string) => void = () => undefined;
  const remove = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers();
    mockSent.length = 0;
    remove.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      front = listener as (state: string) => void;
      return { remove } as never;
    });
  });
  afterEach(() => {
    Platform.OS = os;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  const wait = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };

  test('Android is told again after its launch screen goes, and when the app comes back', async () => {
    Platform.OS = 'android';
    const view = await render(<SystemBars style="dark" />);
    expect(mockSent).toEqual(['dark']);
    for (const ms of REPEATS) await wait(ms);
    expect(mockSent).toEqual(['dark', 'dark', 'dark', 'dark']);
    await act(async () => front('background'));
    expect(mockSent).toHaveLength(4);
    await act(async () => front('active'));
    expect(mockSent).toHaveLength(5);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
  });

  test('a new theme is sent at once', async () => {
    Platform.OS = 'android';
    const view = await render(<SystemBars style="dark" />);
    await view.rerender(<SystemBars style="light" />);
    expect(mockSent).toEqual(['dark', 'light']);
    await view.unmount();
  });

  test('iPhone needs no repeat', async () => {
    Platform.OS = 'ios';
    const view = await render(<SystemBars style="dark" />);
    await wait(5000);
    expect(mockSent).toEqual(['dark']);
    await view.unmount();
  });
});
