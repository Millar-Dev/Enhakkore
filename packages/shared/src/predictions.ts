/**
 * Sports predictions: markets, picks, result statuses and the accumulator
 * rule, shared by the API and the website. Markets are options the team can
 * choose from; they say nothing about what a data provider supplies. Which
 * ones can be checked automatically is stated separately (`autoCheck`).
 */

export const PREDICTION_KINDS = ['SLIP', 'PREDICTION', 'TIP'] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];

export const PREDICTION_POST_STATUSES = ['DRAFT', 'PUBLISHED', 'HIDDEN', 'ARCHIVED'] as const;

export const SELECTION_STATUSES = ['PENDING', 'WON', 'LOST', 'VOID', 'POSTPONED', 'UNDER_REVIEW'] as const;
export type SelectionStatus = (typeof SELECTION_STATUSES)[number];
export const SELECTION_STATUS_LABELS: Record<SelectionStatus, string> = { PENDING: 'Pending', WON: 'Won', LOST: 'Lost', VOID: 'Void', POSTPONED: 'Postponed', UNDER_REVIEW: 'Under review' };

export const BOOKMAKERS = [
  { key: 'BETPAWA', label: 'BetPawa' },
  { key: 'SPORTYBET', label: 'SportyBet' },
] as const;

export type PickKey = 'HOME' | 'DRAW' | 'AWAY' | 'HOME_DRAW' | 'AWAY_DRAW' | 'HOME_AWAY' | 'OVER' | 'UNDER' | 'YES' | 'NO' | 'ANYTIME' | 'FIRST' | 'LAST' | 'CUSTOM';

export interface MarketSpec {
  key: string;
  label: string;
  /** The picks offered; OVER/UNDER take a line. */
  picks: PickKey[];
  /** Lines offered first (any other can be typed). */
  lines?: number[];
  /** Whether a team-only total (home or away) makes sense. */
  teamScope?: boolean;
  /** What the automatic check needs from the data provider. */
  autoCheck: 'score' | 'stats' | 'timeline' | 'none';
  /** The statistic names a provider uses for this market. */
  stat?: string[];
}

export const PREDICTION_MARKETS: MarketSpec[] = [
  { key: 'MATCH_RESULT', label: 'Match Result', picks: ['HOME', 'DRAW', 'AWAY'], autoCheck: 'score' },
  { key: 'DOUBLE_CHANCE', label: 'Double Chance', picks: ['HOME_DRAW', 'AWAY_DRAW', 'HOME_AWAY'], autoCheck: 'score' },
  { key: 'GOALS', label: 'Goals', picks: ['OVER', 'UNDER'], lines: [0.5, 1.5, 2.5, 3.5, 4.5], teamScope: true, autoCheck: 'score' },
  { key: 'BTTS', label: 'Both Teams to Score', picks: ['YES', 'NO'], autoCheck: 'score' },
  { key: 'CORNERS', label: 'Corners', picks: ['OVER', 'UNDER'], lines: [7.5, 8.5, 9.5, 10.5], teamScope: true, autoCheck: 'stats', stat: ['corner kicks', 'corners'] },
  { key: 'CARDS', label: 'Cards', picks: ['OVER', 'UNDER'], lines: [2.5, 3.5, 4.5, 5.5], teamScope: true, autoCheck: 'stats', stat: ['yellow cards', 'red cards'] },
  { key: 'FOULS', label: 'Fouls', picks: ['OVER', 'UNDER'], lines: [20.5, 22.5, 24.5], teamScope: true, autoCheck: 'stats', stat: ['fouls'] },
  { key: 'SHOTS', label: 'Shots', picks: ['OVER', 'UNDER'], lines: [20.5, 22.5, 24.5], teamScope: true, autoCheck: 'stats', stat: ['total shots'] },
  { key: 'SHOTS_ON_TARGET', label: 'Shots on Target', picks: ['OVER', 'UNDER'], lines: [6.5, 7.5, 8.5, 9.5], teamScope: true, autoCheck: 'stats', stat: ['shots on goal', 'shots on target'] },
  { key: 'PLAYER_SCORE', label: 'Player to Score', picks: ['ANYTIME', 'FIRST', 'LAST'], autoCheck: 'timeline' },
  { key: 'OTHER', label: 'Other market', picks: ['CUSTOM'], autoCheck: 'none' },
];
export const marketSpec = (key: string) => PREDICTION_MARKETS.find((m) => m.key === key);

export interface SelectionLabelInput { market: string; pick: string; line?: number | null; scope?: string | null; playerName?: string | null; home?: string | null; away?: string | null }

/** The words for a selection, e.g. "Arsenal to win", "Over 2.5 goals", "Saka — anytime goalscorer". */
export function selectionLabel(s: SelectionLabelInput): string {
  const home = s.home || 'Home';
  const away = s.away || 'Away';
  const who = s.scope === 'HOME' ? `${home} ` : s.scope === 'AWAY' ? `${away} ` : '';
  const unit: Record<string, string> = { GOALS: 'goals', CORNERS: 'corners', CARDS: 'cards', FOULS: 'fouls', SHOTS: 'shots', SHOTS_ON_TARGET: 'shots on target' };
  switch (s.market) {
    case 'MATCH_RESULT': return s.pick === 'DRAW' ? 'Draw' : `${s.pick === 'HOME' ? home : away} to win`;
    case 'DOUBLE_CHANCE': return s.pick === 'HOME_DRAW' ? `${home} or draw` : s.pick === 'AWAY_DRAW' ? `${away} or draw` : `${home} or ${away}`;
    case 'BTTS': return `Both teams to score: ${s.pick === 'YES' ? 'Yes' : 'No'}`;
    case 'PLAYER_SCORE': return `${s.playerName || 'Player'} — ${s.pick === 'FIRST' ? 'first' : s.pick === 'LAST' ? 'last' : 'anytime'} goalscorer`;
    default:
      if ((s.pick === 'OVER' || s.pick === 'UNDER') && s.line != null) return `${who}${s.pick === 'OVER' ? 'Over' : 'Under'} ${s.line} ${unit[s.market] ?? ''}`.trim();
      return '';
  }
}

/**
 * The overall result of a slip or accumulator from its selections:
 *  - any required selection Lost → Lost;
 *  - otherwise, anything not yet settled (Pending, Postponed) → Pending, and
 *    anything Under review → Under review — never settled early;
 *  - all Won or Void → Won (a void leg counts as odds 1.00, as BetPawa and
 *    SportyBet settle it); all Void → Void.
 */
export function accumulatorOutcome(statuses: readonly string[]): SelectionStatus {
  if (!statuses.length) return 'PENDING';
  if (statuses.includes('LOST')) return 'LOST';
  if (statuses.includes('UNDER_REVIEW')) return 'UNDER_REVIEW';
  if (statuses.some((s) => s === 'PENDING' || s === 'POSTPONED')) return 'PENDING';
  if (statuses.every((s) => s === 'VOID')) return 'VOID';
  return 'WON';
}

/** Combined odds with void legs counted as 1.00; null when any leg has no odds. */
export function combinedOdds(legs: readonly { odds: number | null; status: string }[]): number | null {
  if (!legs.length || legs.some((l) => l.status !== 'VOID' && l.odds == null)) return null;
  return Math.round(legs.reduce((acc, l) => acc * (l.status === 'VOID' ? 1 : l.odds ?? 1), 1) * 100) / 100;
}

/** Responsible gambling, shown wherever predictions appear. */
export const PREDICTIONS_DISCLAIMER = 'Predictions are opinions, never guaranteed. 18+ only. Bet only what you can afford to lose, and stop if it stops being fun.';
