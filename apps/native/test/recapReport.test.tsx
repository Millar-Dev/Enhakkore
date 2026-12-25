import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Recap } from '@enhakkore/api-client';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { api } from '@/core/api';
import { initI18n } from '@/core/i18n';
import { RecapCard } from '@/features/recaps/RecapCard';

/**
 * Repair 6 (A-10, recap part): someone else's recap can be reported from the app, with the same reasons
 * as a chat message, sent in English with the activity's address. One's own recap keeps Remove as before.
 */
jest.mock('@/core/api', () => ({ api: { report: jest.fn(async () => ({ ok: true, message: 'Thanks' })), recaps: { remove: jest.fn(), react: jest.fn() } } }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const recap = (over: Partial<Recap> = {}): Recap => ({
  id: 'rc1',
  caption: 'Great run',
  media: [],
  createdAt: new Date().toISOString(),
  status: 'PUBLISHED',
  attended: false,
  author: { name: 'Sample Runner', username: 'runner', avatarUrl: null },
  activity: { id: 'a1', slug: 'morning-run', title: 'Morning run', startsAt: null, coverImage: null, href: '/activities/morning-run' },
  community: null,
  reactions: {},
  mine: [],
  comments: 0,
  canDelete: false,
  ...over,
});
const show = async (r: Recap) =>
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <RecapCard recap={r} />
    </QueryClientProvider>,
  );

beforeAll(async () => { await initI18n('en'); });
afterEach(() => { jest.restoreAllMocks(); (api.report as jest.Mock).mockClear(); });

describe('reporting a recap in the app', () => {
  it('Report → a reason → Send sends the English reason and the activity address', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await show(recap({ canReport: true }));
    await fireEvent.press(screen.getByTestId('recap-menu'));
    const [, , buttons] = alert.mock.calls[0]!;
    expect((buttons ?? []).map((b) => b.text)).toEqual(['Report', 'Cancel']);
    await act(async () => { (buttons![0]!.onPress as () => void)(); });
    await fireEvent.press(await screen.findByTestId('report-reason-harassment'));
    await fireEvent.press(screen.getByTestId('report-send'));
    await waitFor(() => expect(alert).toHaveBeenLastCalledWith('Thank you', 'Our safety team will review it.'));
    expect(api.report).toHaveBeenCalledWith('RECAP', 'rc1', 'Harassment', 'morning-run');
  });

  it('one’s own recap keeps Remove; a recap that allows neither shows no menu', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await show(recap({ canDelete: true }));
    await fireEvent.press(screen.getByTestId('recap-menu'));
    expect(alert.mock.calls[0]![0]).toBe('Remove this recap?');
    await screen.unmount();
    await show(recap());
    expect(screen.queryByTestId('recap-menu')).toBeNull();
  });
});
