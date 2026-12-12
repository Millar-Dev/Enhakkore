import { allLeagues } from './liveSports';

/**
 * A list that is slow to build and rarely changes, kept after the first build. Once it is
 * older than `freshMs`, the saved copy is still answered at once while a fresh one is built
 * in the background; a failed rebuild keeps the saved copy. Builds never overlap.
 */
export function savedList<T>(build: () => Promise<T>, freshMs: number) {
  let saved: { at: number; value: T } | null = null;
  let building: Promise<T> | null = null;
  const rebuild = () => {
    building ??= build()
      .then((value) => {
        saved = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        building = null;
      });
    return building;
  };
  return {
    async get(): Promise<T> {
      if (!saved) return rebuild();
      if (Date.now() - saved.at > freshMs) void rebuild().catch(() => undefined);
      return saved.value;
    },
    forget() {
      saved = null;
    },
  };
}

/**
 * The followed leagues with logos and seasons. They change a few times a year, but building
 * the list asks the data service about each league in turn (over a second in production),
 * so the finished list is kept and refreshed every 30 minutes.
 */
const leagues = savedList(() => allLeagues(), 30 * 60_000);
export const leaguesList = () => leagues.get();
