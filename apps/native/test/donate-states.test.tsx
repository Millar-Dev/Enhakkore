import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { initI18n } from '@/core/i18n';
import en from '@/core/i18n/locales/en.json';
import { DonateScreen } from '@/features/impact/DonateScreen';

const mockSite = jest.fn();
const mockProjects = jest.fn();
jest.mock('@/core/api', () => ({ api: { site: (...a: unknown[]) => mockSite(...a), impact: { projects: (...a: unknown[]) => mockProjects(...a) } } }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

/* A site with no donation accounts set: contact numbers only. */
const SITE = { settings: { contact: { numbers: [] } }, paymentMethods: [] };

let client: QueryClient | null = null;
beforeAll(() => initI18n('en'));
beforeEach(() => {
  mockSite.mockReset();
  mockProjects.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  client?.clear();
  client = null;
});
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}><DonateScreen /></QueryClientProvider>);
}

describe('Donate screen states', () => {
  it('a failed load says so and offers to try again, instead of claiming there are no donation accounts', async () => {
    mockSite.mockRejectedValueOnce(new Error('offline'));
    await show();
    await waitFor(() => expect(screen.getByTestId('donate-load-error')).toBeTruthy());
    expect(screen.queryByText(en.donate.noAccounts)).toBeNull();
    mockSite.mockResolvedValueOnce(SITE);
    fireEvent.press(screen.getByText('Try again'));
    await waitFor(() => expect(mockSite).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText(en.donate.noAccounts)).toBeTruthy());
  });

  it('a site with no donation accounts still says there are none', async () => {
    mockSite.mockResolvedValue(SITE);
    await show();
    await waitFor(() => expect(screen.getByText(en.donate.noAccounts)).toBeTruthy());
    expect(screen.queryByTestId('donate-load-error')).toBeNull();
  });
});
