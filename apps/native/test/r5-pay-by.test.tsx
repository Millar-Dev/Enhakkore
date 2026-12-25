import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import { i18n, initI18n } from '@/core/i18n';
import { EventRegisterSheet } from '@/features/happenings/EventRegisterSheet';

/**
 * Repair 5, P-5: the member who holds an unpaid ticket sees, in the app, when the hold ends
 * (the server's time, in the event's time zone) and how to pay, after the registration reply.
 */
jest.mock('@/core/api', () => ({ client: { get: jest.fn(), post: jest.fn() } }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn', user: { name: 'Sample Guest' }, signOut: jest.fn() }) }));

const show = async (existing: React.ComponentProps<typeof EventRegisterSheet>['existing']) =>
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <EventRegisterSheet visible slug="sample" title="Sample night" tickets={[]} existing={existing} zone="Africa/Dar_es_Salaam" whatsapp="255700000000" onClose={jest.fn()} onRegistered={jest.fn()} />
    </QueryClientProvider>,
  );

beforeAll(async () => { await initI18n('en'); });
afterEach(async () => { await i18n.changeLanguage('en'); });

describe('held ticket in the app', () => {
  it('shows the pay-by time in the event time zone and the payment details', async () => {
    await show({
      status: 'PENDING_PAYMENT', reference: 'ENH-SAMPLE', amountDue: 10_000, currency: 'TZS',
      holdExpiresAt: '2026-12-25T11:05:00.000Z',
      paymentInstructions: 'Pay to the event number.',
      paymentMethods: [{ name: 'Sample mobile money', provider: null, accountName: 'Sample Events', accountNumber: '555 0100', instructions: null }],
    });
    expect(screen.getByTestId('pay-by').props.children).toBe('Pay by 14:05 (East Africa Time). Tickets not paid for by then are released.');
    expect(screen.getByText('Pay to the event number.')).toBeTruthy();
    expect(screen.getByText('Sample mobile money')).toBeTruthy();
    expect(screen.getByText('555 0100')).toBeTruthy();
  });

  it('shows no deadline when the server sends none (part-paid, or an older server)', async () => {
    await show({ status: 'PENDING_PAYMENT', reference: 'ENH-SAMPLE', amountDue: 10_000, currency: 'TZS' });
    expect(screen.queryByTestId('pay-by')).toBeNull();
  });

  it('Swahili screens show only the payment deadline, without the English sentence (owner decision, option C)', async () => {
    await i18n.changeLanguage('sw');
    await show({ status: 'PENDING_PAYMENT', reference: 'ENH-SAMPLE', amountDue: 10_000, currency: 'TZS', holdExpiresAt: '2026-12-25T11:05:00.000Z' });
    expect(screen.getByTestId('pay-by').props.children).toBe('Pay by 14:05 (East Africa Time).');
    expect(screen.queryByText(/Tickets not paid for by then are released/)).toBeNull();
  });

  it('switching back to English shows the complete approved sentence again', async () => {
    await i18n.changeLanguage('sw');
    await i18n.changeLanguage('en');
    await show({ status: 'PENDING_PAYMENT', reference: 'ENH-SAMPLE', amountDue: 10_000, currency: 'TZS', holdExpiresAt: '2026-12-25T11:05:00.000Z' });
    expect(screen.getByTestId('pay-by').props.children).toBe('Pay by 14:05 (East Africa Time). Tickets not paid for by then are released.');
  });
});
