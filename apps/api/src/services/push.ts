import https from 'node:https';
import type dns from 'node:dns';
import { sendAppPush } from './fcm';
import webpush from 'web-push';
import { assertHttpUrl, SsrfBlockedError, validatingLookup } from '../lib/urlGuard';
import { prisma } from '../lib/prisma';
import { env } from '../env';

/**
 * Web Push (browser notifications).
 *
 * Uses the standard VAPID scheme. If VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are
 * set on the API they are used; otherwise a key pair is generated once and kept
 * in the platform settings table, so push works without any third-party
 * account. A send counts as "accepted by the push service" — browsers do not
 * report whether a person actually saw it, and the site never claims they did.
 */

let keys: { publicKey: string; privateKey: string } | null = null;

export { pushDataFields, type PushData, type PushPayload } from './pushData';
import type { PushPayload } from './pushData';

export const pushTestOutbox: ({ userId: string } & PushPayload)[] = [];

/**
 * Every browser push goes through the shared link safety check. A subscription
 * endpoint is an address the browser (so, the member) gave us; the subscribe
 * route already refuses a literal private address, and this agent covers the
 * rest at send time: its DNS lookup (`validatingLookup`) refuses any name that
 * resolves to a private, loopback or cloud-metadata address, and the socket
 * connects to the very address that was checked, so rebinding cannot slip one
 * in. Real push services (FCM, Mozilla, Apple, Windows) are public and pass.
 */
export const pushAgent = new https.Agent({ keepAlive: true, lookup: validatingLookup as unknown as typeof dns.lookup });

/** Throws unless the endpoint is an https address on the normal port that is not a literal private address. */
export function assertPushEndpoint(endpoint: string): void {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:') throw new Error('Push endpoints must use https.');
  assertHttpUrl(url);
}

async function vapidKeys() {
  if (keys) return keys;
  const fromEnv = process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim();
  if (fromEnv) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY!.trim(), privateKey: process.env.VAPID_PRIVATE_KEY!.trim() };
    return keys;
  }
  const stored = await prisma.platformSetting.findUnique({ where: { key: 'push.vapid' } });
  if (stored) {
    keys = JSON.parse(stored.value);
    return keys!;
  }
  const generated = webpush.generateVAPIDKeys();
  // Two API instances racing here would both write; the first one wins and the other re-reads.
  try {
    await prisma.platformSetting.create({ data: { key: 'push.vapid', value: JSON.stringify(generated) } });
    keys = generated;
  } catch {
    const again = await prisma.platformSetting.findUnique({ where: { key: 'push.vapid' } });
    keys = again ? JSON.parse(again.value) : generated;
  }
  return keys!;
}

export async function publicVapidKey() {
  return (await vapidKeys()).publicKey;
}

export async function sendPush(userId: string, payload: PushPayload) {
  if (env.nodeEnv === 'test') {
    pushTestOutbox.push({ userId, ...payload });
    return { accepted: 0 };
  }
  // The iPhone/Android apps (if this member has them) are reached through Firebase.
  const app = sendAppPush(userId, payload).catch(() => 0);
  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } });
  if (subscriptions.length === 0) return { accepted: await app };
  const { publicKey, privateKey } = await vapidKeys();
  const subject = process.env.VAPID_SUBJECT?.trim() || `mailto:${process.env.EMAIL_FROM?.match(/<?([^<>\s]+@[^<>\s]+)>?/)?.[1] ?? 'support@enhakkore.app'}`;
  let accepted = 0;
  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        assertPushEndpoint(sub.endpoint);
      } catch {
        // Saved before the subscribe check existed, or otherwise never a real push service: stop trying.
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title: payload.title, body: payload.body, url: payload.link ?? '/account/notifications', tag: payload.tag, icon: payload.icon || undefined }),
          { TTL: 60 * 60, vapidDetails: { subject, publicKey, privateKey }, timeout: 8000, agent: pushAgent },
        );
        accepted += 1;
        await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: new Date() } }).catch(() => undefined);
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        // Gone or not found: the browser unsubscribed. An endpoint that resolves to a
        // private address was never a push service. Remove either so we stop trying.
        if (status === 404 || status === 410 || error instanceof SsrfBlockedError) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => undefined);
      }
    }),
  );
  return { accepted: accepted + (await app) };
}
