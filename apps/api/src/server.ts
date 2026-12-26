import { startPredictionChecks } from './services/predictions';
import dns from 'node:dns';
import http from 'node:http';
import { createApp } from './app';
import { env } from './env';
import { prisma } from './lib/prisma';
import { attachRealtime } from './realtime/socket';
import { paymentGateway } from './services/payments';
import { startHoldExpiry } from './services/eventHolds';
import { startJobs } from './services/jobs';
import { startNearbyCleanup } from './services/nearby';
import { startHeldPostRetention } from './services/heldPostRetention';
import { startAutoImport } from './services/placesAutoImport';
import { logSportsStatus } from './services/liveSports';
import { logDatabaseRoundTrip } from './services/timing';
import { startMatchReminders } from './services/matchReminders';
import { startReportReminders } from './services/reportReminders';
import { startLiveFeed } from './services/liveFeed';
import { startTopClubs } from './services/worldClubs';
import { KeyConfigError, keyRing } from './lib/crypto';
import { missingLegacyKeys } from './services/messageKeys';

/*
 * Encryption keys (docs/MESSAGE-ENCRYPTION-KEY-PLAN.md, section 2, item 3). In production the API
 * refuses to start when the key ring is missing or wrong, or when values written before the ring
 * exist and their legacy key is not set. Messages name the problem, never a key. If the database
 * cannot be asked (it may be waking up), the check is logged and start-up goes on: nothing is
 * rewritten at start, and a value without its key reads as "could not be decrypted".
 */
try {
  keyRing();
} catch (error) {
  console.error(`[api] Refusing to start. ${error instanceof KeyConfigError ? error.message : 'The encryption keys could not be read.'}`);
  process.exit(1);
}
if (env.isProduction) {
  void missingLegacyKeys()
    .then((problems) => {
      if (!problems.length) return;
      console.error(`[api] Refusing to start: ${problems.join('; ')}.`);
      process.exit(1);
    })
    .catch(() => console.warn('[api] Could not check for values that need a legacy encryption key; continuing.'));
}

// Prefer IPv4 for outgoing requests: many hosts cannot route IPv6, which makes fetch() fail outright.
dns.setDefaultResultOrder('ipv4first');

const app = createApp();
const server = http.createServer(app);

attachRealtime(server);
if (env.nodeEnv !== 'test') {
  startJobs();
  // Enhakkore Nearby: positions expire within minutes; this deletes them.
  startNearbyCleanup();
  startMatchReminders();
  // Repair 3: once a day at 09:00 East Africa time, when reports have waited more than a day.
  startReportReminders();
  // Repair 5: unpaid ticket holds end on time, and the buyer is told once.
  startHoldExpiry();
  // Held posts of deleted accounts: content removed 90 days after the deletion.
  startHeldPostRetention();
  startLiveFeed();
  startPredictionChecks();
  // The world's big clubs: one worldwide community each, badges fetched in the background.
  startTopClubs();
  // Explore: one city of restaurants, stays, bars and cafés from OpenStreetMap every few minutes.
  if (process.env.PLACES_AUTO_IMPORT !== 'off') startAutoImport();
}

/**
 * Render's free plan puts the API to sleep after 15 minutes without incoming
 * requests, and the next visitor then waits up to a minute. GitHub's scheduled
 * keep-warm runs only a few times a day in practice, so the API also calls its
 * own public address every 10 minutes. That request comes in through Render's
 * front door, which counts as traffic. One always-on free service fits in
 * Render's monthly free hours. Set KEEP_AWAKE=off to stop it.
 */
function keepAwake() {
  const base = process.env.RENDER_EXTERNAL_URL;
  if (!base || process.env.KEEP_AWAKE === 'off') return;
  const ping = () => void fetch(`${base.replace(/\/+$/, '')}/api/health`, { headers: { 'user-agent': 'Enhakkore-keep-awake' }, signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
  // The ping goes to /api/health, which no longer queries the database, and
  // the database timing is logged once at start rather than every 10 minutes,
  // so keeping the API awake does not also keep the database (Neon) awake.
  setInterval(ping, 10 * 60_000).unref();
}

server.listen(env.port, () => {
  if (env.nodeEnv === 'production') keepAwake();
  if (env.nodeEnv === 'production') void logDatabaseRoundTrip();
  if (env.nodeEnv === 'production') void logSportsStatus();
  const gateway = paymentGateway();
  console.log(`\n  ENHAKKORE API  ·  http://localhost:${env.port}/api`);
  console.log(`  environment    ·  ${env.nodeEnv}`);
  console.log(`  realtime       ·  ws://localhost:${env.port}/realtime`);
  console.log(`  email          ·  ${env.email.provider === 'resend' ? 'Resend (sent)' : 'not connected — no emails are sent'}`);
  console.log(
    `  payments       ·  ${gateway.name}${gateway.isLive ? '' : '  (simulated — no real payments are processed)'}\n`,
  );
});

async function shutdown(signal: string) {
  console.log(`\n[api] ${signal} received, shutting down.`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

/**
 * Last line of defence. Request and socket handlers catch their own errors; these
 * only see what slipped through.
 *
 * - unhandledRejection: a promise somebody forgot to await or catch. The failure
 *   is confined to that one operation (a fire-and-forget email, a background
 *   refresh), so it is logged and the API keeps serving. Node's default would
 *   exit, which turned one bad socket payload into a full outage (audit H-1).
 * - uncaughtException: a synchronous throw unwound an arbitrary stack, so
 *   in-memory state may be half-updated. Continuing is unsafe; log it, stop
 *   taking connections, give in-flight work a moment, then exit non-zero so the
 *   platform restarts a clean process.
 */
function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error);
}

process.on('unhandledRejection', (reason) => {
  console.error('[api] unhandled promise rejection (kept running):', describeError(reason));
});

let crashing = false;
process.on('uncaughtException', (error) => {
  console.error('[api] uncaught exception, shutting down:', describeError(error));
  if (crashing) process.exit(1);
  crashing = true;
  server.close();
  setTimeout(() => process.exit(1), 3000).unref();
  void prisma.$disconnect().finally(() => process.exit(1));
});

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
