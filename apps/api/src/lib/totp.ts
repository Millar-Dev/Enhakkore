import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../env';
import { prisma } from './prisma';

/**
 * Time-based one-time passwords (RFC 6238) for two-factor sign-in with any
 * authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…).
 * SHA-1, 30-second steps, 6 digits — the settings every app supports.
 *
 * Secrets are stored encrypted (AES-256-GCM) with a key derived from the
 * server's signing secret, so a database copy alone cannot generate codes.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpCode(secret: string, at = Date.now()): string {
  const counter = Math.floor(at / 30000);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', base32Decode(secret)).update(buffer).digest();
  const offset = hmac[hmac.length - 1]! & 15;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, '0');
}

/**
 * The 30-second time step a code belongs to, or null when it matches none.
 * Accepts the current step and one either side, for clock drift. Every
 * candidate is compared (no early exit), in constant time.
 */
export function matchTotpStep(secret: string, code: string, at = Date.now()): number | null {
  const given = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  let matched: number | null = null;
  for (const offset of [-1, 0, 1]) {
    const when = at + offset * 30000;
    const expected = Buffer.from(totpCode(secret, when));
    if (timingSafeEqual(expected, Buffer.from(given)) && matched === null) matched = Math.floor(when / 30000);
  }
  return matched;
}

/**
 * Stateless check: is this a valid code right now? Does NOT stop a code being
 * used twice, so anything that signs someone in or authorises a change must use
 * consumeTotp instead.
 */
export function verifyTotp(secret: string, code: string, at = Date.now()): boolean {
  return matchTotpStep(secret, code, at) !== null;
}

/*
 * Replay protection (audit L-2). A code is accepted at most once per account:
 * the last accepted time step is remembered and a code from the same or an
 * earlier step is refused, even though it is still inside the drift window.
 *
 * The step is kept in the existing key/value table (PlatformSetting) under a
 * key that the site-settings editor cannot reach (it only writes `site.*`),
 * so no schema change is needed. Values are zero-padded so the conditional
 * update below compares them correctly as text on SQLite and PostgreSQL alike.
 */
const LAST_STEP_PREFIX = 'security.totp-last-step:';
const pad = (step: number) => String(step).padStart(16, '0');

/** Records `step` as used for this account. False if it (or a later one) was already used. */
export async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const key = LAST_STEP_PREFIX + userId;
  const value = pad(step);
  // Atomic "only move forward": a parallel request with the same code cannot also pass.
  const moved = await prisma.platformSetting.updateMany({ where: { key, value: { lt: value } }, data: { value } });
  if (moved.count === 1) return true;
  try {
    await prisma.platformSetting.create({ data: { key, value } });
    return true;
  } catch {
    // The row exists already with this step or a later one (or a racing request just created it).
    return false;
  }
}

/** Verifies a code for this account and uses it up, so the same code cannot be accepted again. */
export async function consumeTotp(userId: string, secret: string, code: string, at = Date.now()): Promise<boolean> {
  const step = matchTotpStep(secret, code, at);
  if (step === null) return false;
  return claimTotpStep(userId, step);
}

export function otpauthUrl(secret: string, account: string): string {
  const issuer = 'Enhakkore';
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

const key = () => createHash('sha256').update(`${env.jwtSecret}:totp`).digest();

export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
}

export function decryptSecret(stored: string): string | null {
  try {
    const [iv, tag, data] = stored.split('.').map((part) => Buffer.from(part, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', key(), iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
