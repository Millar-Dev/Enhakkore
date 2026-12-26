import { act, renderRouter, screen } from 'expo-router/testing-library';
import { Appearance, Platform } from 'react-native';
import { tokenStore } from '@/core/session/tokenStore';
import { memoryStore, setStoreForTests } from '@/core/storage/store';
import { chooseTheme } from '@/redesign';
import { barStyleFor, stackStatusBar } from '@/ui/statusBar';

/**
 * The colour of the phone's clock and signs follows the theme chosen in the app,
 * not only the phone's own light or dark setting.
 *
 * Regression (iPhone check, steps 21 and 23): with the phone set to light and a
 * dark theme chosen in the app, the clock stayed dark on a dark page. On iPhone
 * the navigation stack answers for the status bar, and its screens used "auto",
 * which follows the phone. The root stack now gives every screen the app's style.
 */

const mockOffline = { calls: 0 };
jest.mock('@/core/api', () => {
  (globalThis as { fetch: unknown }).fetch = () => {
    mockOffline.calls += 1;
    return Promise.reject(new TypeError('Network request failed'));
  };
  return jest.requireActual('@/core/api');
});
jest.mock('@/ui/BrandIntro', () => {
  const { useEffect } = jest.requireActual('react');
  return { BrandIntro: ({ onDone }: { onDone: () => void }) => { useEffect(() => onDone(), [onDone]); return null; } };
});

jest.setTimeout(30_000);

describe('which signs go with which page', () => {
  it('light signs on dark pages and over the opening, dark signs on light pages', () => {
    expect(barStyleFor('dark', false)).toBe('light');
    expect(barStyleFor('light', false)).toBe('dark');
    expect(barStyleFor('light', true)).toBe('light');
    expect(barStyleFor('dark', true)).toBe('light');
  });

  it('only iPhone screens are given the style; Android keeps its own path', () => {
    expect(stackStatusBar('light', 'ios')).toEqual({ statusBarStyle: 'light' });
    expect(stackStatusBar('dark', 'ios')).toEqual({ statusBarStyle: 'dark' });
    expect(stackStatusBar('light', 'android')).toEqual({});
  });
});

describe('the real app on iPhone (phone set to light)', () => {
  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    setStoreForTests(memoryStore());
    jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  async function settle() {
    for (let i = 0; i < 10; i++) await act(async () => { await jest.advanceTimersByTimeAsync(50); });
  }
  /** The status-bar style each screen of the native stacks asks the iPhone for (the root stack and the sign-in stack inside it). */
  const styles = () => (JSON.stringify(screen.toJSON()).match(/"statusBarStyle":"?\w*/g) ?? []).map((m) => m.replace(/.*:"?/, ''));

  it('follows the theme chosen in the app, including while it is switched', async () => {
    expect(Platform.OS).toBe('ios');
    await tokenStore.set(null);
    // A dark theme on a phone set to light: the failing case on the iPhone check.
    chooseTheme('dark');
    const app = await renderRouter('app', { initialUrl: '/' });
    await settle();
    try {
      const first = styles();
      expect(first.length).toBeGreaterThanOrEqual(2); // the root screen and the sign-in screen inside it
      expect(first).toEqual(first.map(() => 'light'));

      await act(async () => chooseTheme('light'));
      await settle();
      expect(styles()).toEqual(first.map(() => 'dark'));

      await act(async () => chooseTheme('dark'));
      await settle();
      expect(styles()).toEqual(first.map(() => 'light'));

      // System follows the phone, which is light here.
      await act(async () => chooseTheme('system'));
      await settle();
      expect(styles()).toEqual(first.map(() => 'dark'));
    } finally {
      // Unmounted here: left to the automatic clean-up after a theme change, Jest never finishes.
      await act(async () => app.unmount());
    }
  });
});
