import { startPredictionChecks } from './services/predictions';
import dns from 'node:dns';
import http from 'node:http';
import { createApp } from './app';
import { env } from './env';
import { prisma } from './lib/prisma';
import { attachRealtime } from './realtime/socket';
import { paymentGateway } from './services/payments';
import { startJobs } from './services/jobs';
import { startNearbyCleanup } from './services/nearby';
import { startAutoImport } from './services/placesAutoImport';
import { logSportsStatus } from './services/liveSports';
import { logDatabaseRoundTrip } from './services/timing';
import { startMatchReminders } from './services/matchReminders';
import { startLiveFeed } from './services/liveFeed';
import { startTopClubs } from './services/worldClubs';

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

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
