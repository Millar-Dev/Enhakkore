import type { HolderTicket, MoneyBack } from '@enhakkore/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { i18n, initI18n } from '@/core/i18n';
import { DeleteAccountScreen } from '@/features/account/DeleteAccountScreen';
import { MyExperiencesScreen } from '@/features/account/MyExperiencesScreen';
import { PaymentsScreen } from '@/features/account/PaymentsScreen';
import { TicketNotes } from '@/features/happenings/TicketNotes';

/** Tickets (repair 2, part B): what the holder reads, in the words the owner approved in both languages. */
const mockGet = jest.fn();
const mockBefore = jest.fn();
const mockDelete = jest.fn();
jest.mock('@/core/api', () => ({
  client: { get: (path: string) => mockGet(path) },
  api: { me: { beforeDeleteAccount: () => mockBefore(), deleteAccount: (...a: unknown[]) => mockDelete(...a) } },
}));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn', user: { name: 'Sample Guest' }, signOut: jest.fn() }) }));

const back = (over: Partial<MoneyBack> = {}): MoneyBack => ({ currency: 'TZS', owed: 0, checking: 0, returned: 0, kept: 0, returnedAt: null, ...over });
const ticket = (over: Partial<HolderTicket> = {}): HolderTicket => ({
  reference: 'ENH-SAMPLE', status: 'CONFIRMED', closed: false, eventCancelled: false, eventMessage: null, validQuantity: 2, originalQuantity: 2,
  currentValue: 60_000, toPay: 0, currency: 'TZS', reopenedWithOwedMoney: false, moneyBack: null, ...over,
});
const show = async (node: React.ReactElement, language = 'en') => {
  await i18n.changeLanguage(language);
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>{node}</QueryClientProvider>);
};

beforeAll(async () => { await initI18n('en'); });
beforeEach(() => jest.clearAllMocks());
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('the ticket on the event page', () => {
  it('says nothing about a ticket that stands as it was bought', async () => {
    await show(<TicketNotes tickets={[ticket()]} />);
    expect(screen.queryByTestId('ticket-note')).toBeNull();
  });

  it.each([
    ['cancelled', { closed: true, status: 'CANCELLED', moneyBack: back({ owed: 60_000 }) }, ['Tiketi yako imeghairiwa.', 'Unastahili kurudishiwa TZS 60,000.']],
    ['event cancelled', { closed: true, status: 'CANCELLED', eventCancelled: true, eventMessage: 'The hall is closed.' }, ['Tukio hili limeghairiwa. Tiketi yako haitumiki tena.', 'The hall is closed.']],
    ['reopened with owed money', { reopenedWithOwedMoney: true }, ['Tiketi yako imefunguliwa tena. Kama ulivyokubali, pesa zako tulizopaswa kukurudishia zimetumika kulipia tiketi hii.']],
    ['some cancelled, not fully paid', { validQuantity: 2, originalQuantity: 3, toPay: 20_000 }, ['Tiketi 2 kati ya 3 ulizonunua bado zinatumika.', 'Bado unatakiwa kulipa TZS 20,000.']],
  ])('uses the approved Swahili: %s', async (_, over, lines) => {
    await show(<TicketNotes tickets={[ticket(over)]} />, 'sw');
    for (const line of lines) expect(screen.getByText(line)).toBeTruthy();
  });

  it('a whole-event cancellation is never told as one person’s cancellation', async () => {
    await show(<TicketNotes tickets={[ticket({ closed: true, status: 'CANCELLED', eventCancelled: true })]} />);
    expect(screen.getByText('This event was cancelled. Your ticket is no longer valid.')).toBeTruthy();
    expect(screen.queryByText('Your ticket was cancelled.')).toBeNull();
  });

  it('money being checked is never called returned', async () => {
    await show(<TicketNotes tickets={[ticket({ closed: true, status: 'CANCELLED', moneyBack: back({ checking: 60_000 }) })]} />);
    expect(screen.getByText('A refund of TZS 60,000 has been recorded and is being checked.')).toBeTruthy();
    expect(screen.queryByText(/returned\./)).toBeNull();
  });
});

it('My experiences and Payments show the ticket money, and a ticket opens its event', async () => {
  const closed = ticket({ closed: true, status: 'CANCELLED', moneyBack: back({ owed: 60_000 }) });
  mockGet.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/account/payments'
        ? { paid: [], due: [], returns: [{ ...back({ owed: 60_000 }), bookingReference: 'ENH-SAMPLE', title: 'Sample concert', image: null, href: '/events/sample-concert' }] }
        : { upcoming: [{ kind: 'Event', title: 'Sample concert', href: '/events/sample-concert', startsAt: null, status: 'CANCELLED', reference: 'ENH-SAMPLE', ticket: closed }], past: [], teams: [], communities: [], eventPlans: [], published: [], savedCount: 0 },
    ),
  );
  await show(<MyExperiencesScreen />, 'sw');
  expect(await screen.findByText(/Tiketi yako imeghairiwa\. Unastahili kurudishiwa TZS 60,000\./)).toBeTruthy();
  await screen.unmount();
  await show(<PaymentsScreen />);
  await waitFor(() => expect(screen.getByTestId('payments-tab-returns')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('payments-tab-returns'));
  await fireEvent.press(await screen.findByTestId('payment-return-ENH-SAMPLE'));
  expect(String((router.push as jest.Mock).mock.calls[0][0])).toContain('sample-concert');
});

describe('deleting the account', () => {
  it('says first that money is still owed, and which phone is used, in the approved Swahili', async () => {
    mockBefore.mockResolvedValue({ owed: [{ currency: 'TZS', amount: 60_000 }], owedOnTicket: true, paidTickets: 0, paidTrips: 0 });
    await show(<DeleteAccountScreen />, 'sw');
    expect(await screen.findByText('Enhakkore bado inapaswa kukurudishia TZS 60,000. Hata ukifuta akaunti yako, bado unastahili kurudishiwa pesa hizi.')).toBeTruthy();
    expect(screen.getByText('Timu itatumia namba ya simu iliyo kwenye tiketi yako.')).toBeTruthy();
  });

  it('names one paid ticket and one paid trip in the approved Swahili', async () => {
    mockBefore.mockResolvedValue({ owed: [], owedOnTicket: false, paidTickets: 1, paidTrips: 1 });
    await show(<DeleteAccountScreen />, 'sw');
    expect(await screen.findByText(/Bado una tiketi 1 uliyolipia\. Kufuta akaunti yako hakuighairi tiketi hiyo\. Bado una safari 1 uliyolipia\. Kufuta akaunti yako hakuighairi safari hiyo\./)).toBeTruthy();
  });

  it('the phone line is for tickets only, and nothing is shown when nothing is owed or paid', async () => {
    mockBefore.mockResolvedValue({ owed: [{ currency: 'USD', amount: 25_050 }], owedOnTicket: false, paidTickets: 0, paidTrips: 1 });
    await show(<DeleteAccountScreen />);
    expect(await screen.findByText(/Enhakkore still has to return .*250\.50 to you\. Even if you delete your account/)).toBeTruthy();
    expect(screen.queryByText('The team will use the phone number on your ticket.')).toBeNull();
    expect(screen.getByText('You still have 1 paid trip. Deleting your account does not cancel it.')).toBeTruthy();
    await screen.unmount();
    mockBefore.mockResolvedValue({ owed: [], owedOnTicket: false, paidTickets: 0, paidTrips: 0 });
    await show(<DeleteAccountScreen />);
    await waitFor(() => expect(mockBefore).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('delete-account-owed')).toBeNull();
  });

  it('can still be done when that check fails', async () => {
    mockBefore.mockRejectedValue(new Error('offline'));
    await show(<DeleteAccountScreen />);
    await waitFor(() => expect(mockBefore).toHaveBeenCalled());
    expect(screen.getByText(i18n.t('deleteAccount.confirm'))).toBeTruthy();
    expect(screen.queryByTestId('delete-account-owed')).toBeNull();
  });
});
