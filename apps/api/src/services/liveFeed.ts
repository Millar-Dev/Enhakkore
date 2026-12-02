import { emitSports, watchedSportsRooms } from '../realtime/socket';
import { liveFixtures, matchDetail, sportLive, sportsConnected, type Fixture } from './liveSports';

/**
 * Real-time scores. While anyone is watching, the server asks the provider
 * for live matches every few seconds — once for everyone, never per viewer —
 * and pushes only what changed (score, minute, status) to the people watching,
 * with a "goal" event when a score goes up. Match pages get the full detail
 * (events, lineups, statistics) the same way. Nothing runs when nobody watches
 * or when the provider is not connected.
 */

const last = new Map<string, Map<string, string>>();
const sig = (f: Fixture) => `${f.status}|${f.minute ?? ''}|${f.score.home ?? ''}-${f.score.away ?? ''}`;

export async function pushLive(sport: string, items: Fixture[]) {
  const before = last.get(sport) ?? new Map<string, string>();
  const now = new Map(items.map((f) => [String(f.id), sig(f)]));
  const changed = items.filter((f) => before.get(String(f.id)) !== now.get(String(f.id)));
  const goals = changed.filter((f) => {
    const old = before.get(String(f.id));
    if (!old) return false;
    const [h, a] = old.split('|')[2]!.split('-').map((x) => Number(x) || 0);
    return (f.score.home ?? 0) > h! || (f.score.away ?? 0) > a!;
  }).map((f) => ({ id: f.id, home: f.home.name, away: f.away.name, score: f.score }));
  const ended = [...before.keys()].filter((id) => !now.has(id));
  last.set(sport, now);
  if (changed.length || ended.length || !before.size) emitSports(`live:${sport}`, 'scores', { sport, items, changed: changed.map((f) => f.id), goals, ended, at: new Date().toISOString() });
}

let running = false;
export async function liveTick() {
  if (running || !sportsConnected()) return;
  running = true;
  try {
    for (const name of watchedSportsRooms()) {
      try {
        if (name === 'live:football') await pushLive('football', await liveFixtures());
        else if (name.startsWith('live:') && name !== 'live:local') await pushLive(name.slice(5), await sportLive(name.slice(5)));
        else if (name.startsWith('match:football:')) {
          const d = await matchDetail(Number(name.split(':')[2]));
          if (d) emitSports(name, 'match', d);
        }
      } catch (e) {
        emitSports(name, 'unavailable', { reason: (e as Error).message });
      }
    }
  } finally {
    running = false;
  }
}

let timer: NodeJS.Timeout | null = null;
export function startLiveFeed(intervalMs = Number(process.env.LIVE_SCORES_INTERVAL_MS) || 15_000) {
  if (timer) return;
  timer = setInterval(() => void liveTick(), intervalMs);
}
