/* The colour theme: the default, choosing one, the account, and what happens when an administrator switches one off. */
import { ApiError } from '@enhakkore/api-client';
import type { ThemeColors, ThemeName } from '@enhakkore/design-tokens';
import { colourThemes } from '@enhakkore/design-tokens/themes';
import { DEFAULT_THEME, THEME_IDS, THEMES, type ThemeId, type ThemeState } from '@enhakkore/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Appearance, AppState, StyleSheet, View } from 'react-native';
import { initI18n } from '../src/core/i18n';
import { availableThemes, chooseColourTheme, colourTheme, colourThemeMemberChanged, resetColourThemeForTests, syncColourTheme } from '../src/core/settings/colourTheme';
import { memoryStore, setStoreForTests, type KeyValueStore } from '../src/core/storage/store';
import { Badge as PlaceBadge } from '../src/features/experiences/ExperiencesScreen';
import { Badge as GamingBadge } from '../src/features/gaming/ui';
import { AppearanceCard } from '../src/features/settings/AppearanceCard';
import { ThemeSync } from '../src/features/settings/ThemeSync';
import { chooseTheme } from '../src/redesign/themeChoice';
import { buildTheme, Button, HeaderPanel, ThemeProvider, ToastProvider, useTheme } from '../src/ui';

const mockAvailable = jest.fn();
const mockMine = jest.fn();
const mockChoose = jest.fn();
jest.mock('../src/core/api', () => ({
  api: { themes: { available: (...a: unknown[]) => mockAvailable(...a), mine: (...a: unknown[]) => mockMine(...a), choose: (...a: unknown[]) => mockChoose(...a) } },
}));
let mockSession: { status: string; user: { id: string } | null };
jest.mock('../src/core/session/SessionProvider', () => ({ useSession: () => mockSession }));

const ALL = [...THEME_IDS];
const state = (over: Partial<ThemeState> = {}): ThemeState => ({ enabled: ALL, default: DEFAULT_THEME, version: 1, ...over });
const without = (id: ThemeId) => ALL.filter((x) => x !== id);
const offline = new TypeError('Network request failed');
const switchedOff = new ApiError(409, 'theme_unavailable', 'Not available');
const CHARCOAL = '#161616';

let store: KeyValueStore;
beforeAll(() => initI18n('en'));
beforeEach(() => {
  store = memoryStore();
  setStoreForTests(store);
  resetColourThemeForTests();
  mockSession = { status: 'signedOut', user: null };
  mockAvailable.mockReset().mockResolvedValue(state());
  mockMine.mockReset().mockResolvedValue(state({ mine: null }));
  mockChoose.mockReset().mockImplementation(async (theme: ThemeId) => state({ mine: theme }));
  jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
});
afterEach(async () => {
  await act(async () => chooseTheme('system'));
  jest.restoreAllMocks();
  setStoreForTests(null);
});

const Probe = () => {
  const t = useTheme();
  return <View testID="page" style={{ backgroundColor: t.colors.background }} accessibilityLabel={`${t.id}/${t.name}`} />;
};
const shown = () => screen.getByTestId('page').props.accessibilityLabel as string;
const App = () => (
  <ThemeProvider>
    <ToastProvider>
      <ThemeSync />
      <Probe />
      <AppearanceCard />
    </ToastProvider>
  </ThemeProvider>
);
const open = async () => {
  await render(<App />);
  await act(async () => undefined);
};
const comeBack = async (listener: jest.SpyInstance) => {
  await act(async () => { for (const [, tell] of listener.mock.calls) tell('active'); });
};
const colourOf = (node: { props: { style?: unknown } }, key: 'color' | 'backgroundColor' | 'borderColor') => (StyleSheet.flatten(node.props.style as never) as Record<string, string>)[key];

/** The fill of a button: PressableScale puts it on a view inside the one that takes the press. */
const fillOf = (node: { props: { style?: unknown }; children?: unknown[] }): string | undefined => {
  const own = colourOf(node, 'backgroundColor');
  if (own) return own;
  for (const child of node.children ?? []) {
    const found = typeof child === 'object' && child ? fillOf(child as typeof node) : undefined;
    if (found) return found;
  }
  return undefined;
};

describe('the default', () => {
  it('is Monochrome for someone new, in light and in dark', async () => {
    expect(colourTheme()).toBe('monochrome');
    await open();
    expect(shown()).toBe('monochrome/light');
    expect(colourOf(screen.getByTestId('page'), 'backgroundColor')).toBe('#FFFFFF');
    await fireEvent.press(screen.getByTestId('theme-dark'));
    expect(shown()).toBe('monochrome/dark');
    expect(colourOf(screen.getByTestId('page'), 'backgroundColor')).toBe(CHARCOAL);
  });

  it('is drawn without waiting for the server, and offline', async () => {
    mockAvailable.mockRejectedValue(offline);
    await open();
    expect(shown()).toBe('monochrome/light');
    expect(screen.getAllByTestId(/^colour-theme-/)).toHaveLength(ALL.length);
  });

  it('is not a choice: nothing is sent to a new member’s account', async () => {
    await syncColourTheme('amina');
    expect(mockChoose).not.toHaveBeenCalled();
    expect(colourTheme()).toBe('monochrome');
  });

  it('anything unknown in storage is Monochrome', () => {
    for (const bad of ['', 'blue', 'MONOCHROME', '{}']) {
      store.set('settings.colourTheme', bad);
      expect(colourTheme()).toBe('monochrome');
    }
  });
});

describe('every theme that exists', () => {
  it.each(THEMES.flatMap((t) => t.modes.map((mode) => [t.id, mode] as const)))('%s builds in %s, in its own colours', (id, mode) => {
    const theme = buildTheme(id, mode);
    expect([theme.id, theme.name]).toEqual([id, mode]);
    expect(theme.colors).toBe((colourThemes[id] as Partial<Record<ThemeName, ThemeColors>>)[mode]);
    expect(Object.values(theme.colors).every((c) => typeof c === 'string' && c.length > 3)).toBe(true);
    expect(Object.keys(theme.category)).toEqual(['food', 'stays', 'venues', 'attractions']);
  });
});

describe('red and green keep their meaning', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
  const isRed = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r! > g! * 1.4 && r! > b! * 1.4; };
  const isGreen = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return g! > r! * 1.3 && g! > b! * 1.1; };

  it.each(THEMES.flatMap((t) => t.modes.map((mode) => [t.id, mode] as const)))('%s in %s: signing out is red and verified is green, both readable', async (id, mode) => {
    await render(
      <ThemeProvider fixed={{ id, mode }}>
        <Button label="Sign out" variant="danger" onPress={jest.fn()} testID="out" />
        <Button label="Sign out that phone" variant="dangerOutline" onPress={jest.fn()} testID="other" />
        <PlaceBadge label="Verified place" verified />
        <GamingBadge label="Verified guild" tone="verified" />
      </ThemeProvider>,
    );
    const c = buildTheme(id, mode).colors;
    expect(fillOf(screen.getByTestId('out'))).toBe(c.danger);
    expect(colourOf(screen.getByText('Sign out that phone'), 'color')).toBe(c.danger);
    for (const words of ['Verified place', 'Verified guild']) expect(colourOf(screen.getByText(words), 'color')).toBe(c.success);
    expect([c.danger, c.success].map((x, i) => (i ? isGreen(x) : isRed(x)))).toEqual([true, true]);
    expect(contrast(c.onStatus, c.danger)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.danger, c.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.success, c.successSurface)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(THEMES.flatMap((t) => t.modes.map((mode) => [t.id, mode] as const)))('%s in %s: the main button shows on a dark panel', async (id, mode) => {
    await render(<ThemeProvider fixed={{ id, mode }}><HeaderPanel testID="panel"><Button label="Go" onPress={jest.fn()} testID="go" /></HeaderPanel></ThemeProvider>);
    expect(contrast(fillOf(screen.getByTestId('go'))!, colourOf(screen.getByTestId('panel'), 'backgroundColor')!)).toBeGreaterThanOrEqual(3);
  });
});

describe('choosing in Settings', () => {
  it('changes the colours at once, is saved on the phone and sent to the account', async () => {
    mockSession = { status: 'signedIn', user: { id: 'amina' } };
    await open();
    await fireEvent.press(screen.getByTestId('colour-theme-raspberry'));
    expect(shown()).toBe('raspberry/light');
    expect(store.getString('settings.colourTheme')).toBe('raspberry');
    await waitFor(() => expect(mockChoose).toHaveBeenCalledWith('raspberry'));
    expect(screen.getByTestId('colour-theme-raspberry').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('colour-theme-monochrome').props.accessibilityState.checked).toBe(false);
  });

  it('is still there after the app restarts', async () => {
    await chooseColourTheme('champagne-night', null);
    resetColourThemeForTests();
    let again: ThemeId | undefined;
    jest.isolateModules(() => {
      require('../src/core/storage/store').setStoreForTests(store);
      again = require('../src/core/settings/colourTheme').colourTheme();
    });
    expect(again).toBe('champagne-night');
  });

  it('works when the phone will not save, until the app closes', async () => {
    setStoreForTests({ ...store, getString: () => { throw new Error('locked'); }, set: () => { throw new Error('full'); } });
    await chooseColourTheme('raspberry', null);
    expect(colourTheme()).toBe('raspberry');
  });

  it('shows only the themes that are switched on', async () => {
    mockAvailable.mockResolvedValue(state({ enabled: ['monochrome', 'champagne-night'], version: 4 }));
    await open();
    expect(screen.getAllByTestId(/^colour-theme-/).map((n) => n.props.testID)).toEqual(['colour-theme-monochrome', 'colour-theme-champagne-night']);
    resetColourThemeForTests();
    expect(availableThemes()).toEqual(['monochrome', 'champagne-night']); // Also at the next start, before the server answers.
  });

  it('a theme that is always dark says so instead of offering Light', async () => {
    await open();
    await fireEvent.press(screen.getByTestId('theme-light'));
    await fireEvent.press(screen.getByTestId('colour-theme-midnight-horizon'));
    expect(shown()).toBe('midnight-horizon/dark');
    expect(screen.getByTestId('mode-only-dark')).toHaveTextContent(/Midnight Horizon is always dark/);
    expect(screen.queryByTestId('theme-light')).toBeNull();
    expect(Appearance.setColorScheme).toHaveBeenLastCalledWith('dark');
    // The light choice is kept for the themes that have one.
    await fireEvent.press(screen.getByTestId('colour-theme-monochrome'));
    expect(shown()).toBe('monochrome/light');
  });
});

describe('a theme that is switched off', () => {
  it('becomes Monochrome on the screen and in what is saved, and says so, when the app comes back to the front', async () => {
    mockSession = { status: 'signedIn', user: { id: 'amina' } };
    mockMine.mockResolvedValue(state({ mine: 'raspberry' }));
    const listener = jest.spyOn(AppState, 'addEventListener');
    listener.mockClear(); // React Native's own mock keeps the listeners of earlier tests.
    await open();
    expect(shown()).toBe('raspberry/light');

    mockMine.mockResolvedValue(state({ enabled: without('raspberry'), mine: 'monochrome', version: 2 }));
    await comeBack(listener);
    expect(shown()).toBe('monochrome/light');
    expect(store.getString('settings.colourTheme')).toBe('monochrome');
    expect(screen.queryByTestId('colour-theme-raspberry')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('theme-switched-off')).toHaveTextContent(/no longer available/));
    expect(mockChoose).not.toHaveBeenCalled(); // The server has already moved the account.
  });

  it('chosen just as it was switched off (409): Monochrome, a message, and the new list', async () => {
    mockSession = { status: 'signedIn', user: { id: 'amina' } };
    await open();
    mockChoose.mockRejectedValue(switchedOff);
    mockMine.mockResolvedValue(state({ enabled: without('raspberry'), mine: null, version: 2 }));
    await fireEvent.press(screen.getByTestId('colour-theme-raspberry'));
    await waitFor(() => expect(shown()).toBe('monochrome/light'));
    expect(screen.queryByTestId('colour-theme-raspberry')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('theme-switched-off')).toBeTruthy());
    expect(store.getString('settings.colourTheme')).toBe('monochrome');
  });
});

describe('the account and this phone', () => {
  it('the account’s own theme wins over the default and over a choice already sent', async () => {
    mockMine.mockResolvedValue(state({ mine: 'champagne-night' }));
    await syncColourTheme('amina');
    expect(colourTheme()).toBe('champagne-night');
    mockMine.mockResolvedValue(state({ mine: 'raspberry' })); // Changed on the website.
    await syncColourTheme('amina');
    expect(colourTheme()).toBe('raspberry');
    expect(mockChoose).not.toHaveBeenCalled();
  });

  it('a choice made before signing in goes to an account that has none', async () => {
    await chooseColourTheme('raspberry', null);
    await syncColourTheme('amina');
    expect(mockChoose).toHaveBeenCalledWith('raspberry');
    expect(colourTheme()).toBe('raspberry');
  });

  it('a choice made offline stays, and is sent at the next check even though the account says otherwise', async () => {
    mockChoose.mockRejectedValueOnce(offline);
    expect(await chooseColourTheme('raspberry', 'amina')).toBe('later');
    expect(colourTheme()).toBe('raspberry');
    mockMine.mockResolvedValue(state({ mine: 'champagne-night' }));
    await syncColourTheme('amina');
    expect(mockChoose).toHaveBeenCalledTimes(2);
    expect(colourTheme()).toBe('raspberry');
    await syncColourTheme('amina');
    expect(mockChoose).toHaveBeenCalledTimes(2); // Sent once.
  });

  it('is never given to the next member on the same phone', async () => {
    mockChoose.mockRejectedValueOnce(offline); // Even one that never reached Amina's account.
    await chooseColourTheme('raspberry', 'amina');
    colourThemeMemberChanged();
    await syncColourTheme(null);
    expect(colourTheme()).toBe('raspberry'); // Signing out leaves the phone as it looks.
    mockChoose.mockClear();
    await syncColourTheme('baraka');
    expect(mockChoose).not.toHaveBeenCalled();
    expect(colourTheme()).toBe('monochrome');
  });

  it('a slow answer never undoes a newer choice', async () => {
    let answer!: (s: ThemeState) => void;
    mockMine.mockReturnValue(new Promise<ThemeState>((ok) => { answer = ok; }));
    const slow = syncColourTheme('amina');
    await chooseColourTheme('raspberry', 'amina');
    answer(state({ mine: 'champagne-night' }));
    await slow;
    expect(colourTheme()).toBe('raspberry');
  });
});
