import type { PredictionMatch } from '@enhakkore/api-client';
import { appRouteFor } from '@enhakkore/shared';
import { matchPhase, scoreLine, statusKey, statusTone } from '../src/features/predictions/data';
import en from '../src/core/i18n/locales/en.json';

const m = (over: Partial<PredictionMatch> = {}): PredictionMatch => ({
  id: 'm1', league: { name: 'Premier League', logo: null, round: null }, home: { name: 'A', logo: null }, away: { name: 'B', logo: null },
  kickoffAt: new Date(Date.now() + 3600_000).toISOString(), venue: null, status: 'NS', score: { home: null, away: null }, ...over,
});

describe('predictions (store-safe)', () => {
  it('works out whether a match is scheduled, live or finished', () => {
    expect(matchPhase(m())).toBe('scheduled');
    expect(matchPhase(m({ status: '2H', score: { home: 1, away: 0 } }))).toBe('live');
    expect(matchPhase(m({ kickoffAt: new Date(Date.now() - 30 * 60_000).toISOString() }))).toBe('live');
    expect(matchPhase(m({ status: 'FT', score: { home: 2, away: 1 } }))).toBe('finished');
  });

  it('shows the score only when there is one', () => {
    expect(scoreLine(m())).toBeNull();
    expect(scoreLine(m({ score: { home: 2, away: 1 } }))).toBe('2 – 1');
  });

  it('maps results to tones and labels, unknown values as pending', () => {
    expect(statusTone('WON')).toBe('won');
    expect(statusTone('LOST')).toBe('lost');
    expect(statusTone('VOID')).toBe('neutral');
    expect(statusKey('SOMETHING_NEW')).toBe('predictions.status.PENDING');
  });

  it('has no betting words in the app text (no odds, bookmakers, booking codes, stakes)', () => {
    const text = JSON.stringify(en.predictions).toLowerCase();
    for (const word of ['odds', 'bookmaker', 'betpawa', 'sportybet', 'booking code', 'stake', 'bet slip']) expect(text).not.toContain(word);
  });

  it('opens website prediction links in the app', () => {
    expect(appRouteFor('https://theenhakkore.com/experiences/predictions')).toBe('/predictions');
    expect(appRouteFor('https://theenhakkore.com/experiences/predictions/match/abc')).toBe('/predictions/match/abc');
    expect(appRouteFor('https://theenhakkore.com/experiences/predictions/p/slip1')).toBe('/predictions');
  });
});
