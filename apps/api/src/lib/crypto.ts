import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../env';

/**
 * Encryption at rest (AES-256-GCM) for private messages, their attachment lists, the sealed
 * evidence in message reports, and authenticator secrets. Server-side, not end-to-end: the API
 * can decrypt for the two members, and for audited review of a reported message.
 *
 * Key ring (docs/MESSAGE-ENCRYPTION-KEY-PLAN.md, section 2):
 * - MESSAGE_KEYS="k2:<base64>,k1:<base64>": the first key encrypts, every listed key decrypts.
 *   Ids are short labels (letters, digits, - and _), never secrets.
 * - New message values are `v2:<keyId>:<iv>:<tag>:<data>`; authenticator secrets `t2:<keyId>:…`.
 *   The label and key id are authenticated with the data, so a value cannot be moved between kinds.
 * - Values written before the ring (`v1:…` messages, `iv.tag.data` secrets) decrypt with the legacy
 *   keys MESSAGE_KEY_LEGACY_V1 and TOTP_KEY_LEGACY. Outside production, when those are not set, the
 *   keys used until now are kept (MESSAGE_ENCRYPTION_KEY, else derived from JWT_SECRET), so
 *   development data stays readable. In production nothing is derived from JWT_SECRET.
 * - Without MESSAGE_KEYS (development and tests only) new values are written the old way.
 * - A key that is set but wrong (not 32 bytes, bad id, duplicate id) is an error, never ignored.
 *   Errors name the problem, never a key.
 */

export const UNREADABLE_MESSAGE = '[This message could not be decrypted]';
const KEY_ID = /^[A-Za-z0-9_-]{1,16}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface KeyRing {
  /** The key new values are written with; null when MESSAGE_KEYS is not set (development only). */
  current: { id: string; key: Buffer } | null;
  /** Every key that can decrypt `v2:`/`t2:` values, by id. */
  keys: Map<string, Buffer>;
  /** Decrypts `v1:` message values; null when not available. */
  legacyMessages: Buffer | null;
  /** Decrypts authenticator secrets written before the ring; null when not available. */
  legacyTotp: Buffer | null;
}

export class KeyConfigError extends Error {}

function decodeKey(value: string, name: string, problems: string[]): Buffer | null {
  const text = value.trim();
  const raw = BASE64.test(text) ? Buffer.from(text, 'base64') : null;
  if (!raw || raw.length !== 32) {
    problems.push(`${name} is not a 32-byte key in base64`);
    return null;
  }
  return raw;
}

/**
 * Reads the key configuration. Pure: give it the variables and whether this is production.
 * Throws KeyConfigError listing every problem; never includes a key in the message.
 */
export function loadKeyRing(vars: Record<string, string | undefined>, production: boolean, jwtSecret: string): KeyRing {
  const problems: string[] = [];
  const keys = new Map<string, Buffer>();
  let current: KeyRing['current'] = null;

  const listed = vars.MESSAGE_KEYS?.trim();
  if (listed) {
    listed.split(',').forEach((entry, index) => {
      const at = entry.indexOf(':');
      const id = at > 0 ? entry.slice(0, at).trim() : '';
      const place = `MESSAGE_KEYS entry ${index + 1}`;
      if (!KEY_ID.test(id)) return void problems.push(`${place} has no valid id (letters, digits, - or _, at most 16)`);
      if (keys.has(id)) return void problems.push(`${place} repeats the id "${id}"`);
      const key = decodeKey(entry.slice(at + 1), `${place} ("${id}")`, problems);
      if (!key) return;
      keys.set(id, key);
      if (!current) current = { id, key };
    });
  } else if (production) {
    problems.push('MESSAGE_KEYS is not set');
  }

  const legacy = (name: string, derivedFrom: string, oldKey?: string): Buffer | null => {
    const explicit = vars[name]?.trim();
    if (explicit) return decodeKey(explicit, name, problems);
    if (production) return null;
    if (oldKey) return decodeKey(oldKey, 'MESSAGE_ENCRYPTION_KEY', problems);
    return createHash('sha256').update(`${jwtSecret}:${derivedFrom}`).digest();
  };
  const legacyMessages = legacy('MESSAGE_KEY_LEGACY_V1', 'private-messages:v1', vars.MESSAGE_ENCRYPTION_KEY?.trim() || undefined);
  const legacyTotp = legacy('TOTP_KEY_LEGACY', 'totp');

  if (problems.length) throw new KeyConfigError(`Encryption keys are not set up correctly: ${problems.join('; ')}.`);
  return { current, keys, legacyMessages, legacyTotp };
}

let ring: KeyRing | null = null;
/** The configured ring, read once. */
export function keyRing(): KeyRing {
  return (ring ??= loadKeyRing(process.env, env.isProduction, env.jwtSecret));
}
/** Tests only: read the variables again. */
export function resetKeyRing(): void {
  ring = null;
}

const b64u = (b: Buffer) => b.toString('base64url');

function seal(label: 'v2' | 't2', id: string, key: Buffer, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${label}:${id}`));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [label, id, b64u(iv), b64u(cipher.getAuthTag()), b64u(data)].join(':');
}

function open(key: Buffer, iv: string, tag: string, data: string, aad?: string): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/* --------------------------------- messages --------------------------------- */

/** True for a stored encrypted message value (any version). */
export const isSealed = (value: string) => value.startsWith('v1:') || value.startsWith('v2:');

/** Which key a stored message value is on: `v1` (legacy), `v2:<id>`, or null when not encrypted. */
export function messageKeyLabel(value: string): string | null {
  if (value.startsWith('v1:')) return 'v1';
  if (value.startsWith('v2:')) return `v2:${value.split(':')[1] ?? ''}`;
  return null;
}

export function encryptText(plain: string): string {
  const r = keyRing();
  if (r.current) return seal('v2', r.current.id, r.current.key, plain);
  // Development without a key ring: the format used before it.
  const key = r.legacyMessages!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', b64u(iv), b64u(cipher.getAuthTag()), b64u(body)].join(':');
}

/** Like decryptText, but null (not a placeholder text) when the value cannot be decrypted. */
export function tryDecryptText(stored: string): string | null {
  if (!isSealed(stored)) return stored;
  try {
    const r = keyRing();
    const parts = stored.split(':');
    if (parts[0] === 'v1') {
      if (!r.legacyMessages || parts.length !== 4) return null;
      return open(r.legacyMessages, parts[1]!, parts[2]!, parts[3]!);
    }
    const key = parts.length === 5 ? r.keys.get(parts[1]!) : undefined;
    if (!key) return null;
    return open(key, parts[2]!, parts[3]!, parts[4]!, `v2:${parts[1]}`);
  } catch {
    return null;
  }
}

export function decryptText(stored: string): string {
  return tryDecryptText(stored) ?? UNREADABLE_MESSAGE;
}

/** True when a stored message value should be rewritten on the current key. */
export function needsReencrypt(stored: string): boolean {
  const current = keyRing().current;
  if (!current || !isSealed(stored)) return false;
  return messageKeyLabel(stored) !== `v2:${current.id}`;
}

/* --------------------------- authenticator secrets --------------------------- */

export function encryptTotpSecret(secret: string): string {
  const r = keyRing();
  if (r.current) return seal('t2', r.current.id, r.current.key, secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', r.legacyTotp!, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
}

export function decryptTotpSecret(stored: string): string | null {
  try {
    const r = keyRing();
    if (stored.startsWith('t2:')) {
      const parts = stored.split(':');
      const key = parts.length === 5 ? r.keys.get(parts[1]!) : undefined;
      return key ? open(key, parts[2]!, parts[3]!, parts[4]!, `t2:${parts[1]}`) : null;
    }
    if (!r.legacyTotp) return null;
    const [iv, tag, data] = stored.split('.').map((part) => Buffer.from(part, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', r.legacyTotp, iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** `t2:<id>` or `legacy`. */
export const totpKeyLabel = (stored: string) => (stored.startsWith('t2:') ? `t2:${stored.split(':')[1] ?? ''}` : 'legacy');

export function totpNeedsReencrypt(stored: string): boolean {
  const current = keyRing().current;
  return !!current && totpKeyLabel(stored) !== `t2:${current.id}`;
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 24) => randomBytes(bytes).toString('base64url');
