import type { SportsFixture } from '@enhakkore/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { initI18n } from '@/core/i18n';
import en from '@/core/i18n/locales/en.json';
import { ClubMatchScreen, LeagueScreen, TeamScreen } from '@/features/predictions/ClubsScreens';
import { ClubsView } from '@/features/predictions/ClubsView';
import { byLeague, eventIcon, goalDiff, hasMatchPage, localDay, matchLeagues, matchState, weekDays } from '@/features/predictions/clubs';

const mockLive = jest.fn();
const mockFixtures = jest.fn();
const mockStandings = jest.fn();
const mockLeagues = jest.fn();
const mockLeague = jest.fn();
const mockTeam = jest.fn();
const mockSearch = jest.fn();
const mockMatch = jest.fn();
const mockPush = jest.fn();

jest.mock('@/core/api', () => ({
  api: {
    sports: {
      leagues: (...a: unknown[]) => mockLeagues(...a),
      live: (...a: unknown[]) => mockLive(...a),
      fixtures: (...a: unknown[]) => mockFixtures(...a),
      standings: (...a: unknown[]) => mockStandings(...a),
      league: (...a: unknown[]) => mockLeague(...a),
      team: (...a: unknown[]) => mockTeam(...a),
      search: (...a: unknown[]) => mockSearch(...a),
      match: (...a: unknown[]) => mockMatch(...a),
    },
  },
}));
jest.mock('expo-router', () => {
  const router = { push: (...a: unknown[]) => mockPush(...a), back: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  return { router, useRouter: () => router };
});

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
async function show(node: React.ReactElement = <ClubsView header={<Text>Header</Text>} />) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeAll(() => initI18n('en'));
afterEach(() => {
  client?.clear();
  client = null;
});
beforeEach(() => {
  for (const m of [mockLive, mockFixtures, mockStandings, mockLeagues, mockLeague, mockTeam, mockSearch, mockMatch, mockPush]) m.mockReset();
  mockLeagues.mockResolvedValue({ available: true, connected: true, items: LEAGUES });
});

describe('Teams & Clubs helpers', () => {
  it('lists seven days around today on the member calendar (account zone → phone)', () => {
    // 23:30 on 31 Dec in Dar es Salaam (the phone zone in these tests) is still 31 Dec there.
    const days = weekDays(new Date('2026-12-31T20:30:00Z'));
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

  it('opens a match page only for the data service ids, finds leagues by name, and marks match events', () => {
    expect(hasMatchPage({ id: 12345 })).toBe(true);
    expect(hasMatchPage({ id: 'local-abc' })).toBe(false);
    expect(hasMatchPage({ id: 0 })).toBe(false);
    expect(matchLeagues(LEAGUES, 'liga').map((l) => l.slug)).toEqual(['la-liga']);
    expect(matchLeagues(LEAGUES, 'epl').map((l) => l.slug)).toEqual(['premier-league']);
    expect(matchLeagues(LEAGUES, 'e')).toEqual([]);
    expect(eventIcon('Goal', 'Normal Goal')).toBe('⚽️');
    expect(eventIcon('Card', 'Red Card')).toBe('🟥');
    expect(eventIcon('Card', 'Yellow Card')).toBe('🟨');
    expect(eventIcon('subst', '')).toBe('🔁');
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
    await fireEvent.press(screen.getByText(en.clubs.tab.fixtures));
    expect(await screen.findByText('Home 5')).toBeTruthy();
    const today = weekDays()[3]!.value;
    expect(mockFixtures).toHaveBeenLastCalledWith(today, undefined);
    await fireEvent.press(await screen.findByText('La Liga'));
    await waitFor(() => expect(mockFixtures).toHaveBeenLastCalledWith(today, 'la-liga'));
    await fireEvent.press(screen.getByText(en.clubs.tomorrow));
    await waitFor(() => expect(mockFixtures).toHaveBeenLastCalledWith(weekDays()[4]!.value, 'la-liga'));
  });

  it('shows the league table for the first league, and another when picked', async () => {
    mockLive.mockResolvedValue({ available: true, items: [] });
    mockStandings.mockResolvedValue({
      available: true,
      groups: [{ name: 'Table', rows: [{ rank: 1, team: { id: 9, name: 'Leaders FC', logo: null }, played: 10, won: 8, drawn: 1, lost: 1, goalDifference: 15, points: 25, form: null }] }],
    });
    await show();
    await fireEvent.press(screen.getByText(en.clubs.tab.tables));
    expect(await screen.findByText('Leaders FC')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
    expect(mockStandings).toHaveBeenLastCalledWith('premier-league');
    await fireEvent.press(screen.getByText('La Liga'));
    await waitFor(() => expect(mockStandings).toHaveBeenLastCalledWith('la-liga'));
  });
});

const TABLE = { name: 'Table', rows: [{ rank: 1, team: { id: 9, name: 'Leaders FC', logo: null }, played: 10, won: 8, drawn: 1, lost: 1, goalDifference: 15, points: 25, form: null }] };

describe('Teams & Clubs step 2', () => {
  beforeEach(() => mockLive.mockResolvedValue({ available: true, items: [] }));

  it('a match opens its page; a table row opens the team', async () => {
    mockLive.mockResolvedValue({ available: true, items: [fx(77, { live: true, minute: 5, status: '1H' })] });
    mockStandings.mockResolvedValue({ available: true, groups: [TABLE] });
    await show();
    await fireEvent.press(await screen.findByText('Home 77'));
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/match/77');
    await fireEvent.press(screen.getByText('Premier League'));
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/league/premier-league');
    await fireEvent.press(screen.getByText(en.clubs.tab.tables));
    await fireEvent.press(await screen.findByText('Leaders FC'));
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/team/9');
  });

  it('searches teams from three letters and followed leagues by name', async () => {
    mockSearch.mockResolvedValue({ available: true, teams: [{ id: 133604, name: 'Arsenal', logo: null, country: 'England' }] });
    await show();
    await fireEvent.changeText(screen.getByTestId('clubs-search'), 'ar');
    expect(await screen.findByText(en.clubs.searchMore)).toBeTruthy();
    expect(mockSearch).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId('clubs-search'), 'arsenal');
    await fireEvent.press(await screen.findByText('Arsenal'));
    expect(mockSearch).toHaveBeenLastCalledWith('arsenal');
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/team/133604');
    await fireEvent.changeText(screen.getByTestId('clubs-search'), 'liga');
    await fireEvent.press(await screen.findByText('La Liga'));
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/league/la-liga');
  });

  it('lists a league\'s teams and all followed leagues', async () => {
    mockLeague.mockResolvedValue({ available: true, league: { slug: 'premier-league', name: 'Premier League', logo: null }, upcoming: [], results: [], standings: [], teams: [{ id: 1, name: 'Arsenal', logo: null }, { id: 2, name: 'Chelsea', logo: null }] });
    await show();
    await fireEvent.press(screen.getByText(en.clubs.tab.teams));
    expect(await screen.findByText('Chelsea')).toBeTruthy();
    expect(mockLeague).toHaveBeenLastCalledWith('premier-league', null);
    await fireEvent.press(screen.getByText(en.clubs.tab.leagues));
    expect(await screen.findAllByTestId('clubs-league')).toHaveLength(2);
  });

  it('league page: table, fixtures, results and teams', async () => {
    mockLeague.mockResolvedValue({
      available: true,
      league: { slug: 'premier-league', name: 'Premier League', logo: null, seasonLabel: '2026-2027' },
      upcoming: [fx(1)], results: [fx(2, { finished: true, status: 'FT', score: { home: 3, away: 0 } })], standings: [TABLE], teams: [{ id: 9, name: 'Leaders FC', logo: null }],
    });
    await show(<LeagueScreen slug="premier-league" />);
    expect(await screen.findByText('Season 2026-2027')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.clubs.leagueTab.fixtures));
    expect(screen.getByText('Home 1')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.clubs.leagueTab.results));
    expect(screen.getByText('Home 2')).toBeTruthy();
  });

  it('team page: details, fixtures, results and squad', async () => {
    mockTeam.mockResolvedValue({
      available: true,
      team: { id: 9, name: 'Leaders FC', logo: null, country: 'England', founded: 1886, venue: 'Big Stadium, London' },
      competitions: [{ id: 39, name: 'Premier League', logo: null, slug: 'premier-league' }, { id: 1, name: 'Friendlies', logo: null, slug: 'friendlies' }],
      upcoming: [fx(3)], results: [], squad: [{ id: 1, name: 'Keeper One', age: 30, number: 1, position: 'Goalkeeper', photo: null }],
    });
    await show(<TeamScreen id="9" />);
    expect(await screen.findByText('Founded 1886')).toBeTruthy();
    expect(screen.getByText('Home 3')).toBeTruthy();
    await fireEvent.press(screen.getByText('Premier League ›'));
    expect(mockPush).toHaveBeenLastCalledWith('/clubs/league/premier-league');
    await fireEvent.press(screen.getByText(en.clubs.teamTab.results));
    expect(screen.getByText(en.clubs.noResultsYet)).toBeTruthy();
    await fireEvent.press(screen.getByText(en.clubs.teamTab.squad));
    expect(screen.getByText('Keeper One')).toBeTruthy();
    expect(screen.getByText('Goalkeeper')).toBeTruthy();
  });

  it('match page: score, events, lineups, stats and only the sections with data', async () => {
    mockMatch.mockResolvedValue({
      available: true,
      fixture: fx(50, { finished: true, status: 'FT', score: { home: 2, away: 1 } }),
      events: [{ minute: 23, extra: null, teamId: 1, team: 'Home 50', player: 'Striker', assist: null, type: 'Goal', detail: 'Normal Goal' }],
      lineups: [{ teamId: 1, team: 'Home 50', logo: null, formation: '4-3-3', coach: null, startXI: [{ name: 'Starter', number: 9, pos: 'F', photo: null }], substitutes: [] }],
      statistics: [{ teamId: 1, team: 'Home 50', items: [{ type: 'Shots on Goal', value: 6 }] }, { teamId: 2, team: 'Away 50', items: [{ type: 'Shots on Goal', value: 2 }] }],
      h2h: [], form: { home: [], away: [] }, table: [],
      info: { referee: 'A. Referee', spectators: 40000, season: '2026-2027', city: null },
    });
    await show(<ClubMatchScreen id="50" />);
    expect(await screen.findByText('2 – 1')).toBeTruthy();
    expect(screen.getByText('Striker')).toBeTruthy();
    expect(screen.getByText('Referee: A. Referee')).toBeTruthy();
    expect(screen.queryByText(en.clubs.matchTab.h2h)).toBeNull();
    expect(screen.queryByText(en.clubs.matchTab.table)).toBeNull();
    await fireEvent.press(screen.getByText(en.clubs.matchTab.lineups));
    expect(screen.getByText('Starter')).toBeTruthy();
    await fireEvent.press(screen.getByText(en.clubs.matchTab.stats));
    expect(screen.getByText('Shots on Goal')).toBeTruthy();
    expect(mockMatch).toHaveBeenCalledWith('50');
  });

  it('match page says so when the data service is not connected', async () => {
    mockMatch.mockResolvedValue({ available: false, connected: false });
    await show(<ClubMatchScreen id="50" />);
    expect(await screen.findByText(en.clubs.unavailableTitle)).toBeTruthy();
  });
});

describe('Teams & Clubs league pages show only real data', () => {
  const base = { available: true, league: { slug: 'copa-del-rey', name: 'Copa del Rey', logo: null, seasonLabel: '2026-2027' }, upcoming: [], results: [], standings: [], teams: [], covered: true, currentSeason: '2026-2027', seasons: ['2026-2027', '2025-2026'], showingPrevious: false, teamsSource: null };

  it('only tabs with data are offered; clubs from matches are labelled', async () => {
    mockLeague.mockResolvedValue({ ...base, season: '2026-2027', upcoming: [fx(1)], teams: [{ id: 31, name: 'Real Madrid', logo: null, country: null }], teamsSource: 'fixtures', sections: { table: 'empty', fixtures: 'ok', results: 'empty', teams: 'ok' } });
    await show(<LeagueScreen slug="copa-del-rey" />);
    expect(await screen.findByText('Home 1')).toBeTruthy();
    expect(screen.queryByText(en.clubs.leagueTab.table)).toBeNull();
    expect(screen.queryByText(en.clubs.leagueTab.results)).toBeNull();
    await fireEvent.press(screen.getByText(en.clubs.leagueTab.teams));
    expect(screen.getByText('Real Madrid')).toBeTruthy();
    expect(screen.getByText(en.clubs.teamsFromFixtures)).toBeTruthy();
  });

  it('a season can be picked; the previous season shown instead of an empty one is explained', async () => {
    mockLeague.mockResolvedValue({ ...base, season: '2025-2026', showingPrevious: true, results: [fx(2, { finished: true, status: 'FT', score: { home: 1, away: 0 } })], sections: { table: 'empty', fixtures: 'empty', results: 'ok', teams: 'empty' } });
    await show(<LeagueScreen slug="copa-del-rey" />);
    expect(await screen.findByText('The 2026-2027 season has no information yet, so 2025-2026 is shown.')).toBeTruthy();
    expect(screen.getByText('Home 2')).toBeTruthy();
    await fireEvent.press(screen.getByText('2026-2027'));
    expect(mockLeague).toHaveBeenLastCalledWith('copa-del-rey', '2026-2027');
  });

  it('nothing published for the season says so, with no tabs', async () => {
    mockLeague.mockResolvedValue({ ...base, season: '2026-2027', seasons: ['2026-2027'], sections: { table: 'empty', fixtures: 'empty', results: 'empty', teams: 'empty' } });
    await show(<LeagueScreen slug="copa-del-rey" />);
    expect(await screen.findByText('Nothing has been published for the 2026-2027 season yet.')).toBeTruthy();
    for (const k of ['table', 'fixtures', 'results', 'teams'] as const) expect(screen.queryByText(en.clubs.leagueTab[k])).toBeNull();
  });

  it('a provider failure is not shown as no data, and offers a retry', async () => {
    mockLeague.mockResolvedValue({ ...base, season: '2026-2027', sections: { table: 'empty', fixtures: 'error', results: 'error', teams: 'error' } });
    await show(<LeagueScreen slug="tanzania-premier-league" />);
    expect(await screen.findByText(en.clubs.leagueUnavailable)).toBeTruthy();
    expect(screen.queryByText('Nothing has been published for the 2026-2027 season yet.')).toBeNull();
    await fireEvent.press(screen.getByText(en.common.retry));
    await waitFor(() => expect(mockLeague.mock.calls.length).toBeGreaterThan(1));
  });

  it('a competition the provider does not hold says so', async () => {
    mockLeague.mockResolvedValue({ ...base, covered: false, season: null, seasons: [], sections: { table: 'empty', fixtures: 'empty', results: 'empty', teams: 'empty' } });
    await show(<LeagueScreen slug="kenyan-premier-league" />);
    expect(await screen.findByText(en.clubs.notCovered)).toBeTruthy();
  });

  it('a part that failed while others show is noted with a retry', async () => {
    mockLeague.mockResolvedValue({ ...base, season: '2026-2027', standings: [TABLE], sections: { table: 'ok', fixtures: 'error', results: 'error', teams: 'ok' }, teams: [{ id: 9, name: 'Leaders FC', logo: null, country: 'England' }] });
    await show(<LeagueScreen slug="premier-league" />);
    expect(await screen.findByText('Some information (Fixtures, Results) is temporarily unavailable.')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
  });

  it('league directory shows country, season and a no-data hint; search finds by country', async () => {
    mockLive.mockResolvedValue({ available: true, items: [] });
    mockFixtures.mockResolvedValue({ available: true, items: [] });
    mockLeagues.mockResolvedValue({ available: true, items: [
      { slug: 'tanzania-premier-league', name: 'Tanzania Premier League', shortName: 'NBC PL', level: 'DOMESTIC', country: 'TZ', countryName: 'Tanzania', logo: null, seasonLabel: '2026-2027', coverage: 'partial' },
      { slug: 'caf-champions-league', name: 'CAF Champions League', shortName: 'CAF CL', level: 'CONTINENTAL', country: null, countryName: null, logo: null, seasonLabel: null, coverage: 'none' },
    ] });
    await show();
    await fireEvent.press(await screen.findByText(en.clubs.tab.leagues));
    expect(await screen.findByText('Tanzania · 2026-2027')).toBeTruthy();
    expect(screen.getByText(`Continental · ${en.clubs.noData}`)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('clubs-search'), 'tanzania');
    expect((await screen.findAllByText('Tanzania Premier League')).length).toBeGreaterThan(0);
  });
});
