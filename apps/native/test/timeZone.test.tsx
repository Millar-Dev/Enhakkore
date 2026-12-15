/* Time zone (Phase 2): the phone's zone, the X-Time-Zone header, the picker's rows, the optimistic save and the setting itself. */
import type { PublicUser } from '@enhakkore/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { getCalendars } from 'expo-localization';
import { createClient } from '@enhakkore/api-client';
import { initI18n } from '@/core/i18n';
import { saveTimeZone, effectiveTimeZone } from '@/core/settings/timeZone';
import { deviceTimeZone, resetDeviceTimeZone } from '@/core/timeZone';
import { currentSummary, zoneRows } from '@/features/timeZone/model';
import { TimeZoneSetting } from '@/features/timeZone/TimeZoneSetting';
import { ToastProvider } from '@/ui/Toast';

const mockUpdate = jest.fn();
jest.mock('@/core/api', () => ({ api: { me: { update: (...a: unknown[]) => mockUpdate(...a) } } }));
let mockUser: PublicUser | null = null;
const mockSetUser = jest.fn((next: PublicUser) => {
  mockUser = next;
});
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn', user: mockUser, setUser: mockSetUser }) }));
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined), notificationAsync: jest.fn(async () => undefined), ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 'success', Warning: 'warning' } }));

const calendars = getCalendars as unknown as jest.Mock;
const user = (timeZone: string | null): PublicUser => ({ id: 'u1', name: 'Asha', email: 'a@x.test', role: 'TRAVELER', status: 'ACTIVE', avatarUrl: null, country: null, city: null, bio: null, createdAt: '2026-01-01T00:00:00.000Z', organizerId: null, timeZone });
const WINTER = new Date('2026-12-15T12:00:00Z');

beforeAll(() => initI18n('en'));
beforeEach(() => {
  jest.clearAllMocks();
  resetDeviceTimeZone();
  calendars.mockImplementation(() => [{ timeZone: 'Europe/London' }]);
});

describe('deviceTimeZone (expo-localization → Hermes Intl → Dar es Salaam)', () => {
  test('uses the operating system zone from expo-localization', () => {
    expect(deviceTimeZone()).toBe('Europe/London');
  });
  test('falls back to the engine zone when expo-localization has none, throws or returns junk', () => {
    const engine = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    for (const impl of [() => [], () => [{ timeZone: null }], () => [{ timeZone: '+03:00' }], () => { throw new Error('no module'); }]) {
      resetDeviceTimeZone();
      calendars.mockImplementation(impl);
      expect(deviceTimeZone()).toBe(effectiveTimeZone(engine));
    }
  });
  test('is read at most once a minute, then again (travel without restarting)', () => {
    expect(deviceTimeZone(1_000)).toBe('Europe/London');
    calendars.mockImplementation(() => [{ timeZone: 'Asia/Tokyo' }]);
    expect(deviceTimeZone(30_000)).toBe('Europe/London');
    expect(deviceTimeZone(62_000)).toBe('Asia/Tokyo');
  });
});

describe('X-Time-Zone header', () => {
  test('the app client sends the phone zone on every request', async () => {
    const calls: Array<Record<string, string>> = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      calls.push(init.headers as Record<string, string>);
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const client = createClient({ baseUrl: 'https://x.test', tokens: { get: () => null, set: () => undefined }, fetchImpl, timeZone: () => deviceTimeZone() });
    await client.get('/public/time-zone');
    expect(calls[0]['X-Time-Zone']).toBe('Europe/London');
  });
  test('core/api wires deviceTimeZone into the client', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../src/core/api.ts'), 'utf8');
    expect(source).toMatch(/timeZone:\s*\(\)\s*=>\s*deviceTimeZone\(\)/);
  });
});

describe('picker rows (same rules as the website)', () => {
  const automaticTitle = 'Automatic (detected: Europe/London)';
  test('Automatic first and selected while nothing is saved, with offset and local time', () => {
    const rows = zoneRows({ query: '', saved: null, detected: 'Europe/London', automaticTitle, now: WINTER });
    expect(rows[0]).toMatchObject({ key: 'automatic', id: null, title: automaticTitle, subtitle: 'Europe/London', offset: 'UTC', time: '12:00', selected: true });
    expect(rows[1].id).toBe('Africa/Dar_es_Salaam');
    expect(rows.filter((r) => r.selected)).toHaveLength(1);
  });
  test('a saved zone is the one selected', () => {
    const rows = zoneRows({ query: '', saved: 'Asia/Tokyo', detected: 'Europe/London', automaticTitle, now: WINTER });
    expect(rows.filter((r) => r.selected).map((r) => r.id)).toEqual(['Asia/Tokyo']);
    expect(rows.find((r) => r.id === 'Asia/Tokyo')).toMatchObject({ offset: 'UTC+9', time: '21:00', subtitle: 'Asia/Tokyo' });
  });
  test('a saved zone that is not in the list (chosen elsewhere) still shows, selected', () => {
    const rows = zoneRows({ query: '', saved: 'America/Argentina/Cordoba', detected: 'Europe/London', automaticTitle, now: WINTER });
    expect(rows[1]).toMatchObject({ id: 'America/Argentina/Cordoba', title: 'Cordoba (America/Argentina)', selected: true });
  });
  test('searching hides Automatic and filters by city, country or offset', () => {
    expect(zoneRows({ query: 'new york', saved: null, detected: 'Europe/London', automaticTitle, now: WINTER }).map((r) => r.id)).toEqual(['America/New_York']);
    expect(zoneRows({ query: 'tanzania', saved: null, detected: 'Europe/London', automaticTitle, now: WINTER }).map((r) => r.id)).toEqual(['Africa/Dar_es_Salaam']);
    expect(zoneRows({ query: 'utc+9', saved: null, detected: 'Europe/London', automaticTitle, now: WINTER }).map((r) => r.id)).toContain('Asia/Tokyo');
    expect(zoneRows({ query: 'nowhere', saved: null, detected: 'Europe/London', automaticTitle, now: WINTER })).toEqual([]);
  });
  test('summary for the card', () => {
    expect(currentSummary(null, 'Australia/Sydney', WINTER)).toEqual({ automatic: true, zone: 'Australia/Sydney', name: 'Sydney, Canberra, Australia (NSW/ACT)', offset: 'UTC+11', time: '23:00' });
    expect(currentSummary('America/New_York', 'Australia/Sydney', WINTER)).toMatchObject({ automatic: false, zone: 'America/New_York', offset: 'UTC−5', time: '07:00' });
    expect(currentSummary('+03:00', 'Asia/Tokyo', WINTER).automatic).toBe(true);
  });
});

describe('saveTimeZone (optimistic)', () => {
  test('shows the new value at once, then keeps the account answer', async () => {
    const setUser = jest.fn();
    const update = jest.fn(async () => user('Asia/Tokyo'));
    await expect(saveTimeZone('asia/tokyo', user(null), setUser, update)).resolves.toBe('Asia/Tokyo');
    expect(setUser.mock.calls[0][0].timeZone).toBe('Asia/Tokyo');
    expect(update).toHaveBeenCalledWith({ timeZone: 'Asia/Tokyo' });
  });
  test('Automatic sends null', async () => {
    const update = jest.fn(async () => user(null));
    await expect(saveTimeZone(null, user('Asia/Tokyo'), jest.fn(), update)).resolves.toBeNull();
    expect(update).toHaveBeenCalledWith({ timeZone: null });
  });
  test('a failed save puts the previous value back', async () => {
    const setUser = jest.fn();
    const update = jest.fn(async () => {
      throw new Error('offline');
    });
    await expect(saveTimeZone('Asia/Tokyo', user('Europe/London'), setUser, update)).rejects.toThrow('offline');
    expect(setUser.mock.calls.map((c) => c[0].timeZone)).toEqual(['Asia/Tokyo', 'Europe/London']);
  });
  test('an invalid zone never reaches the API', async () => {
    const update = jest.fn();
    await expect(saveTimeZone('+03:00', user(null), jest.fn(), update)).rejects.toThrow('invalid_time_zone');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('TimeZoneSetting', () => {
  const renderIt = () => render(<ToastProvider><TimeZoneSetting /></ToastProvider>);

  test('shows Automatic with the detected zone, opens the sheet, searches, chooses and returns to Automatic', async () => {
    mockUser = user(null);
    mockUpdate.mockImplementation(async (patch: { timeZone: string | null }) => user(patch.timeZone));
    const view = await renderIt();
    expect(screen.getByTestId('time-zone-value')).toHaveTextContent('Automatic');
    expect(screen.getByText(/Europe\/London · UTC/)).toBeTruthy();

    fireEvent.press(screen.getByTestId('time-zone-card'));
    expect(await screen.findByText('Automatic (detected: Europe/London)')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('time-zone-search'), 'tokyo');
    fireEvent.press(await screen.findByTestId('time-zone-row-Asia/Tokyo'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ timeZone: 'Asia/Tokyo' }));
    // Optimistic: the session user changed before the API answered.
    expect(mockSetUser.mock.calls[0][0].timeZone).toBe('Asia/Tokyo');

    view.rerender(<ToastProvider><TimeZoneSetting /></ToastProvider>);
    expect(screen.getByTestId('time-zone-value')).toHaveTextContent('Tokyo, Japan');

    fireEvent.press(screen.getByTestId('time-zone-card'));
    fireEvent.press(await screen.findByTestId('time-zone-row-automatic'));
    await waitFor(() => expect(mockUpdate).toHaveBeenLastCalledWith({ timeZone: null }));
    await act(async () => undefined);
    await view.unmount();
  });
});
