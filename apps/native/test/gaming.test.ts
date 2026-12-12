import { resolveIncoming } from '@/core/links';
import { genresOf, isLocked, matchTitle, popularGames } from '../src/features/gaming/data';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

describe('Gaming Hub rules', () => {
  it('locks tournaments and leaderboards only when the server says so', () => {
    expect(isLocked({ members: 120, threshold: 10000, unlocked: false })).toBe(true);
    expect(isLocked({ members: 12000, threshold: 10000, unlocked: true })).toBe(false);
    expect(isLocked(undefined)).toBe(false);
  });

  it('lists featured games first, then by players', () => {
    const games = [
      { slug: 'a', featured: false, players: 50 },
      { slug: 'b', featured: true, players: 2 },
      { slug: 'c', featured: false, players: 90 },
    ];
    expect(popularGames(games).map((g) => g.slug)).toEqual(['b', 'c', 'a']);
    expect(games.map((g) => g.slug)).toEqual(['a', 'b', 'c']);
  });

  it('collects each genre once', () => {
    expect(genresOf([{ group: 'Shooter' }, { group: null }, { group: 'Sports' }, { group: 'Shooter' }])).toEqual(['Shooter', 'Sports']);
  });

  it('shows a score only once both sides have one', () => {
    const base = { home: { name: 'Lions' }, away: { name: 'Eagles' } };
    expect(matchTitle({ ...base, homeScore: null, awayScore: null }, 'TBC')).toBe('Lions vs Eagles');
    expect(matchTitle({ ...base, homeScore: 2, awayScore: 1 }, 'TBC')).toBe('Lions 2 – 1 Eagles');
    expect(matchTitle({ home: null, away: null, homeScore: null, awayScore: null }, 'TBC')).toBe('TBC vs TBC');
  });
});

describe('Gaming Hub links', () => {
  it('opens the hub, communities and game pages in the app', () => {
    expect(resolveIncoming('https://theenhakkore.com/experiences/gaming')).toBe('/gaming');
    expect(resolveIncoming('https://theenhakkore.com/experiences/gaming/communities?genre=Shooter')).toBe('/gaming/communities');
    expect(resolveIncoming('https://theenhakkore.com/experiences/gaming/games/free-fire')).toBe('/gaming/games/free-fire');
  });

  it('keeps pages the app does not have yet on the website', () => {
    const url = 'https://theenhakkore.com/experiences/gaming/guilds';
    expect(resolveIncoming(url)).toBe(`/open?url=${encodeURIComponent(url)}`);
    const t = 'https://theenhakkore.com/experiences/gaming/some-tournament';
    expect(resolveIncoming(t)).toBe(`/open?url=${encodeURIComponent(t)}`);
  });
});
