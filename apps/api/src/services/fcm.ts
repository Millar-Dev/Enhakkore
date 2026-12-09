import { pushDataFields, type PushPayload } from './pushData';
import { createSign } from 'node:crypto';
import { prisma } from '../lib/prisma';
import { sendIphonePush } from './apns';

/**
 * Notifications to the Enhakkore phone apps. Android goes through Firebase
 * Cloud Messaging (HTTP v1); iPhones go straight to Apple (services/apns.ts).
 *
 * Needs one setting on the API host: FIREBASE_SERVICE_ACCOUNT — the service
 * account JSON from Firebase (Project settings → Service accounts → Generate
 * new private key), pasted as is or base64-encoded. Without it nothing is
 * sent and the apps simply rely on in-app notifications, as the website does.
 */
interface ServiceAccount { project_id: string; client_email: string; private_key: string }

/** JSON.parse, but also accepting raw line breaks inside strings (a pasted private key often has them). */
function parseLenient(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (first) {
    let out = '';
    let inString = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inString && c === '\\') { out += c + (text[++i] ?? ''); continue; }
      if (c === '"') inString = !inString;
      if (inString && (c === '\n' || c === '\r')) { if (c === '\n') out += '\\n'; continue; }
      out += c;
    }
    try { return JSON.parse(out); } catch { throw first; }
  }
}

function account(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (!raw) return null;
  // Tolerate the usual paste accidents: wrapping quotes, a byte-order mark.
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
  let text = cleaned;
  try {
    text = cleaned.startsWith('{') ? cleaned : Buffer.from(cleaned, 'base64').toString('utf8');
    const parsed = parseLenient(text) as ServiceAccount;
    if (parsed.project_id && parsed.client_email && parsed.private_key) return parsed;
    console.error('[fcm] FIREBASE_SERVICE_ACCOUNT is JSON but not a service account key (needs project_id, client_email, private_key) — app notifications are off.');
    return null;
  } catch (error) {
    // Shape only, never the contents: helps spot a cut-off or doubled paste.
    console.error(
      `[fcm] FIREBASE_SERVICE_ACCOUNT is not valid JSON (${text.length} characters, starts with ${JSON.stringify(text.slice(0, 1))}, ends with ${JSON.stringify(text.slice(-1))}; ${(error as Error).message.replace(/".*$/, '').slice(0, 80)}) — app notifications are off.`,
    );
    return null;
  }
}

export const appPushConfigured = () => account() !== null;

let cached: { token: string; until: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key.replace(/\\n/g, '\n')).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google sign-in for notifications failed (${res.status})`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: json.access_token, until: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

/** Sends to every app install of this member. Returns how many Apple and Google accepted. */
export async function sendAppPush(userId: string, payload: PushPayload): Promise<number> {
  const all = await prisma.deviceToken.findMany({ where: { userId } });
  if (all.length === 0) return 0;
  // iPhones: straight to Apple.
  const iphones = all.filter((d) => d.platform === 'IOS');
  let iphoneAccepted = 0;
  if (iphones.length) {
    const r = await sendIphonePush(iphones.map((d) => d.token), payload);
    iphoneAccepted = r.accepted;
    if (r.gone.length) await prisma.deviceToken.deleteMany({ where: { token: { in: r.gone } } }).catch(() => undefined);
  }
  // Android: through Firebase.
  const sa = account();
  const devices = all.filter((d) => d.platform === 'ANDROID');
  if (!sa || devices.length === 0) return iphoneAccepted;
  let token: string;
  try { token = await accessToken(sa); } catch (error) { console.error('[fcm]', (error as Error).message); return iphoneAccepted; }
  let accepted = iphoneAccepted;
  await Promise.all(devices.map(async (d) => {
    try {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: d.token,
            notification: { title: payload.title, body: payload.body },
            data: pushDataFields(payload),
            android: { priority: 'high', notification: { channel_id: 'enhakkore', ...(payload.tag ? { tag: payload.tag } : {}) } },
            apns: { payload: { aps: { sound: 'default', ...(payload.tag ? { 'thread-id': payload.tag } : {}) } } },
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        accepted += 1;
        await prisma.deviceToken.update({ where: { id: d.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
      } else if (res.status === 404 || res.status === 400) {
        // UNREGISTERED / invalid: the app was removed or the token replaced.
        const text = await res.text();
        if (/UNREGISTERED|INVALID_ARGUMENT|registration-token-not-registered/i.test(text)) await prisma.deviceToken.delete({ where: { id: d.id } }).catch(() => undefined);
      }
    } catch { /* network: try again next time */ }
  }));
  return accepted;
}
