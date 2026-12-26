import { ApiError } from '@enhakkore/api-client';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { api } from '@/core/api';
import { askEmailConfirm } from '@/core/emailGate';
import { errorMessage } from '@/core/errors';
import { initI18n } from '@/core/i18n';
import { EmailConfirmSheetHost } from '@/features/account/EmailConfirmSheet';

/**
 * Owner decision 2B: a money, hosting or voting action on an unconfirmed account opens
 * "Confirm your email" over the same screen; the right code resolves true so the API
 * client repeats the action, and closing the sheet resolves false. Approved wording only.
 */
const mockSetUser = jest.fn();
jest.mock('@/core/session/SessionProvider', () => ({
  useSession: () => ({ user: { id: 'u1', email: 'member@test.local', emailVerified: false }, setUser: mockSetUser }),
}));
jest.mock('@/core/api', () => ({
  api: { auth: { sendEmailCode: jest.fn(async () => ({ ok: true })), verifyEmail: jest.fn() } },
}));

beforeAll(async () => {
  await initI18n('en');
});
beforeEach(() => {
  mockSetUser.mockClear();
  (api.auth.sendEmailCode as jest.Mock).mockClear();
  (api.auth.verifyEmail as jest.Mock).mockReset();
});

test('the right code confirms, updates the member and lets the action go ahead', async () => {
  (api.auth.verifyEmail as jest.Mock).mockResolvedValue({ ok: true, emailVerified: true });
  await render(<EmailConfirmSheetHost />);
  let answer: Promise<boolean> | undefined;
  await act(async () => {
    answer = askEmailConfirm();
  });
  expect(await screen.findByText('Confirm your email')).toBeTruthy();
  expect(screen.getByText('Type the 6-digit code we emailed to member@test.local.')).toBeTruthy();
  await waitFor(() => expect(api.auth.sendEmailCode).toHaveBeenCalledTimes(1));

  await fireEvent.changeText(screen.getByTestId('email-confirm-code'), '12 34 56');
  await act(async () => {
    await fireEvent.press(screen.getByTestId('email-confirm-submit'));
  });
  await expect(answer).resolves.toBe(true);
  expect(api.auth.verifyEmail).toHaveBeenCalledWith('123456');
  expect(mockSetUser).toHaveBeenCalledWith(expect.objectContaining({ emailVerified: true }));
});

test('a wrong code keeps the sheet open with the message; closing it gives false', async () => {
  (api.auth.verifyEmail as jest.Mock).mockRejectedValue(new ApiError(400, 'verify_invalid', 'x'));
  await render(<EmailConfirmSheetHost />);
  let answer: Promise<boolean> | undefined;
  await act(async () => {
    answer = askEmailConfirm();
  });
  await fireEvent.changeText(await screen.findByTestId('email-confirm-code'), '000000');
  await act(async () => {
    await fireEvent.press(screen.getByTestId('email-confirm-submit'));
  });
  expect(await screen.findByText('That code is not right. Check the latest email from Enhakkore.')).toBeTruthy();
  await act(async () => {
    await fireEvent.press(screen.getByTestId('email-confirm-sheet-close'));
  });
  await expect(answer).resolves.toBe(false);
  expect(mockSetUser).not.toHaveBeenCalled();
});

test('just after sign-up the one-minute wait is not shown as an error on opening', async () => {
  (api.auth.sendEmailCode as jest.Mock).mockRejectedValueOnce(new ApiError(429, 'verify_cooldown', 'Wait 60 seconds before asking for another code.'));
  await render(<EmailConfirmSheetHost />);
  await act(async () => {
    void askEmailConfirm();
  });
  await screen.findByText('Confirm your email');
  await waitFor(() => expect(api.auth.sendEmailCode).toHaveBeenCalled());
  expect(screen.queryByText('Wait a minute before asking for another code.')).toBeNull();
});

test('with the sheet closed, the refusal reads "Confirm your email" (no new wording)', async () => {
  expect(errorMessage(new ApiError(403, 'email_unconfirmed', 'Confirm your email address to continue.'))).toBe('Confirm your email');
  await initI18n('sw');
  expect(errorMessage(new ApiError(403, 'email_unconfirmed', 'x'))).toBe('Thibitisha barua pepe yako');
  await initI18n('en');
});
