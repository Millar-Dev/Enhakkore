import { createPrivateKey, sign } from 'node:crypto';
import http2 from 'node:http2';

/**
 * Notifications to the Enhakkore iPhone app, straight through Apple (APNs).
 * The iPhone app registers an Apple device token; Android tokens go through
 * Firebase instead (services/fcm.ts).
 *
 * Settings on the API host (from developer.apple.com → Keys → a key with
 * "Apple Push Notifications service" ticked):
 *   APNS_KEY        the .p8 file's contents, pasted as is or base64-encoded
 *   APNS_KEY_ID     the key's 10-character ID
 *   APNS_TEAM_ID    your Apple team ID
 *   APNS_BUNDLE_ID  the app's bundle ID (default com.enhakkore.app)
 *   APNS_SANDBOX    "true" while testing builds from Xcode; leave unset for
 *                   TestFlight and the App Store
 * Without them nothing is sent to iPhones.
 */
interface Config { key: string; keyId: string; teamId: string; bundleId: string; host: string }

function config(): Config | null {
  const raw = process.env.APNS_KEY?.trim();
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  if (!raw || !keyId || !teamId) return null;
  const key = raw.includes('BEGIN PRIVATE KEY') ? raw.replace(/\\n/g, '\n') : Buffer.from(raw, 'base64').toString('utf8');
  return {
    key,
    keyId,
    teamId,
    bundleId: process.env.APNS_BUNDLE_ID?.trim() || 'com.enhakkore.app',
    host: process.env.APNS_SANDBOX === 'true' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com',
  };
}

export const iphonePushConfigured = () => config() !== null;

let jwtCache: { token: string; at: number } | null = null;

/** Apple accepts a signed token for up to an hour; a new one is made every 50 minutes. */
function providerToken(c: Config): string {
  if (jwtCache && Date.now() - jwtCache.at < 50 * 60_000) return jwtCache.token;
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${b64({ alg: 'ES256', kid: c.keyId })}.${b64({ iss: c.teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: createPrivateKey(c.key), dsaEncoding: 'ieee-p1363' }).toString('base64url');
  jwtCache = { token: `${unsigned}.${signature}`, at: Date.now() };
  return jwtCache.token;
}

/**
 * Sends one notification to each token. Returns the tokens Apple accepted and
 * the ones Apple says are no longer valid (the app was removed), so the caller
 * can forget them.
 */
export async function sendIphonePush(tokens: string[], payload: { title: string; body: string; link?: string | null; tag?: string }): Promise<{ accepted: number; gone: string[] }> {
  const c = config();
  if (!c || tokens.length === 0) return { accepted: 0, gone: [] };
  let jwt: string;
  try { jwt = providerToken(c); } catch (error) { console.error('[apns] APNS_KEY could not be read:', (error as Error).message); return { accepted: 0, gone: [] }; }

  const body = JSON.stringify({
    aps: { alert: { title: payload.title, body: payload.body }, sound: 'default', ...(payload.tag ? { 'thread-id': payload.tag } : {}) },
    link: payload.link ?? '/account/notifications',
  });
  const result = { accepted: 0, gone: [] as string[] };
  const session = http2.connect(c.host);
  session.on('error', () => undefined);
  try {
    await Promise.all(tokens.map((token) => new Promise<void>((resolve) => {
      const req = session.request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': c.bundleId,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        ...(payload.tag ? { 'apns-collapse-id': payload.tag.slice(0, 64) } : {}),
      });
      let status = 0;
      let text = '';
      req.setTimeout(8000, () => { req.close(); resolve(); });
      req.on('response', (h) => { status = Number(h[':status']); });
      req.on('data', (d) => { text += d; });
      req.on('end', () => {
        if (status === 200) result.accepted += 1;
        else if (status === 410 || /BadDeviceToken|Unregistered/.test(text)) result.gone.push(token);
        resolve();
      });
      req.on('error', () => resolve());
      req.end(body);
    })));
  } finally {
    session.close();
  }
  return result;
}
