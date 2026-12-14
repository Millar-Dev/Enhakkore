import { isReady, resolveIncoming } from '@/core/links';
import gamingEn from '../src/core/i18n/locales/areas/gaming.en.json';
import gamingSw from '../src/core/i18n/locales/areas/gaming.sw.json';
import { filterGames, guildDetailsOk, guildEvidenceOk, joinState, localIso, matchStateKey, monthValue, myMatchLabelKey, myTab, one, parseUsernames, paths, qs, scoreInput, stagesOf, unlockPercent } from '../src/features/gaming/logic';
import { initialSuggest, suggestBody, suggestProblems } from '../src/features/suggest/logic';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-linking', () => ({ openURL: jest.fn() }));

describe('gaming routes', () => {
  it('builds query strings from set values only', () => {
    expect(qs({})).toBe('');
    expect(qs({ a: '1', b: '', c: undefined, d: null, e: false })).toBe('?a=1');
    expect(qs({ q: 'a b&c' })).toBe('?q=a%20b%26c');
  });

  it('points every gaming link at an app screen, never the website', () => {
    const all = [
      paths.group('lions fc', 'tok'),
      paths.groups,
      paths.guilds('g1'),
      paths.registerGuild('g1'),
      paths.match('m1'),
      paths.matchFinder('g1'),
      paths.sessions(true),
      paths.session('s1'),
      paths.tournaments,
      paths.tournament('cup'),
      paths.newTournament,
      paths.leaderboards('g1'),
      paths.competitions,
      paths.games,
      paths.game('pubg'),
      paths.me({ tab: 'cards', newCard: true, game: 'g1' }),
      paths.suggest('GAMING', 'world'),
      paths.legal,
    ];
    for (const href of all) {
      expect(href.startsWith('/')).toBe(true);
      expect(href).not.toMatch(/https?:|experiences\//);
      expect(isReady(href.split('?')[0])).toBe(true);
    }
    expect(paths.group('lions fc', 'tok')).toBe('/gaming/groups/lions%20fc?invite=tok');
    expect(paths.me({ tab: 'cards', newCard: true, game: 'g1' })).toBe('/gaming/me?tab=cards&new=1&game=g1');
    expect(paths.sessions()).toBe('/gaming/sessions');
  });

  it('opens the new gaming screens from app links', () => {
    expect(resolveIncoming('enhakkore://gaming/guilds')).toBe('/gaming/guilds');
    expect(resolveIncoming('enhakkore://gaming/tournaments/new')).toBe('/gaming/tournaments/new');
    expect(resolveIncoming('enhakkore://gaming/matches/abc')).toBe('/gaming/matches/abc');
    expect(resolveIncoming('enhakkore://suggest')).toBe('/suggest');
  });

  it('reads route parameters safely', () => {
    expect(one(['a', 'b'])).toBe('a');
    expect(one('')).toBeUndefined();
    expect(myTab('guilds')).toBe('guilds');
    expect(myTab('nope')).toBe('cards');
    expect(myTab(undefined)).toBe('cards');
  });
});

describe('gaming rules', () => {
  it('turns a local day and time into ISO, or nothing', () => {
    expect(localIso('2026-12-14', '18:30')).toBe(new Date(2026, 11, 14, 18, 30).toISOString());
    expect(localIso('2026-12-14', '25:00')).toBe('');
    expect(localIso('14/12/2026', '18:30')).toBe('');
    expect(monthValue(2024, 3)).toBe('2024-03');
  });

  it('describes a match the way the website does', () => {
    expect(matchStateKey({ status: 'PENDING', resultStatus: 'NONE', scheduledAt: null })).toBe('pending');
    expect(matchStateKey({ status: 'COMPLETED', resultStatus: 'VERIFIED', scheduledAt: null })).toBe('verified');
    expect(matchStateKey({ status: 'COMPLETED', resultStatus: 'CONFIRMED', scheduledAt: null })).toBe('confirmed');
    expect(matchStateKey({ status: 'ACCEPTED', resultStatus: 'NONE', scheduledAt: '2026-12-20T18:00:00Z' })).toBe('scheduled');
    expect(matchStateKey({ status: 'ACCEPTED', resultStatus: 'NONE', scheduledAt: null })).toBe('unscheduled');
    expect(myMatchLabelKey({ status: 'PENDING', resultStatus: 'NONE', mySide: 'AWAY' })).toBe('yourAnswer');
    expect(myMatchLabelKey({ status: 'PENDING', resultStatus: 'NONE', mySide: 'HOME' })).toBe('waitingThem');
    expect(myMatchLabelKey({ status: 'ACCEPTED', resultStatus: 'REPORTED', mySide: 'HOME' })).toBe('toConfirm');
    expect(myMatchLabelKey({ status: 'COMPLETED', resultStatus: 'VOID', mySide: 'HOME' })).toBe('voided');
    expect(myMatchLabelKey({ status: 'CANCELLED', resultStatus: 'NONE', mySide: null })).toBe('cancelled');
    expect(scoreInput('1a23 4')).toBe('123');
  });

  it('cleans usernames for a guild application', () => {
    expect(parseUsernames('@Alice, bob;bob  x carol.k', ['carol.k'])).toEqual(['alice', 'bob']);
    const many = Array.from({ length: 10 }, (_, i) => `user${i}`).join(' ');
    expect(parseUsernames(many, Array.from({ length: 95 }, (_, i) => `old${i}`))).toHaveLength(5);
  });

  it('checks guild application steps', () => {
    const f = { gameId: 'g', guildName: 'Lions', gameGuildId: '12345', applicantPlayerId: '999' };
    expect(guildDetailsOk(f)).toBe(true);
    expect(guildDetailsOk({ ...f, gameGuildId: '12' })).toBe(false);
    expect(guildDetailsOk({ ...f, gameId: '' })).toBe(false);
    expect(guildEvidenceOk([{ kind: 'GUILD' }])).toBe(false);
    expect(guildEvidenceOk([{ kind: 'GUILD' }, { kind: 'PROFILE' }])).toBe(true);
  });

  it('chooses the join action in the website order', () => {
    const g = { privacy: 'PUBLIC', joinMode: 'INSTANT', verified: true, recruiting: true };
    expect(joinState(g, null, false, null)).toBe('signIn');
    expect(joinState(g, { status: 'ACTIVE' }, true, null)).toBe('member');
    expect(joinState(g, { status: 'INVITED' }, true, 'tok')).toBe('acceptInvite');
    expect(joinState({ ...g, privacy: 'INVITE' }, null, true, 'tok')).toBe('inviteLink');
    expect(joinState(g, { status: 'PENDING' }, true, null)).toBe('pending');
    expect(joinState({ ...g, privacy: 'INVITE' }, null, true, null)).toBe('inviteOnly');
    expect(joinState({ ...g, recruiting: false }, null, true, null)).toBe('notRecruiting');
    expect(joinState({ ...g, joinMode: 'APPROVAL' }, null, true, null)).toBe('apply');
    expect(joinState(g, null, true, null)).toBe('join');
  });

  it('filters and orders the games directory', () => {
    const games = [
      { name: 'PUBG Mobile', group: 'Shooter', supportsGuilds: true, players: 5 },
      { name: 'FIFA', group: 'Sports', supportsGuilds: false, players: 50 },
      { name: 'Hidden', group: 'Sports', enabled: false },
    ];
    expect(filterGames(games, {}).map((g) => g.name)).toEqual(['PUBG Mobile', 'FIFA']);
    expect(filterGames(games, { q: 'pub' }).map((g) => g.name)).toEqual(['PUBG Mobile']);
    expect(filterGames(games, { type: 'Sports' }).map((g) => g.name)).toEqual(['FIFA']);
    expect(filterGames(games, { guilds: 'yes' }).map((g) => g.name)).toEqual(['PUBG Mobile']);
    expect(filterGames(games, { sort: 'popular' }).map((g) => g.name)).toEqual(['FIFA', 'PUBG Mobile']);
  });

  it('measures progress to unlocking and groups bracket rounds', () => {
    expect(unlockPercent({ members: 2500, threshold: 10000 })).toBe(25);
    expect(unlockPercent({ members: 20000, threshold: 10000 })).toBe(100);
    expect(stagesOf([{ stage: 'WINNERS', round: 2 }, { stage: 'WINNERS', round: 1 }, { stage: 'GRAND_FINAL', round: 1 }])).toEqual([
      { stage: 'WINNERS', rounds: [1, 2] },
      { stage: 'GRAND_FINAL', rounds: [1] },
    ]);
  });
});

describe('community requests', () => {
  it('starts gaming and world requests worldwide', () => {
    expect(initialSuggest('GAMING').countryCode).toBe('WORLD');
    expect(initialSuggest('SPORTS', 'world').countryCode).toBe('WORLD');
    expect(initialSuggest('SPORTS').countryCode).toBe('TZ');
    expect(initialSuggest('NOPE').section).toBe('SPORTS');
  });

  it('checks lengths and trims what it sends', () => {
    const f = { ...initialSuggest('GAMING'), interest: ' Rocket League ', name: 'RL Fans', reason: 'Lots of players here', details: ' ' };
    expect(suggestProblems(f)).toEqual([]);
    expect(suggestProblems({ ...f, name: 'ab', reason: 'short' })).toEqual(['name', 'reason']);
    expect(suggestBody(f)).toEqual({ section: 'GAMING', interest: 'Rocket League', name: 'RL Fans', countryCode: 'WORLD', reason: 'Lots of players here', details: undefined });
  });
});

describe('gaming translations', () => {
  type Tree = { [k: string]: string | Tree };
  const flat = (o: Tree, prefix = ''): Record<string, string> =>
    Object.entries(o).reduce<Record<string, string>>((acc, [k, v]) => (typeof v === 'string' ? { ...acc, [prefix + k]: v } : { ...acc, ...flat(v, `${prefix}${k}.`) }), {});
  const en = flat(gamingEn as Tree);
  const sw = flat(gamingSw as Tree);

  it('has every English text in Swahili, with the same placeholders', () => {
    expect(Object.keys(sw).sort()).toEqual(Object.keys(en).sort());
    const holes = (s: string) => (s.match(/{{\s*\w+\s*}}/g) ?? []).map((h) => h.replace(/\s/g, '')).sort();
    for (const key of Object.keys(en)) expect([key, holes(sw[key])]).toEqual([key, holes(en[key])]);
  });
});
