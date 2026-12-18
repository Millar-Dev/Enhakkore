/**
 * Runs the API's recurring jobs so the database can sleep when nobody is using
 * Enhakkore.
 *
 * The database (Neon) suspends after five minutes without a query and is
 * billed for every minute it is awake. Jobs that query it every minute or
 * every few minutes would keep it awake around the clock, so:
 *
 * - While people are using the website or the app (a request or a realtime
 *   event in the last few minutes), every job runs on its own interval, exactly
 *   as before.
 * - After a few quiet minutes the scheduler goes quiet. Timed jobs say when
 *   their next piece of work falls due (a reminder, an expiry); the scheduler
 *   sleeps until the earliest of those and runs the timed jobs then. Background
 *   jobs (imports, logo filling, result proposals) wait for visitors to return.
 *   A safety run every few hours runs everything once anyway.
 * - The first request or realtime event after a quiet spell switches back at
 *   once: timed jobs run immediately to catch up, and every job is back on its
 *   interval.
 *
 * Health checks and keep-awake pings are not activity: they must not keep the
 * database awake.
 */

export interface ScheduledJob {
  name: string;
  /** How often the job runs while people are active. */
  everyMs: number;
  run: () => Promise<unknown>;
  /**
   * Timed jobs only: when the next piece of work falls due, or null when
   * nothing is waiting. Background jobs leave this out and only run while
   * people are active (and at the quiet-time safety run).
   */
  nextDue?: () => Promise<Date | null>;
}

export interface SchedulerOptions {
  /** No activity for this long switches to quiet mode. */
  quietAfterMs: number;
  /** In quiet mode, everything runs at least this often anyway. */
  safetyRunMs: number;
  /** How often the (database-free) quiet check runs. */
  checkEveryMs: number;
  /** When a due time cannot be read (database unreachable), try again after this long. */
  retryMs: number;
  /**
   * After a quiet wake, the next one is at least this far away, so a job whose
   * due time does not move on after it runs costs one run per interval at most,
   * never a busy loop.
   */
  minWakeGapMs: number;
  now: () => number;
}

const DEFAULTS: SchedulerOptions = {
  quietAfterMs: 5 * 60_000,
  safetyRunMs: 6 * 3600_000,
  checkEveryMs: 30_000,
  retryMs: 15 * 60_000,
  minWakeGapMs: 60_000,
  now: () => Date.now(),
};

export type SchedulerMode = 'active' | 'quiet';

export function createQuietScheduler(overrides: Partial<SchedulerOptions> = {}) {
  const options: SchedulerOptions = { ...DEFAULTS, ...overrides };
  const jobs = new Map<string, ScheduledJob>();
  const intervals = new Map<string, NodeJS.Timeout>();
  const running = new Set<string>();
  let mode: SchedulerMode = 'active';
  let started = false;
  let lastActivity = options.now();
  let lastSafetyRun = options.now();
  let checker: NodeJS.Timeout | null = null;
  let quietTimer: NodeJS.Timeout | null = null;
  let planning: Promise<void> | null = null;

  async function runJob(job: ScheduledJob) {
    if (running.has(job.name)) return;
    running.add(job.name);
    try {
      await job.run();
    } catch (error) {
      console.error(`[scheduler] ${job.name}`, error);
    } finally {
      running.delete(job.name);
    }
  }

  function startInterval(job: ScheduledJob) {
    if (intervals.has(job.name)) return;
    const timer = setInterval(() => void runJob(job), job.everyMs);
    timer.unref();
    intervals.set(job.name, timer);
  }

  function stopIntervals() {
    for (const timer of intervals.values()) clearInterval(timer);
    intervals.clear();
  }

  function clearQuietTimer() {
    if (quietTimer) clearTimeout(quietTimer);
    quietTimer = null;
  }

  /** The earliest time any timed job has work due, capped by the safety run. */
  async function earliestDue(floorMs: number): Promise<number> {
    const now = options.now();
    let earliest = lastSafetyRun + options.safetyRunMs;
    for (const job of jobs.values()) {
      if (!job.nextDue) continue;
      try {
        const due = await job.nextDue();
        if (due) earliest = Math.min(earliest, due.getTime());
      } catch (error) {
        console.error(`[scheduler] ${job.name} due time`, error);
        earliest = Math.min(earliest, now + options.retryMs);
      }
    }
    // A second after the due moment, so the job's own "is it due" check agrees.
    return Math.max(earliest + 1000, now + floorMs);
  }

  function planQuietWake(floorMs = 1000): Promise<void> {
    if (planning) return planning;
    planning = (async () => {
      try {
        const at = await earliestDue(floorMs);
        if (mode !== 'quiet') return;
        clearQuietTimer();
        quietTimer = setTimeout(() => void quietWake(), Math.min(at - options.now(), 2 ** 31 - 1));
        quietTimer.unref();
      } finally {
        planning = null;
      }
    })();
    return planning;
  }

  async function quietWake() {
    quietTimer = null;
    if (mode !== 'quiet') return;
    const safety = options.now() >= lastSafetyRun + options.safetyRunMs;
    for (const job of jobs.values()) {
      if (job.nextDue || safety) await runJob(job);
    }
    if (safety) lastSafetyRun = options.now();
    if (mode === 'quiet') await planQuietWake(options.minWakeGapMs);
  }

  function enterQuiet() {
    if (mode === 'quiet') return;
    mode = 'quiet';
    stopIntervals();
    lastSafetyRun = options.now();
    void planQuietWake();
  }

  function enterActive() {
    if (mode === 'active') return;
    mode = 'active';
    clearQuietTimer();
    for (const job of jobs.values()) {
      startInterval(job);
      // Timed jobs catch up at once; background jobs wait for their interval.
      if (job.nextDue) void runJob(job);
    }
  }

  function check() {
    if (mode === 'active' && options.now() - lastActivity >= options.quietAfterMs) enterQuiet();
  }

  return {
    /** Adds a job. While active it runs on its interval; it does not run immediately. */
    register(job: ScheduledJob) {
      if (jobs.has(job.name)) return;
      jobs.set(job.name, job);
      if (!started) {
        started = true;
        checker = setInterval(check, options.checkEveryMs);
        checker.unref();
      }
      if (mode === 'active') startInterval(job);
      else void planQuietWake();
    },
    /** Removes a job that has finished its work for good. */
    unregister(name: string) {
      const timer = intervals.get(name);
      if (timer) clearInterval(timer);
      intervals.delete(name);
      jobs.delete(name);
    },
    /** A person used the website or the app. */
    noteActivity() {
      lastActivity = options.now();
      if (mode === 'quiet') enterActive();
    },
    mode: () => mode,
    /** Tests: run the quiet check now instead of waiting for the checker. */
    checkNow: check,
    /** Tests and shutdown. */
    stop() {
      stopIntervals();
      clearQuietTimer();
      if (checker) clearInterval(checker);
      checker = null;
      started = false;
      jobs.clear();
    },
  };
}

/** The API process's scheduler. */
export const scheduler = createQuietScheduler();

const HEALTH_PATH = /^\/api\/health(\/|$)/;

/** Express middleware: every request except health checks counts as activity. */
export function activityMiddleware(req: { method: string; path: string }, _res: unknown, next: () => void) {
  if (req.method !== 'OPTIONS' && !HEALTH_PATH.test(req.path)) scheduler.noteActivity();
  next();
}
