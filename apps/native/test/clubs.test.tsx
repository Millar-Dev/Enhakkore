import type { SportsFixture } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { initI18n } from '@/core/i18n';
import en from '@/core/i18n/locales/en.json';
import { ClubsView } from '@/features/predictions/ClubsView';
import { byLeague, goalDiff, localDay, matchState, weekDays } from '@/features/predictions/clubs';

const mockLive = jest.fn();
const mockFixtures = jest.fn();
const mockStandings = jest.fn();
const mockLeagues = jest.fn();

jest.mock('@/core/api', () => ({
  api: {
    sports: {
      leagues: (...a: unknown[]) => mockLeagues(...a),
      live: (...a: unknown[]) => mockLive(...a),
      fixtures: (...a: unknown[]) => mockFixtures(...a),
      standings: (...a: unknown[]) => mockStandings(...a),
    },
  },
}));

function fx(id: number, over: Partial<SportsFixture> = {}): SportsFixture {
  return {
    id, date: '2026-12-12T15:00:00.000Z', status: 'NS', statusText: 'Not started', minute: null, live: false, finished: false,
    league: { id: 39, name: 'Premier League', logo: null, slug: 'premier-league', round: null },
    home: { id: 1, name: `Home ${id}`, logo: null }, away: { id: 2, name: `Away ${id}`, logo: null },
    score: { home: null, away: null }, venue: null, ...over,
  };
}
const LEAGUES = [
  { slug: 'premier-league', name: 'Premier League', shortName: 'EPL', level: 'DOMESTIC', country: 'GB', logo: null },
  { slug: 'la-liga', name: 'La Liga', shortName: 'La Liga', level: 'DOMESTIC', country: 'ES', logo: null },
];

let client: QueryClient | null = null;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <ClubsView header={<Text>Header</Text>} />
    </QueryClientProvider>,
  );
}

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});
beforeEach(() => {
  for (const m of [mockLive, mockFixtures, mockStandings, mockLeagues]) m.mockReset();
  mockLeagues.mockResolvedValue({ available: true, connected: true, items: LEAGUES });
});

describe('Teams & Clubs helpers', () => {
  it('lists seven days around today on the phone calendar', () => {
    const days = weekDays(new Date(2026, 11, 31, 23, 30));
    expect(days.map((d) => d.value)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(days[3]!.offset).toBe(0);
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('groups matches by competition in the order they came', () => {
    const other = { id: 140, name: 'La Liga', logo: null, slug: 'la-liga', round: null };
    const groups = byLeague([fx(1), fx(2, { league: other }), fx(3)]);
    expect(groups.map((g) => [g.league.name, g.rows.map((r) => r.id)])).toEqual([['Premier League', [1, 3]], ['La Liga', [2]]]);
  });

  it('shows the minute or HT when live, FT when finished, codes for stopped matches, else the time', () => {
    expect(matchState(fx(1, { live: true, minute: 67, status: '2H' })).text).toBe('67′');
    expect(matchState(fx(1, { live: true, status: 'HT' })).text).toBe('HT');
    expect(matchState(fx(1, { finished: true, status: 'FT' }))).toEqual({ text: 'FT', kind: 'done' });
    expect(matchState(fx(1, { status: 'PST' })).text).toBe('PST');
    expect(matchState(fx(1)).kind).toBe('time');
    expect(goalDiff(3)).toBe('+3');
    expect(goalDiff(-2)).toBe('-2');
  });

  it('has no betting words in the Teams & Clubs text', () => {
    const text = JSON.stringify(en.clubs).toLowerCase();
    for (const word of ['odds', 'bookmaker', 'betpawa', 'sportybet', 'booking code', 'stake', 'bet slip']) expect(text).not.toContain(word);
  });
});

describe('Teams & Clubs screen', () => {
  it('shows live matches grouped by competition', async () => {
    mockLive.mockResolvedValue({ available: true, items: [fx(1, { live: true, minute: 12, status: '1H', score: { home: 1, away: 0 } })] });
    await show();
    expect(await screen.findByText('Home 1')).toBeTruthy();
    expect(screen.getByText('Premier League')).toBeTruthy();
    expect(screen.getByText('12′')).toBeTruthy();
  });

  it('says so honestly when the sports data service is not connected', async () => {
    mockLive.mockResolvedValue({ available: false, connected: false, reason: 'Not connected.' });
    await show();
    expect(await screen.findByText(en.clubs.unavailableTitle)).toBeTruthy();
    expect(screen.queryAllByTestId('clubs-match')).toHaveLength(0);
  });

  it('loads fixtures for the chosen day and competition', async () => {
    mockLive.mockResolvedValue({ available: true, items: [] });
    mockFixtures.mockResolvedValue({ available: true, date: 'x', items: [fx(5, { finished: true, status: 'FT', score: { home: 2, away: 1 } })] });
    await show();
    fireEvent.press(screen.getByText(en.clubs.tab.fixtures));
    expect(await screen.findByText('Home 5')).toBeTruthy();
    const today = weekDays()[3]!.value;
    expect(mockFixtures).toHaveBeenLastCalledWith(today, undefined);
    fireEvent.press(await screen.findByText('La Liga'));
    await waitFor(() => expect(mockFixtures).toHaveBeenLastCalledWith(today, 'la-liga'));
    fireEvent.press(screen.getByText(en.clubs.tomorrow));
    await waitFor(() => expect(mockFixtures).toHaveBeenLastCalledWith(weekDays()[4]!.value, 'la-liga'));
  });

  it('shows the league table for the first league, and another when picked', async () => {
    mockLive.mockResolvedValue({ available: true, items: [] });
    mockStandings.mockResolvedValue({
      available: true,
      groups: [{ name: 'Table', rows: [{ rank: 1, team: { id: 9, name: 'Leaders FC', logo: null }, played: 10, won: 8, drawn: 1, lost: 1, goalDifference: 15, points: 25, form: null }] }],
    });
    await show();
    fireEvent.press(screen.getByText(en.clubs.tab.tables));
    expect(await screen.findByText('Leaders FC')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
    expect(mockStandings).toHaveBeenLastCalledWith('premier-league');
    fireEvent.press(screen.getByText('La Liga'));
    await waitFor(() => expect(mockStandings).toHaveBeenLastCalledWith('la-liga'));
  });
});
