import type { TripApplication, TripDetail, TripPaymentInfo } from '@enhakkore/api-client';
import type { MoneyBack } from '@enhakkore/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { i18n, initI18n } from '@/core/i18n';
import { TripBookingScreen } from '@/features/bookings/TripBookingScreen';
import { TripApplyScreen } from '@/features/travel/TripApplyScreen';

/**
 * Amounts on the trip screens (repair 1). The server takes a receipt in minor
 * units: cents for dollars, whole shillings. The form used to show and send
 * the bare number, so "250" for a $250 trip arrived as $2.50, and a deposit
 * set in shillings was shown as dollars on a dollar price.
 */
const mockApplication = jest.fn();
const mockPayment = jest.fn();
const mockSend = jest.fn();
const mockTrip = jest.fn();
jest.mock('@/core/api', () => ({
  api: {
    bookings: { application: () => mockApplication(), payment: () => mockPayment(), sendReceipt: (...a: unknown[]) => mockSend(...a) },
    travel: { trip: () => mockTrip() },
  },
}));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn', user: { name: 'Sample Traveller', phone: '+255 700 333 888' } }) }));

function booking(currency: string, total: number, over: Partial<TripApplication> = {}): TripApplication {
  return {
    reference: 'ENH-SAMPLE', status: 'PENDING_PAYMENT', paymentStatus: 'AWAITING_PAYMENT', travellers: [{ fullName: 'Sample Traveller' }], priceTier: null,
    totalAmount: total, amountPaid: 0, currency, createdAt: '2026-12-01T00:00:00.000Z', cancelReason: null,
    trip: { title: 'Sample trip', slug: 'sample-trip', heroImage: null, cancellationPolicy: null },
    departure: { startDate: '2027-03-01', endDate: '2027-03-04' }, groupId: null, ...over,
  };
}
function payment(currency: string, total: number, deposit: number | null, over: Partial<TripPaymentInfo> = {}): TripPaymentInfo {
  return {
    reference: 'ENH-SAMPLE', status: 'PENDING_PAYMENT', paymentStatus: 'AWAITING_PAYMENT', paymentStatusLabel: 'Awaiting payment',
    summary: { total, deposit, balanceAfterDeposit: deposit === null ? null : total - deposit, paid: 0, outstanding: total, depositOutstanding: deposit, currency },
    mobileMoney: { available: false, provider: 'none', note: null },
    methods: [{ name: 'Sample bank', kind: 'BANK', provider: null, accountName: null, accountNumber: null, instructions: null, referenceFormat: null, currencies: [currency] }],
    receipts: [], ...over,
  };
}

let client: QueryClient;
async function show(node: React.ReactElement) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
async function openReceipt(currency: string, total: number, deposit: number | null) {
  mockApplication.mockResolvedValue(booking(currency, total));
  mockPayment.mockResolvedValue(payment(currency, total, deposit));
  await show(<TripBookingScreen reference="ENH-SAMPLE" />);
  await screen.findByTestId('receipt-amount');
}
/** Types an amount (or leaves the suggested one), completes the rest, and sends. */
async function send(amount?: string) {
  if (amount !== undefined) await fireEvent.changeText(screen.getByTestId('receipt-amount'), amount);
  await fireEvent.changeText(screen.getByTestId('receipt-ref'), 'SAMPLE123');
  const terms = screen.getByRole('checkbox');
  if (!terms.props.accessibilityState?.checked) await fireEvent.press(terms);
  await fireEvent.press(screen.getByTestId('receipt-send'));
}

beforeAll(() => initI18n('en'));
beforeEach(() => mockSend.mockResolvedValue({ reference: 'RCP-SAMPLE', status: 'SUBMITTED', paymentStatus: 'RECEIPT_SUBMITTED' }));
afterEach(() => {
  client.clear();
  jest.clearAllMocks();
});

describe('reporting a payment', () => {
  it('a $250 trip suggests 250 and sends 25,000 cents, naming the currency', async () => {
    await openReceipt('USD', 25_000, null);
    expect(screen.getByTestId('receipt-amount').props.value).toBe('250');
    await send();
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    expect(mockSend.mock.calls[0][1]).toMatchObject({ amount: 25_000, currency: 'USD' });
  });

  it.each([['250', 25_000], ['250.50', 25_050], ['1,250', 125_000], ['1,250.5', 125_050]])('dollars typed as %s are sent as %i cents', async (typed, cents) => {
    await openReceipt('USD', 200_000, null);
    await send(typed);
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    expect(mockSend.mock.calls[0][1]).toMatchObject({ amount: cents, currency: 'USD' });
  });

  it.each(['250,50', '1.250', '250.505', '12,50', '0', '-5', '2e3', 'abc', ''])('a dollar amount typed as "%s" is not sent; the form says how to write it', async (typed) => {
    await openReceipt('USD', 200_000, null);
    await send(typed);
    expect(await screen.findByText('Enter the amount you paid, for example 250 or 250.50.')).toBeTruthy();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('shillings stay whole: 150,000 is sent as 150,000 TZS, and "250.50" is refused, not sent as 25,050', async () => {
    await openReceipt('TZS', 270_000, 50_000);
    expect(screen.getByTestId('receipt-amount').props.value).toBe('50000');
    await send('250.50');
    expect(await screen.findByText('Enter the amount you paid, in whole numbers.')).toBeTruthy();
    expect(mockSend).not.toHaveBeenCalled();
    await send('150,000');
    await waitFor(() => expect(mockSend).toHaveBeenCalledTimes(1));
    expect(mockSend.mock.calls[0][1]).toMatchObject({ amount: 150_000, currency: 'TZS' });
  });

  it('shows the amount as money while it is typed, so a slip is seen before sending', async () => {
    await openReceipt('USD', 200_000, null);
    await fireEvent.changeText(screen.getByTestId('receipt-amount'), '1250');
    expect(screen.getByTestId('receipt-amount-read')).toHaveTextContent('$1,250.00');
    await fireEvent.changeText(screen.getByTestId('receipt-amount'), '1.250');
    expect(screen.queryByTestId('receipt-amount-read')).toBeNull();
  });

  it('says the amount in Swahili exactly as approved', async () => {
    await initI18n('sw');
    try {
      await openReceipt('USD', 25_000, null);
      await send('250,50');
      expect(await screen.findByText('Weka kiasi ulicholipa, kwa mfano 250 au 250.50.')).toBeTruthy();
    } finally {
      await initI18n('en');
    }
  });
});

describe('a deposit in another currency', () => {
  const trip = (over: Partial<TripDetail> = {}) =>
    ({
      title: 'Sample trip', slug: 'sample-trip', currency: 'TZS', basePrice: 270_000, depositAmount: 50_000,
      priceTiers: [{ label: 'International visitor', amount: 25_000, currency: 'USD' }],
      departures: [{ id: 'd1', startDate: '2027-03-01', endDate: '2027-03-04', seatsLeft: 5, bookable: true, price: 270_000, bookingDeadline: null, past: false, capacity: 12 }],
      ...over,
    }) as TripDetail;
  const FULL = 'The deposit for this trip is set in a different currency from your price, so the full price is due before your place is confirmed.';

  it('joining at the dollar price shows no "$500.00" deposit and says the full price is due', async () => {
    mockTrip.mockResolvedValue(trip());
    await show(<TripApplyScreen slug="sample-trip" />);
    expect(await screen.findByText('Deposit to secure your place')).toBeTruthy();
    expect(screen.getByText('TZS 50,000')).toBeTruthy();
    await fireEvent.press(screen.getByText('International visitor · $250.00'));
    // 50,000 shillings read as 50,000 cents, capped at the $250 price.
    expect(screen.queryByText('Deposit to secure your place')).toBeNull();
    expect(screen.getByText(FULL)).toBeTruthy();
    await fireEvent.press(screen.getByText(/^Standard/));
    expect(screen.getByText('Deposit to secure your place')).toBeTruthy();
    expect(screen.queryByText(FULL)).toBeNull();
  });

  it('the booking page says the full price is due before the place is confirmed', async () => {
    mockApplication.mockResolvedValue(booking('USD', 25_000));
    const info = payment('USD', 25_000, null);
    mockPayment.mockResolvedValue({ ...info, summary: { ...info.summary, fullPaymentRequired: true } });
    await show(<TripBookingScreen reference="ENH-SAMPLE" />);
    expect(await screen.findByText(FULL)).toBeTruthy();
  });
});

describe('a refund that nobody has checked yet', () => {
  it('is shown as being checked, not as refunded', async () => {
    mockApplication.mockResolvedValue(booking('TZS', 270_000, { status: 'REFUNDED', paymentStatus: 'REFUNDED', cancelReason: 'Could not get leave', refundPending: true } as Partial<TripApplication>));
    mockPayment.mockResolvedValue(payment('TZS', 270_000, null, { status: 'REFUNDED', paymentStatus: 'REFUNDED', paymentStatusLabel: 'Refund recorded, being checked', refundPending: true } as Partial<TripPaymentInfo>));
    await show(<TripBookingScreen reference="ENH-SAMPLE" />);
    expect((await screen.findAllByText('Refund recorded, being checked')).length).toBe(2);
    expect(screen.queryByText('Refunded')).toBeNull();
  });

  it('is shown the same way with the closed statuses the server sends until the check, in both languages', async () => {
    const closed = { status: 'CANCELLED', paymentStatus: 'REFUND_RECORDED', refundPending: true };
    mockApplication.mockResolvedValue(booking('TZS', 270_000, { ...closed, cancelReason: 'Could not get leave' } as Partial<TripApplication>));
    mockPayment.mockResolvedValue(payment('TZS', 270_000, null, { ...closed, paymentStatusLabel: 'Refund recorded, being checked' } as Partial<TripPaymentInfo>));
    for (const [language, text] of [['en', 'Refund recorded, being checked'], ['sw', 'Marejesho ya fedha yamehifadhiwa na yanasubiri uhakiki.']] as const) {
      await i18n.changeLanguage(language);
      await show(<TripBookingScreen reference="ENH-SAMPLE" />);
      expect((await screen.findAllByText(text)).length).toBe(2);
      expect(screen.queryByText(i18n.t('bookings.pay.status.REFUNDED'))).toBeNull();
      await screen.unmount();
    }
    await i18n.changeLanguage('en');
  });

  it('the deposit note uses the approved Swahili wording', () => {
    expect(i18n.t('bookings.pay.fullPaymentNote', { lng: 'sw' })).toBe('Amana ya safari hii iko katika sarafu tofauti na bei ya safari. Ili nafasi yako ithibitishwe, lazima ulipe bei yote.');
  });

  it('is shown as refunded once checked', async () => {
    mockApplication.mockResolvedValue(booking('TZS', 270_000, { status: 'REFUNDED', paymentStatus: 'REFUNDED', refundPending: false } as Partial<TripApplication>));
    mockPayment.mockResolvedValue(payment('TZS', 270_000, null, { status: 'REFUNDED', paymentStatus: 'REFUNDED', paymentStatusLabel: 'Refunded', refundPending: false } as Partial<TripPaymentInfo>));
    await show(<TripBookingScreen reference="ENH-SAMPLE" />);
    expect((await screen.findAllByText('Refunded')).length).toBe(2);
  });
});

describe('money coming back to the traveller', () => {
  const back = (over: Partial<MoneyBack> = {}): MoneyBack => ({ currency: 'TZS', owed: 0, checking: 0, returned: 0, kept: 0, returnedAt: null, ...over });
  const closed = async (moneyBack: MoneyBack, over: Record<string, unknown>, language = 'en') => {
    await i18n.changeLanguage(language);
    const row = { status: 'CANCELLED', amountPaid: 0, outstanding: 0, moneyBack, ...over };
    mockApplication.mockResolvedValue(booking('TZS', 270_000, row as Partial<TripApplication>));
    mockPayment.mockResolvedValue(payment('TZS', 270_000, null, { ...row, paymentStatusLabel: 'from the server' } as Partial<TripPaymentInfo>));
    await show(<TripBookingScreen reference="ENH-SAMPLE" />);
    await screen.findByTestId('money-back');
  };
  afterEach(async () => { await i18n.changeLanguage('en'); });

  it('says what is owed on a cancelled booking, in both languages, and never that it is refunded', async () => {
    await closed(back({ owed: 270_000 }), { paymentStatus: 'REFUND_DUE' });
    expect(screen.getByText('TZS 270,000 is owed back to you.')).toBeTruthy();
    expect(screen.getByText('Refund due')).toBeTruthy();
    expect(screen.queryByText('Refunded')).toBeNull();
    await screen.unmount();
    await closed(back({ owed: 270_000 }), { paymentStatus: 'REFUND_DUE' }, 'sw');
    expect(screen.getByText('Unastahili kurudishiwa TZS 270,000.')).toBeTruthy();
    expect(screen.queryByText(i18n.t('bookings.trip.status.REFUNDED'))).toBeNull();
  });

  it('a part returned and a part waiting: each amount is said, and it is still not refunded', async () => {
    await closed(back({ returned: 100_000, checking: 70_000, owed: 100_000 }), { paymentStatus: 'REFUND_RECORDED', refundPending: true });
    for (const text of ['TZS 100,000 returned.', 'A refund of TZS 70,000 has been recorded and is being checked.', 'TZS 100,000 still to come.']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText('Refunded')).toBeNull();
    expect(screen.queryByText('Refund recorded, being checked')).toBeNull();
  });

  it('an overpaid booking that goes ahead shows what comes back, and no balance to pay', async () => {
    await closed(back({ owed: 30_000 }), { status: 'CONFIRMED', paymentStatus: 'APPROVED', amountPaid: 300_000 });
    expect(screen.getByText('TZS 30,000 is owed back to you.')).toBeTruthy();
    expect(screen.queryByText(/Remaining balance: /)).toBeNull();
  });
});
