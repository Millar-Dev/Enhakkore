import type { DirectSummary, GroupSummary } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { initI18n } from '@/core/i18n';
import { InboxScreen } from '@/features/chats/InboxScreen';

/*
 * The redesigned Chats inbox: a skeleton only when nothing is saved, saved chats at once,
 * an empty state with a real way forward on every tab, an error / offline state with a
 * retry, conversation cards that show only what the inbox says (photo icon, "You:", gold
 * unread count, mute only where the data has it, group type), and every existing tab,
 * testID and the requests' Accept / Decline still in place.
 */

const mockDirect = jest.fn();
const mockGroups = jest.fn();
const mockRespond = jest.fn();
const mockOpenGroup = jest.fn();
let mockOnline = true;

jest.mock('@/core/api', () => ({
  api: {
    chats: {
      direct: (...a: unknown[]) => mockDirect(...a),
      groups: (...a: unknown[]) => mockGroups(...a),
      respond: (...a: unknown[]) => mockRespond(...a),
      openGroup: (...a: unknown[]) => mockOpenGroup(...a),
    },
  },
}));
jest.mock('@/core/session/SessionProvider', () => ({ useSession: () => ({ status: 'signedIn', user: { id: 'me', name: 'Photo Check' } }) }));
jest.mock('@/core/net/useOnline', () => ({ useOnline: () => mockOnline }));
jest.mock('@/core/realtime', () => ({ watchInbox: () => () => undefined }));
jest.mock('@/features/chats/useThread', () => ({ prefetchThread: jest.fn(() => Promise.resolve()) }));
jest.mock('@/features/account/PushPrompt', () => ({ PushPrompt: () => null }));
jest.mock('expo-router', () => {
  const router = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router, useFocusEffect: jest.fn() };
});

const push = () => jest.requireMock('expo-router').router.push as jest.Mock;
const prefetch = () => jest.requireMock('@/features/chats/useThread').prefetchThread as jest.Mock;
const pending = () => new Promise<never>(() => undefined);
const NOW = new Date().toISOString();

const person = (id: string, name: string, extra: Partial<DirectSummary> = {}): DirectSummary => ({
  id, member: { id: `u-${id}`, name, username: null, avatarUrl: null, available: true }, requestStatus: 'ACCEPTED', incomingRequest: false, waitingForThem: false,
  muted: false, archived: false, unread: 0, lastMessage: null, updatedAt: NOW, ...extra,
});
const chat = (subjectType: string, subjectId: string, title: string, extra: Partial<GroupSummary> = {}): GroupSummary => ({
  id: `c-${subjectId}`, subjectType, subjectId, category: subjectType, section: null, gaming: false, image: null, archived: false, title, href: '/', unreadCount: 0, lastMessage: null, ...extra,
});

const SAMWEL = person('sam', 'Samwel Kade', { unread: 2, lastMessage: { mine: false, preview: '[image]', createdAt: NOW } });
const BLANDINA = person('bla', 'Blandina Frank', { lastMessage: { mine: true, preview: 'Karibu sana!', createdAt: NOW } });
const EMMANUEL = person('emm', 'Emmanuel Lyimo', { muted: true, unread: 1, lastMessage: { mine: false, preview: 'The full plan for the clean-up', createdAt: NOW } });
const JUMA = person('jum', 'Juma Rashidi', { requestStatus: 'PENDING', incomingRequest: true, unread: 1, lastMessage: { mine: false, preview: 'Train together?', createdAt: NOW } });
const GAMING = chat('COMMUNITY', 'gaming', 'Gaming Meetups', { image: '/media/gaming/gaming-hero.jpg', unreadCount: 2, lastAuthor: '@blandinaf', lastMessage: { body: 'Photo', kind: 'IMAGE', createdAt: NOW, author: { id: 'u-bla', name: '@blandinaf' } } });
const JOGGING = chat('COMMUNITY', 'jog', 'Jogging & Running', { lastAuthor: '@photocheck', lastMessage: { body: 'Count me in', kind: 'TEXT', createdAt: NOW, author: { id: 'me', name: '@photocheck' } } });
const HIKE = chat('ACTIVITY', 'hike', 'Sunrise hike on Mount Meru', {
  id: null, unreadCount: 1, startsAt: '2026-12-19T03:00:00Z', lifecycle: 'UPCOMING', lastAuthor: '@samwelkade',
  lastMessage: { body: 'Meet at the gate at 05:30', kind: 'ANNOUNCEMENT', createdAt: NOW, author: { id: 'u-sam', name: '@samwelkade' } },
});

/** The three inbox lists as the API would answer them. */
function answer({ all = [] as DirectSummary[], requests = [] as DirectSummary[], groups = [] as GroupSummary[] } = {}) {
  mockDirect.mockImplementation(async (box: string) => ({ items: box === 'requests' ? requests : all, counts: { requests: requests.length, unread: 0 } }));
  mockGroups.mockImplementation(async () => ({ items: groups }));
}

let client: QueryClient | null = null;
async function show(seed?: (c: QueryClient) => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  seed?.(client);
  await render(
    <QueryClientProvider client={client}>
      <InboxScreen />
    </QueryClientProvider>,
  );
}
const rows = () => screen.queryAllByTestId(/^chat-row-[dg]-[^-]+(-[^-]+)?$/).filter((n) => !/-(unread|muted|accept|decline|group-icon|group-glyph|kind-.*)$/.test(n.props.testID));
const row = (key: string) => screen.getByTestId(`chat-row-${key}`);
/** Icons are decorative (hidden from screen readers; the card's label says it), so look them up with hidden elements. */
const hidden = { includeHiddenElements: true } as const;

beforeAll(() => initI18n('en'));
beforeEach(() => {
  mockDirect.mockReset();
  mockGroups.mockReset();
  mockRespond.mockReset();
  mockOpenGroup.mockReset();
  mockOnline = true;
  push().mockClear();
  prefetch().mockClear();
  answer();
});
afterEach(() => {
  client?.clear();
  client = null;
});

describe('Chats header, search and tabs', () => {
  test('title, subtitle, Ask Nia, search and all four tabs with their testIDs', async () => {
    await show();
    expect(screen.getByTestId('chats-header-title')).toHaveTextContent('Chats');
    expect(screen.getByTestId('chats-header-subtitle')).toHaveTextContent('Your conversations and groups');
    await fireEvent.press(screen.getByLabelText('Ask Nia'));
    expect(push()).toHaveBeenCalledWith('/nia');
    expect(screen.getByTestId('chats-search')).toHaveProp('placeholder', 'Search chats');
    for (const [key, label] of [['personal', 'Personal'], ['groups', 'Communities'], ['activities', 'Activities & Events'], ['requests', 'Requests']]) {
      const tab = screen.getByTestId(`chats-tab-${key}`);
      expect(tab).toHaveProp('accessibilityRole', 'tab');
      expect(tab).toHaveProp('accessibilityLabel', label);
    }
    expect(screen.getByTestId('chats-tab-personal')).toBeSelected();
    expect(screen.getByTestId('chats-tab-groups')).not.toBeSelected();
  });

  test('tab badges count chats with unread messages, and requests waiting', async () => {
    answer({ all: [SAMWEL, BLANDINA, EMMANUEL], requests: [JUMA], groups: [GAMING, JOGGING, HIKE] });
    await show();
    await waitFor(() => expect(screen.getByTestId('chats-tab-personal')).toHaveProp('accessibilityValue', { text: '2' }));
    expect(screen.getByTestId('chats-tab-groups')).toHaveProp('accessibilityValue', { text: '1' });
    expect(screen.getByTestId('chats-tab-activities')).toHaveProp('accessibilityValue', { text: '1' });
    expect(screen.getByTestId('chats-tab-requests')).toHaveProp('accessibilityValue', { text: '1' });
  });
});

describe('Chats loading, error and empty states', () => {
  test('the first load shows skeleton rows, then the chats', async () => {
    let reply: (value: { items: DirectSummary[] }) => void = () => undefined;
    mockDirect.mockImplementation((box: string) => (box === 'requests' ? Promise.resolve({ items: [] }) : new Promise((resolve) => (reply = resolve))));
    mockGroups.mockImplementation(pending);
    await show();
    expect(screen.getByTestId('chats-skeleton')).toHaveProp('accessibilityLabel', 'Loading…');
    expect(rows()).toHaveLength(0);
    await act(async () => reply({ items: [SAMWEL] }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByTestId('chats-skeleton')).toBeNull();
  });

  test('saved chats show at once, with no skeleton, and stay while they reload', async () => {
    mockDirect.mockImplementation(pending);
    mockGroups.mockImplementation(pending);
    await show((c) => c.setQueryData(['chats', 'direct'], { items: [SAMWEL, BLANDINA] }));
    expect(rows()).toHaveLength(2);
    expect(screen.queryByTestId('chats-skeleton')).toBeNull();
    await act(async () => screen.getByTestId('chats-list').props.refreshControl.props.onRefresh());
    expect(mockDirect).toHaveBeenCalledWith('all');
    expect(rows()).toHaveLength(2);
    expect(screen.queryByTestId('chats-skeleton')).toBeNull();
  });

  test('every tab has an empty state with a real way forward', async () => {
    await show();
    await waitFor(() => expect(screen.getByTestId('chats-empty-personal')).toBeTruthy());
    expect(screen.getByText('No personal chats yet')).toBeTruthy();
    expect(screen.queryByText(/website/i)).toBeNull();
    await fireEvent.press(screen.getByTestId('chats-empty-nearby'));
    expect(push()).toHaveBeenLastCalledWith('/nearby');
    await fireEvent.press(screen.getByTestId('chats-empty-friends'));
    expect(push()).toHaveBeenLastCalledWith('/account/friends');

    await fireEvent.press(screen.getByTestId('chats-tab-groups'));
    expect(screen.getByTestId('chats-empty-groups')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chats-empty-explore'));
    expect(push()).toHaveBeenLastCalledWith('/');

    await fireEvent.press(screen.getByTestId('chats-tab-activities'));
    expect(screen.getByTestId('chats-empty-activities')).toBeTruthy();
    expect(screen.getByTestId('chats-empty-explore')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chats-tab-requests'));
    expect(screen.getByTestId('chats-empty-requests')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chats-empty-friends'));
    expect(push()).toHaveBeenLastCalledWith('/account/friends');
  });

  test('nothing saved and the list fails: an error with a retry that loads again', async () => {
    mockDirect.mockImplementation(async (box: string) => {
      if (box === 'requests') return { items: [] };
      throw new Error('down');
    });
    await show();
    await waitFor(() => expect(screen.getByTestId('chats-error')).toBeTruthy());
    expect(screen.getByText('Something went wrong')).toBeTruthy();
    answer({ all: [SAMWEL] });
    await fireEvent.press(screen.getByTestId('chats-error-retry'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByTestId('chats-error')).toBeNull();
  });

  test('offline with nothing saved says so', async () => {
    mockOnline = false;
    mockDirect.mockRejectedValue(new Error('Network request failed'));
    await show();
    await waitFor(() => expect(screen.getByTestId('chats-error')).toBeTruthy());
    expect(screen.getByText("You're offline")).toBeTruthy();
  });

  test('a search with no match offers to clear it', async () => {
    answer({ all: [SAMWEL, BLANDINA] });
    await show();
    await waitFor(() => expect(rows()).toHaveLength(2));
    await fireEvent.changeText(screen.getByTestId('chats-search'), 'zzz');
    expect(screen.getByText('No chats match your search')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chats-empty-clear'));
    expect(rows()).toHaveLength(2);
    await fireEvent.changeText(screen.getByTestId('chats-search'), 'blan');
    expect(rows().map((n) => n.props.testID)).toEqual(['chat-row-d-bla']);
  });
});

describe('Conversation cards', () => {
  test('a private photo, your own last message, a gold unread count and mute only where the data has it', async () => {
    answer({ all: [SAMWEL, BLANDINA, EMMANUEL] });
    await show();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const sam = row('d-sam');
    expect(sam).toHaveProp('accessibilityLabel', 'Samwel Kade, Photo, 2 unread');
    expect(screen.getByTestId('chat-row-d-sam-kind-photo', hidden)).toBeTruthy();
    expect(within(sam).getByText('Photo')).toBeTruthy();
    expect(within(screen.getByTestId('chat-row-d-sam-unread')).getByText('2')).toBeTruthy();
    expect(screen.queryByTestId('chat-row-d-sam-muted', hidden)).toBeNull();

    expect(row('d-bla')).toHaveProp('accessibilityLabel', 'Blandina Frank, You: Karibu sana!');
    expect(within(row('d-bla')).getByText('You:')).toBeTruthy();
    expect(screen.queryByTestId('chat-row-d-bla-unread')).toBeNull();

    expect(row('d-emm')).toHaveProp('accessibilityLabel', 'Emmanuel Lyimo, The full plan for the clean-up, 1 unread, Muted');
    expect(screen.getByTestId('chat-row-d-emm-muted', hidden)).toBeTruthy();

    await fireEvent.press(sam);
    expect(push()).toHaveBeenCalledWith('/chats/direct/sam');
  });

  test('community cards show the group picture with its type, the sender, and "You" for your own message', async () => {
    answer({ groups: [GAMING, JOGGING, HIKE] });
    await show();
    await fireEvent.press(screen.getByTestId('chats-tab-groups'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(row('g-COMMUNITY-gaming')).toHaveProp('accessibilityLabel', 'Gaming Meetups, @blandinaf: Photo, 2 unread');
    expect(screen.getByTestId('chat-row-g-COMMUNITY-gaming-group-glyph', hidden)).toBeTruthy();
    expect(screen.getByTestId('chat-row-g-COMMUNITY-gaming-kind-photo', hidden)).toBeTruthy();
    // No picture: the group icon in a gold ring.
    expect(screen.getByTestId('chat-row-g-COMMUNITY-jog-group-icon', hidden)).toBeTruthy();
    expect(row('g-COMMUNITY-jog')).toHaveProp('accessibilityLabel', 'Jogging & Running, You: Count me in');
    // Group chats have no mute in the inbox data, so none is shown.
    expect(screen.queryAllByTestId(/-muted$/, hidden)).toHaveLength(0);
    await fireEvent.press(row('g-COMMUNITY-gaming'));
    expect(push()).toHaveBeenCalledWith('/chats/group/c-gaming');
  });

  test('activity cards: badge, start day and status, the announcement, and a chat nobody opened yet is created first', async () => {
    answer({ groups: [GAMING, HIKE] });
    mockOpenGroup.mockResolvedValue({ id: 'new-hike' });
    await show();
    await fireEvent.press(screen.getByTestId('chats-tab-activities'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    const hike = row('g-ACTIVITY-hike');
    expect(within(hike).getByText('Activity')).toBeTruthy();
    expect(within(hike).getByText('Upcoming')).toBeTruthy();
    expect(screen.getByTestId('chat-row-g-ACTIVITY-hike-kind-announcement', hidden)).toBeTruthy();
    expect(hike).toHaveProp('accessibilityLabel', 'Sunrise hike on Mount Meru, Activity, @samwelkade: Announcement, Meet at the gate at 05:30, 1 unread');
    await fireEvent.press(hike);
    expect(mockOpenGroup).toHaveBeenCalledWith('ACTIVITY', 'hike');
    expect(push()).toHaveBeenCalledWith('/chats/group/new-hike');
  });

  test('message requests keep Accept and Decline', async () => {
    answer({ all: [SAMWEL], requests: [JUMA] });
    mockRespond.mockResolvedValue({ ok: true });
    await show();
    await fireEvent.press(screen.getByTestId('chats-tab-requests'));
    await waitFor(() => expect(screen.getByTestId('chat-row-d-jum')).toBeTruthy());
    expect(screen.getByText('Accept')).toBeTruthy();
    expect(screen.getByText('Decline')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('chat-row-d-jum-accept'));
    expect(mockRespond).toHaveBeenCalledWith('jum', true);
    await waitFor(() => expect(push()).toHaveBeenCalledWith('/chats/direct/jum'));
    push().mockClear();
    await fireEvent.press(screen.getByTestId('chat-row-d-jum-decline'));
    expect(mockRespond).toHaveBeenLastCalledWith('jum', false);
    expect(push()).not.toHaveBeenCalled();
  });
});

describe('Loading chats ahead', () => {
  test('only chats with nothing unread are loaded ahead, because loading a chat marks it read on the server', async () => {
    answer({ all: [SAMWEL, BLANDINA, EMMANUEL], groups: [GAMING, JOGGING, HIKE] });
    await show();
    await waitFor(() => expect(prefetch()).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await act(() => new Promise((done) => setTimeout(done, 300)));
    expect(prefetch().mock.calls.map(([, kind, id, me]) => `${kind}:${id}:${me}`).sort()).toEqual(['direct:bla:me', 'group:c-jog:me']);
    // The unread ones keep their counts until they are opened.
    expect(within(screen.getByTestId('chat-row-d-sam-unread')).getByText('2')).toBeTruthy();
  });
});
