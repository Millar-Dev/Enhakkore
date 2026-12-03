/**
 * The bookmaker market catalogue for the Bet Slip Builder: the markets
 * BetPawa and SportyBet list for a football match, each with its options.
 * The numbers in a market (a line, a handicap, a score, a player, a time
 * interval) are typed by the admin; odds are always typed by hand. Nothing
 * here comes from a data provider and no odds are suggested.
 *
 * Markets the automatic result check understands are stored under their
 * checkable key (e.g. 1X2 → MATCH_RESULT); all others are stored as a named
 * selection ("Half Time/Full Time | Full Time — 1/X") and settled by the team.
 */
import type { PickKey } from './predictions';

export type BookKind =
  | 'x12' | 'dc' | 'dnb' | 'yn' | 'ou' | 'hcp3' | 'hcp2' | 'list' | 'score' | 'player'
  | 'interval' | 'nextgoal' | 'dc_yn' | 'x12_ou' | 'x12_yn' | 'ou_yn' | 'text';

export interface BookMarket {
  key: string;
  group: string;
  label: string;
  period: string;
  kind: BookKind;
  /** A team market: the home or the away side only. */
  team?: 'HOME' | 'AWAY';
  /** Lines offered first; any other can be typed. */
  lines?: number[];
  /** Fixed options for a `list` market. */
  list?: string[];
  /** Options for a `player` market. */
  playerPicks?: { code: string; pick?: PickKey }[];
  /** The checkable market this maps to (results then settle from real data where available). */
  settle?: string;
}

const GOALS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
const TEAM_GOALS = [0.5, 1.5, 2.5, 3.5];
const HALF_GOALS = [0.5, 1.5, 2.5, 3.5];
const CORNERS = [6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5];
const TEAM_CORNERS = [2.5, 3.5, 4.5, 5.5, 6.5];
const HALF_CORNERS = [3.5, 4.5, 5.5, 6.5];
const CARDS = [1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
const TEAM_CARDS = [0.5, 1.5, 2.5, 3.5];
const HCP3 = [-3, -2, -1, 1, 2, 3];
const HCP2 = [-2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5];
export const BOOK_INTERVALS = ['1–15', '16–30', '31–45+', '46–60', '61–75', '76–90+'];

const FT = 'Full Time';
const H1 = '1st Half';
const H2 = '2nd Half';

export const BOOK_MARKETS: BookMarket[] = [
  // Main
  { key: 'FT_1X2', group: 'Main', label: '1X2', period: FT, kind: 'x12', settle: 'MATCH_RESULT' },
  { key: 'FT_DC', group: 'Main', label: 'Double Chance', period: FT, kind: 'dc', settle: 'DOUBLE_CHANCE' },
  { key: 'FT_BTTS', group: 'Main', label: 'Both Teams To Score', period: FT, kind: 'yn', settle: 'BTTS' },
  { key: 'FT_OU', group: 'Main', label: 'Over/Under', period: FT, kind: 'ou', lines: GOALS, settle: 'GOALS' },
  { key: 'FT_DNB', group: 'Main', label: 'Draw No Bet', period: FT, kind: 'dnb', settle: 'DRAW_NO_BET' },
  { key: 'FT_HCP3', group: 'Main', label: '3-Way Handicap', period: FT, kind: 'hcp3', lines: HCP3, settle: 'HANDICAP' },
  { key: 'FT_HCP2', group: 'Main', label: '2-Way Handicap', period: FT, kind: 'hcp2', lines: HCP2 },
  { key: 'FT_CS', group: 'Main', label: 'Correct Score', period: FT, kind: 'score' },
  { key: 'FT_HTFT', group: 'Main', label: 'Half Time/Full Time', period: FT, kind: 'list', list: ['1/1', '1/X', '1/2', 'X/1', 'X/X', 'X/2', '2/1', '2/X', '2/2'] },
  { key: 'NEXT_GOAL', group: 'Main', label: 'Next Goal', period: FT, kind: 'nextgoal' },

  // Goals
  { key: 'HOME_OU', group: 'Goals', label: 'Over/Under', period: FT, kind: 'ou', team: 'HOME', lines: TEAM_GOALS, settle: 'GOALS' },
  { key: 'AWAY_OU', group: 'Goals', label: 'Over/Under', period: FT, kind: 'ou', team: 'AWAY', lines: TEAM_GOALS, settle: 'GOALS' },
  { key: 'FT_EXACT', group: 'Goals', label: 'Total Goals Exact', period: FT, kind: 'list', list: ['0', '1', '2', '3', '4', '5', '6+'] },
  { key: 'FT_MULTI', group: 'Goals', label: 'Multigoals', period: FT, kind: 'list', list: ['1–2', '1–3', '1–4', '2–3', '2–4', '2–5', '3–4', '3–5', '3–6', '4–6', '7+', 'No goal'] },
  { key: 'FT_OE', group: 'Goals', label: 'Odd/Even', period: FT, kind: 'list', list: ['Odd', 'Even'] },
  { key: 'HOME_SCORE', group: 'Goals', label: 'Team To Score', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_SCORE', group: 'Goals', label: 'Team To Score', period: FT, kind: 'yn', team: 'AWAY' },
  { key: 'HOME_CLEAN', group: 'Goals', label: 'Clean Sheet', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_CLEAN', group: 'Goals', label: 'Clean Sheet', period: FT, kind: 'yn', team: 'AWAY' },
  { key: 'HOME_NIL', group: 'Goals', label: 'Win To Nil', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_NIL', group: 'Goals', label: 'Win To Nil', period: FT, kind: 'yn', team: 'AWAY' },
  { key: 'FIRST_SCORE', group: 'Goals', label: 'First Team To Score', period: FT, kind: 'nextgoal' },
  { key: 'LAST_SCORE', group: 'Goals', label: 'Last Team To Score', period: FT, kind: 'nextgoal' },
  { key: 'HALF_MOST', group: 'Goals', label: 'Half With Most Goals', period: FT, kind: 'list', list: ['1st Half', '2nd Half', 'Equal'] },
  { key: 'BOTH_HALVES_OU', group: 'Goals', label: 'Both Halves Over 1.5', period: FT, kind: 'yn' },
  { key: 'HOME_BOTH_HALVES', group: 'Goals', label: 'Score In Both Halves', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_BOTH_HALVES', group: 'Goals', label: 'Score In Both Halves', period: FT, kind: 'yn', team: 'AWAY' },
  { key: 'HOME_WIN_EITHER', group: 'Goals', label: 'Win Either Half', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_WIN_EITHER', group: 'Goals', label: 'Win Either Half', period: FT, kind: 'yn', team: 'AWAY' },
  { key: 'HOME_WIN_BOTH', group: 'Goals', label: 'Win Both Halves', period: FT, kind: 'yn', team: 'HOME' },
  { key: 'AWAY_WIN_BOTH', group: 'Goals', label: 'Win Both Halves', period: FT, kind: 'yn', team: 'AWAY' },

  // Halves
  { key: 'H1_1X2', group: 'Halves', label: '1X2', period: H1, kind: 'x12' },
  { key: 'H2_1X2', group: 'Halves', label: '1X2', period: H2, kind: 'x12' },
  { key: 'H1_DC', group: 'Halves', label: 'Double Chance', period: H1, kind: 'dc' },
  { key: 'H2_DC', group: 'Halves', label: 'Double Chance', period: H2, kind: 'dc' },
  { key: 'H1_OU', group: 'Halves', label: 'Over/Under', period: H1, kind: 'ou', lines: HALF_GOALS },
  { key: 'H2_OU', group: 'Halves', label: 'Over/Under', period: H2, kind: 'ou', lines: HALF_GOALS },
  { key: 'H1_BTTS', group: 'Halves', label: 'Both Teams To Score', period: H1, kind: 'yn' },
  { key: 'H2_BTTS', group: 'Halves', label: 'Both Teams To Score', period: H2, kind: 'yn' },
  { key: 'H1_DNB', group: 'Halves', label: 'Draw No Bet', period: H1, kind: 'dnb' },
  { key: 'H1_HCP3', group: 'Halves', label: '3-Way Handicap', period: H1, kind: 'hcp3', lines: HCP3 },
  { key: 'H2_HCP3', group: 'Halves', label: '3-Way Handicap', period: H2, kind: 'hcp3', lines: HCP3 },
  { key: 'H1_CS', group: 'Halves', label: 'Correct Score', period: H1, kind: 'score' },
  { key: 'H2_CS', group: 'Halves', label: 'Correct Score', period: H2, kind: 'score' },
  { key: 'H1_OE', group: 'Halves', label: 'Odd/Even', period: H1, kind: 'list', list: ['Odd', 'Even'] },
  { key: 'INTERVAL_1X2', group: 'Halves', label: '1X2 Intervals', period: FT, kind: 'interval' },

  // Combos
  { key: 'DC_BTTS', group: 'Combos', label: 'Double Chance & Both Teams To Score', period: FT, kind: 'dc_yn' },
  { key: 'X12_OU', group: 'Combos', label: '1X2 & Over/Under', period: FT, kind: 'x12_ou', lines: [1.5, 2.5, 3.5, 4.5] },
  { key: 'X12_BTTS', group: 'Combos', label: '1X2 & Both Teams To Score', period: FT, kind: 'x12_yn' },
  { key: 'OU_BTTS', group: 'Combos', label: 'Over/Under & Both Teams To Score', period: FT, kind: 'ou_yn', lines: [1.5, 2.5, 3.5] },

  // Corners & cards
  { key: 'CORNERS_OU', group: 'Corners & Cards', label: 'Corners Over/Under', period: FT, kind: 'ou', lines: CORNERS, settle: 'CORNERS' },
  { key: 'HOME_CORNERS_OU', group: 'Corners & Cards', label: 'Corners Over/Under', period: FT, kind: 'ou', team: 'HOME', lines: TEAM_CORNERS, settle: 'CORNERS' },
  { key: 'AWAY_CORNERS_OU', group: 'Corners & Cards', label: 'Corners Over/Under', period: FT, kind: 'ou', team: 'AWAY', lines: TEAM_CORNERS, settle: 'CORNERS' },
  { key: 'H1_CORNERS_OU', group: 'Corners & Cards', label: 'Corners Over/Under', period: H1, kind: 'ou', lines: HALF_CORNERS },
  { key: 'CORNERS_1X2', group: 'Corners & Cards', label: 'Most Corners', period: FT, kind: 'x12' },
  { key: 'CORNERS_HCP', group: 'Corners & Cards', label: 'Corners Handicap', period: FT, kind: 'hcp2', lines: [-3.5, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.5] },
  { key: 'CARDS_OU', group: 'Corners & Cards', label: 'Cards Over/Under', period: FT, kind: 'ou', lines: CARDS, settle: 'CARDS' },
  { key: 'HOME_CARDS_OU', group: 'Corners & Cards', label: 'Cards Over/Under', period: FT, kind: 'ou', team: 'HOME', lines: TEAM_CARDS, settle: 'CARDS' },
  { key: 'AWAY_CARDS_OU', group: 'Corners & Cards', label: 'Cards Over/Under', period: FT, kind: 'ou', team: 'AWAY', lines: TEAM_CARDS, settle: 'CARDS' },
  { key: 'CARDS_1X2', group: 'Corners & Cards', label: 'Most Cards', period: FT, kind: 'x12' },
  { key: 'RED_CARD', group: 'Corners & Cards', label: 'Red Card', period: FT, kind: 'yn' },

  // Stats
  { key: 'SHOTS_OU', group: 'Stats', label: 'Total Shots Over/Under', period: FT, kind: 'ou', lines: [18.5, 20.5, 22.5, 24.5, 26.5, 28.5], settle: 'SHOTS' },
  { key: 'SOT_OU', group: 'Stats', label: 'Shots On Target Over/Under', period: FT, kind: 'ou', lines: [5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5], settle: 'SHOTS_ON_TARGET' },
  { key: 'FOULS_OU', group: 'Stats', label: 'Fouls Over/Under', period: FT, kind: 'ou', lines: [18.5, 20.5, 22.5, 24.5, 26.5], settle: 'FOULS' },
  { key: 'OFFSIDES_OU', group: 'Stats', label: 'Offsides Over/Under', period: FT, kind: 'ou', lines: [2.5, 3.5, 4.5, 5.5] },

  // Players
  { key: 'PLAYER_SCORER', group: 'Players', label: 'Goalscorer', period: FT, kind: 'player', settle: 'PLAYER_SCORE', playerPicks: [{ code: 'Anytime', pick: 'ANYTIME' }, { code: 'First', pick: 'FIRST' }, { code: 'Last', pick: 'LAST' }] },
  { key: 'PLAYER_2GOALS', group: 'Players', label: 'To Score 2 Or More', period: FT, kind: 'player', playerPicks: [{ code: 'Yes' }] },
  { key: 'PLAYER_HATTRICK', group: 'Players', label: 'To Score A Hat-trick', period: FT, kind: 'player', playerPicks: [{ code: 'Yes' }] },
  { key: 'PLAYER_ASSIST', group: 'Players', label: 'To Assist', period: FT, kind: 'player', playerPicks: [{ code: 'Yes' }] },
  { key: 'PLAYER_BOOKED', group: 'Players', label: 'To Be Booked', period: FT, kind: 'player', playerPicks: [{ code: 'Yes' }] },
  { key: 'PLAYER_SOT', group: 'Players', label: 'Shots On Target 1+', period: FT, kind: 'player', playerPicks: [{ code: 'Yes' }] },

  // Specials
  { key: 'PENALTY', group: 'Specials', label: 'Penalty Awarded', period: FT, kind: 'yn' },
  { key: 'OWN_GOAL', group: 'Specials', label: 'Own Goal', period: FT, kind: 'yn' },
  { key: 'CUSTOM', group: 'Other', label: 'Other market', period: FT, kind: 'text' },
];

export const BOOK_GROUPS = [...new Set(BOOK_MARKETS.map((m) => m.group))];
export const bookMarket = (key: string) => BOOK_MARKETS.find((m) => m.key === key);

/** The values typed into a market. */
export interface BookVars { line?: number | null; homeGoals?: number | null; awayGoals?: number | null; player?: string | null; interval?: string | null; goal?: number | null; marketText?: string | null; optionText?: string | null }

export interface BookOption { code: string; text: string; pick?: PickKey }

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** The name shown for a market, e.g. "Over/Under | Simba SC | Full Time". */
export function bookTitle(m: BookMarket, home = 'Home', away = 'Away', vars: BookVars = {}) {
  if (m.kind === 'text') return (vars.marketText || 'Other market').trim();
  const team = m.team === 'HOME' ? ` | ${home}` : m.team === 'AWAY' ? ` | ${away}` : '';
  const extra = m.kind === 'interval' && vars.interval ? ` ${vars.interval}` : m.kind === 'nextgoal' && m.key === 'NEXT_GOAL' && vars.goal ? ` (Goal ${vars.goal})` : '';
  return `${m.label}${extra}${team} | ${m.period}`;
}

/** Whether the market needs a number or name before its options make sense. */
export function bookNeeds(m: BookMarket): ('line' | 'score' | 'player' | 'interval' | 'goal' | 'text')[] {
  switch (m.kind) {
    case 'ou': case 'hcp3': case 'hcp2': case 'x12_ou': case 'ou_yn': return ['line'];
    case 'score': return ['score'];
    case 'player': return ['player'];
    case 'interval': return ['interval'];
    case 'nextgoal': return m.key === 'NEXT_GOAL' ? ['goal'] : [];
    case 'text': return ['text'];
    default: return [];
  }
}

/** The options of a market, worded as the bookmakers print them. */
export function bookOptions(m: BookMarket, home = 'Home', away = 'Away', vars: BookVars = {}): BookOption[] {
  const l = vars.line;
  const x12: BookOption[] = [{ code: '1', text: home, pick: 'HOME' }, { code: 'X', text: 'Draw', pick: 'DRAW' }, { code: '2', text: away, pick: 'AWAY' }];
  switch (m.kind) {
    case 'x12': return x12;
    case 'interval': return x12;
    case 'dc': return [{ code: '1X', text: `${home} or draw`, pick: 'HOME_DRAW' }, { code: 'X2', text: `Draw or ${away}`, pick: 'AWAY_DRAW' }, { code: '12', text: `${home} or ${away}`, pick: 'HOME_AWAY' }];
    case 'dnb': return [{ code: '1', text: home, pick: 'HOME' }, { code: '2', text: away, pick: 'AWAY' }];
    case 'yn': return [{ code: 'Yes', text: 'Yes', pick: 'YES' }, { code: 'No', text: 'No', pick: 'NO' }];
    case 'ou': return l == null ? [] : [{ code: `Over ${l}`, text: 'Over', pick: 'OVER' }, { code: `Under ${l}`, text: 'Under', pick: 'UNDER' }];
    case 'hcp3': return l == null ? [] : x12.map((o) => ({ ...o, code: `${o.code} (${signed(l)})` }));
    case 'hcp2': return l == null ? [] : [{ code: `1 (${signed(l)})`, text: home }, { code: `2 (${signed(-l)})`, text: away }];
    case 'list': return (m.list ?? []).map((v) => ({ code: v, text: v }));
    case 'score': return vars.homeGoals == null || vars.awayGoals == null ? [] : [{ code: `${vars.homeGoals}:${vars.awayGoals}`, text: 'Score' }];
    case 'player': return (m.playerPicks ?? []).map((p) => ({ code: p.code, text: vars.player || 'Player', pick: p.pick }));
    case 'nextgoal': return [{ code: '1', text: home }, { code: 'No goal', text: 'No goal' }, { code: '2', text: away }];
    case 'dc_yn': return ['1X', 'X2', '12'].flatMap((d) => ['Yes', 'No'].map((y) => ({ code: `${d} & ${y}`, text: `${d} and ${y === 'Yes' ? 'both score' : 'not both'}` })));
    case 'x12_ou': return l == null ? [] : ['1', 'X', '2'].flatMap((r) => ['Over', 'Under'].map((u) => ({ code: `${r} & ${u} ${l}`, text: `${r === '1' ? home : r === '2' ? away : 'Draw'} & ${u.toLowerCase()} ${l}` })));
    case 'x12_yn': return ['1', 'X', '2'].flatMap((r) => ['Yes', 'No'].map((y) => ({ code: `${r} & ${y}`, text: `${r === '1' ? home : r === '2' ? away : 'Draw'} & ${y === 'Yes' ? 'both score' : 'not both'}` })));
    case 'ou_yn': return l == null ? [] : ['Over', 'Under'].flatMap((u) => ['Yes', 'No'].map((y) => ({ code: `${u} ${l} & ${y}`, text: `${u.toLowerCase()} ${l}, ${y === 'Yes' ? 'both score' : 'not both'}` })));
    case 'text': return vars.optionText ? [{ code: vars.optionText.trim(), text: vars.optionText.trim() }] : [];
  }
}

/** What the API stores for a chosen option: a checkable market where one fits, otherwise a named selection. */
export function bookSelection(m: BookMarket, opt: BookOption, vars: BookVars, home = 'Home', away = 'Away') {
  const title = bookTitle(m, home, away, vars);
  if (m.settle && opt.pick) {
    const line = m.kind === 'ou' || m.kind === 'hcp3' ? vars.line ?? null : null;
    return { market: m.settle, pick: opt.pick, line, scope: (m.team ?? 'MATCH') as 'MATCH' | 'HOME' | 'AWAY', playerName: m.kind === 'player' ? vars.player?.trim() || null : null, label: null as string | null, title, option: opt.code };
  }
  const who = m.kind === 'player' && vars.player ? `${vars.player.trim()} — ${opt.code}` : opt.code;
  return { market: 'OTHER', pick: 'CUSTOM' as PickKey, line: null, scope: 'MATCH' as const, playerName: null, label: `${title} — ${who}`.slice(0, 120), title, option: who };
}
