import { bubblesFrom, niaAvailable, questionsLeft, recentTurns, resultTypeKey, type NiaBubble } from '../src/features/nia/data';
import en from '../src/core/i18n/locales/en.json';

describe('Nia', () => {
  it('sends only the last eight answered turns', () => {
    const bubbles: NiaBubble[] = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, role: i % 2 ? 'NIA' : 'USER', content: `m${i}` }));
    bubbles.push({ key: 'x', role: 'USER', content: 'lost', failed: true });
    const turns = recentTurns(bubbles);
    expect(turns).toHaveLength(8);
    expect(turns[0]).toEqual({ role: 'USER', content: 'm2' });
    expect(turns.some((t) => t.content === 'lost')).toBe(false);
  });

  it('rebuilds bubbles from a saved conversation', () => {
    const b = bubblesFrom({ id: 'c', title: 'x', messages: [
      { id: '1', role: 'USER', content: 'hi', results: [], createdAt: '' },
      { id: '2', role: 'NIA', content: 'hello', results: [{ type: 'Event', id: 'e', title: 'E', subtitle: null, link: '/events/e', image: null }], createdAt: '' },
    ] });
    expect(b[0].results).toBeUndefined();
    expect(b[1].results).toHaveLength(1);
  });

  it('counts questions left and availability', () => {
    expect(questionsLeft({ dailyLimit: 30, usedToday: 4 })).toBe(26);
    expect(questionsLeft({ dailyLimit: 5, usedToday: 9 })).toBe(0);
    expect(questionsLeft(undefined)).toBeNull();
    expect(niaAvailable({ enabled: true, text: true })).toBe(true);
    expect(niaAvailable({ enabled: true, text: false })).toBe(false);
    expect(niaAvailable(undefined)).toBe(false);
  });

  it('translates known result types and keeps unknown ones', () => {
    expect(resultTypeKey('Study group')).toBe('nia.type.studyGroup');
    expect(resultTypeKey('Gaming session')).toBe('nia.type.gamingSession');
    expect(resultTypeKey('Something new')).toBeNull();
    for (const key of ['activity', 'event', 'experience', 'gamingSession', 'place', 'tournament', 'trip', 'studyGroup', 'community']) {
      expect((en.nia.type as Record<string, string>)[key]).toBeTruthy();
    }
  });
});
