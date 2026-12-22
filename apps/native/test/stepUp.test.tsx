import { ApiError } from '@enhakkore/api-client';
import { forgetStepUp } from '@enhakkore/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { initI18n } from '@/core/i18n';
import { SettingsScreen } from '../src/features/settings/SettingsScreen';

/**
 * A6: signing other devices out needs a recent sign-in. When the API answers
 * `reauth_required`, Settings asks for the password in a sheet (and the
 * authenticator code when the server asks), then retries with X-Reauth.
 */
const mockSignOut = jest.fn();
const mockReauth = jest.fn();
const mockNow = new Date().toISOString();

jest.mock('@/core/api', () => ({
  api: {
    settings: {
      privacy: async () => ({ readReceipts: true, friendLocation: false }),
      blocked: async () => [],
      devices: async () => ({
        items: [
          { id: 's-here', userAgent: 'enhakkore-app/1.0.0 (android)', createdAt: mockNow, lastSeenAt: mockNow, current: true },
          { id: 's-laptop', userAgent: 'Mozilla/5.0 (Windows NT 10.0)', createdAt: mockNow, lastSeenAt: mockNow, current: false },
          { id: 's-tablet', userAgent: 'Mozilla/5.0 (iPad)', createdAt: mockNow, lastSeenAt: mockNow, current: false },
        ],
      }),
      setPrivacy: jest.fn(),
      unblock: jest.fn(),
      signOutDevice: (...a: unknown[]) => mockSignOut(...a),
    },
    auth: { reauth: (...a: unknown[]) => mockReauth(...a) },
  },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedOut', user: null }) }));
jest.mock('@/core/session/tokenStore', () => ({ tokenStore: { get: async () => 'session-token', set: jest.fn() } }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() } }));

const reauthRequired = () => new ApiError(403, 'reauth_required', 'For your security, confirm it is you.');
const stepUpToken = { reauthToken: 'step-up-1', expiresAt: new Date(Date.now() + 600_000).toISOString() };

async function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <SettingsScreen />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('settings-sign-out-others')).toBeTruthy());
}

beforeAll(() => initI18n('en'));
beforeEach(() => {
  forgetStepUp();
  mockSignOut.mockReset();
  mockReauth.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('signing other devices out (step-up)', () => {
  it('asks for the password on reauth_required, then retries with the X-Reauth token', async () => {
    mockSignOut.mockRejectedValueOnce(reauthRequired()).mockResolvedValueOnce({ ok: true });
    mockReauth.mockResolvedValueOnce(stepUpToken);
    await show();
    expect(screen.queryByTestId('step-up-password')).toBeNull();

    await fireEvent.press(screen.getByTestId('settings-sign-out-others'));
    await waitFor(() => expect(screen.getByTestId('step-up-password')).toBeTruthy());
    expect(screen.queryByTestId('step-up-code')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('step-up-password'), 'my password');
    await fireEvent.press(screen.getByTestId('step-up-confirm'));

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(2));
    expect(mockReauth).toHaveBeenCalledWith({ password: 'my password' }, 'session-token');
    expect(mockSignOut.mock.calls[0]).toEqual(['others', undefined]);
    expect(mockSignOut.mock.calls[1]).toEqual(['others', { 'X-Reauth': 'step-up-1' }]);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('asks for the authenticator code when two-factor is on (as Change password does)', async () => {
    mockSignOut.mockRejectedValueOnce(reauthRequired()).mockResolvedValueOnce({ ok: true });
    mockReauth.mockRejectedValueOnce(new ApiError(401, 'two_factor_required', 'Enter the 6-digit code.')).mockResolvedValueOnce(stepUpToken);
    await show();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Sign out' })[0]!);
    await waitFor(() => expect(screen.getByTestId('step-up-password')).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('step-up-password'), 'pw');
    await fireEvent.press(screen.getByTestId('step-up-confirm'));

    await waitFor(() => expect(screen.getByTestId('step-up-code')).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('step-up-code'), '12 34 56');
    await fireEvent.press(screen.getByTestId('step-up-confirm'));

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(2));
    expect(mockReauth).toHaveBeenLastCalledWith({ password: 'pw', code: '123456' }, 'session-token');
    expect(mockSignOut.mock.calls[1]).toEqual(['s-laptop', { 'X-Reauth': 'step-up-1' }]);
  });

  it('a wrong password shows why and asks again', async () => {
    mockSignOut.mockRejectedValueOnce(reauthRequired()).mockResolvedValueOnce({ ok: true });
    mockReauth.mockRejectedValueOnce(new ApiError(400, 'bad_request', 'Your password is not correct.')).mockResolvedValueOnce(stepUpToken);
    await show();
    await fireEvent.press(screen.getByTestId('settings-sign-out-others'));
    await waitFor(() => expect(screen.getByTestId('step-up-password')).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('step-up-password'), 'wrong');
    await fireEvent.press(screen.getByTestId('step-up-confirm'));
    await waitFor(() => expect(screen.getByText('Your password is not correct.')).toBeTruthy());
    await fireEvent.changeText(screen.getByTestId('step-up-password'), 'right');
    await fireEvent.press(screen.getByTestId('step-up-confirm'));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(2));
  });

  it('cancelling the sheet signs nothing out and shows no error', async () => {
    mockSignOut.mockRejectedValueOnce(reauthRequired());
    await show();
    await fireEvent.press(screen.getByTestId('settings-sign-out-others'));
    await waitFor(() => expect(screen.getByTestId('step-up-cancel')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('step-up-cancel'));
    await waitFor(() => expect(screen.queryByTestId('step-up-password')).toBeNull());
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockReauth).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('no sheet when the session is a recent sign-in', async () => {
    mockSignOut.mockResolvedValueOnce({ ok: true });
    await show();
    await fireEvent.press(screen.getByTestId('settings-sign-out-others'));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('step-up-password')).toBeNull();
    expect(mockReauth).not.toHaveBeenCalled();
  });
});
