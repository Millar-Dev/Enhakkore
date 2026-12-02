import dns from 'node:dns';
import http from 'node:http';
import { createApp } from './app';
import { env } from './env';
import { prisma } from './lib/prisma';
import { attachRealtime } from './realtime/socket';
import { paymentGateway } from './services/payments';
import { startJobs } from './services/jobs';
import { startAutoImport } from './services/placesAutoImport';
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
  startMatchReminders();
  startLiveFeed();
  // The world's big clubs: one worldwide community each, badges fetched in the background.
  startTopClubs();
  // Explore: one city of restaurants, stays, bars and cafés from OpenStreetMap every few minutes.
  if (process.env.PLACES_AUTO_IMPORT !== 'off') startAutoImport();
}

server.listen(env.port, () => {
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
