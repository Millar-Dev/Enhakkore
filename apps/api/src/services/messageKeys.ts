import { prisma } from '../lib/prisma';
import {
  decryptTotpSecret,
  encryptText,
  encryptTotpSecret,
  keyRing,
  messageKeyLabel,
  needsReencrypt,
  totpKeyLabel,
  totpNeedsReencrypt,
  tryDecryptText,
} from '../lib/crypto';

/**
 * Re-encryption of stored values onto the current key (docs/MESSAGE-ENCRYPTION-KEY-PLAN.md, step 6),
 * and the production start-up check for the legacy keys.
 *
 * - Walks Message (body, attachments), Report (the sealed [evidence:…] block) and User (authenticator
 *   secret) in batches, ordered by id, so it can be stopped and run again at any time.
 * - Rewrites only values not already on the current key, with a conditional update
 *   (id AND the old value), so a row changed meanwhile is skipped and picked up next time.
 * - A value that does not decrypt is never rewritten; it is counted.
 * - Reports counts only: never text, keys or ids.
 */

export interface KeyReport {
  /** Values seen, by key label (`v1`, `v2:k1`, `t2:k1`, `legacy`). */
  byKey: Record<string, number>;
  /** Values no configured key opens. Must be 0 before a real run. */
  unreadable: number;
  /** Values rewritten onto the current key (0 in a dry run). */
  reencrypted: number;
  /** Rows that changed between reading and writing; left for the next run. */
  skippedChanged: number;
}

export interface ReencryptOptions {
  dryRun: boolean;
  batchSize?: number;
  /** Tests only: called after a batch is read and before it is written. */
  beforeWrite?: (table: 'message' | 'report' | 'user', ids: string[]) => Promise<void>;
  /** Tests only: limit the job to these rows, so a shared test database is left alone. */
  limitTo?: { message: string[]; report: string[]; user: string[] };
}

const EVIDENCE = /\[evidence:(v[12]:[A-Za-z0-9_\-:]+)\]\s*$/;

/** The rewritten value, null when it does not decrypt, or the same value when nothing is needed. */
function rewriteSealed(value: string, report: KeyReport): string | null {
  const label = messageKeyLabel(value);
  if (!label) return value;
  report.byKey[label] = (report.byKey[label] ?? 0) + 1;
  const plain = tryDecryptText(value);
  if (plain === null) {
    report.unreadable += 1;
    return null;
  }
  return needsReencrypt(value) ? encryptText(plain) : value;
}

export async function reencryptStoredValues(options: ReencryptOptions): Promise<KeyReport> {
  const report: KeyReport = { byKey: {}, unreadable: 0, reencrypted: 0, skippedChanged: 0 };
  const take = options.batchSize ?? 500;
  if (!options.dryRun && !keyRing().current) throw new Error('MESSAGE_KEYS is not set: there is no current key to re-encrypt onto.');

  // Private messages: body and attachment list.
  for (let after = ''; ; ) {
    const rows = await prisma.message.findMany({
      where: { encrypted: true, id: { gt: after, ...(options.limitTo ? { in: options.limitTo.message } : {}) } },
      orderBy: { id: 'asc' },
      take,
      select: { id: true, body: true, attachments: true },
    });
    if (!rows.length) break;
    after = rows[rows.length - 1]!.id;
    const writes: { id: string; body: string; attachments: string; nextBody: string; nextAttachments: string }[] = [];
    for (const row of rows) {
      const nextBody = rewriteSealed(row.body, report);
      const nextAttachments = rewriteSealed(row.attachments, report);
      if (nextBody === null || nextAttachments === null) continue;
      if (nextBody !== row.body || nextAttachments !== row.attachments) writes.push({ ...row, nextBody, nextAttachments });
    }
    if (options.dryRun || !writes.length) continue;
    await options.beforeWrite?.('message', writes.map((w) => w.id));
    for (const w of writes) {
      const done = await prisma.message.updateMany({ where: { id: w.id, body: w.body, attachments: w.attachments }, data: { body: w.nextBody, attachments: w.nextAttachments } });
      if (done.count) report.reencrypted += 1;
      else report.skippedChanged += 1;
    }
  }

  // Message reports: the sealed evidence block at the end of `details`.
  for (let after = ''; ; ) {
    const rows = await prisma.report.findMany({
      where: { id: { gt: after, ...(options.limitTo ? { in: options.limitTo.report } : {}) }, details: { contains: '[evidence:v' } },
      orderBy: { id: 'asc' },
      take,
      select: { id: true, details: true },
    });
    if (!rows.length) break;
    after = rows[rows.length - 1]!.id;
    const writes: { id: string; details: string; next: string }[] = [];
    for (const row of rows) {
      const sealed = row.details?.match(EVIDENCE)?.[1];
      if (!sealed) continue;
      const next = rewriteSealed(sealed, report);
      if (next === null || next === sealed) continue;
      writes.push({ id: row.id, details: row.details!, next: row.details!.replace(EVIDENCE, `[evidence:${next}]`) });
    }
    if (options.dryRun || !writes.length) continue;
    await options.beforeWrite?.('report', writes.map((w) => w.id));
    for (const w of writes) {
      const done = await prisma.report.updateMany({ where: { id: w.id, details: w.details }, data: { details: w.next } });
      if (done.count) report.reencrypted += 1;
      else report.skippedChanged += 1;
    }
  }

  // Authenticator secrets.
  for (let after = ''; ; ) {
    const rows = await prisma.user.findMany({
      where: { id: { gt: after, ...(options.limitTo ? { in: options.limitTo.user } : {}) }, totpSecret: { not: null } },
      orderBy: { id: 'asc' },
      take,
      select: { id: true, totpSecret: true },
    });
    if (!rows.length) break;
    after = rows[rows.length - 1]!.id;
    const writes: { id: string; old: string; next: string }[] = [];
    for (const row of rows) {
      const stored = row.totpSecret!;
      const label = totpKeyLabel(stored);
      report.byKey[label] = (report.byKey[label] ?? 0) + 1;
      const secret = decryptTotpSecret(stored);
      if (secret === null) {
        report.unreadable += 1;
        continue;
      }
      if (totpNeedsReencrypt(stored)) writes.push({ id: row.id, old: stored, next: encryptTotpSecret(secret) });
    }
    if (options.dryRun || !writes.length) continue;
    await options.beforeWrite?.('user', writes.map((w) => w.id));
    for (const w of writes) {
      const done = await prisma.user.updateMany({ where: { id: w.id, totpSecret: w.old }, data: { totpSecret: w.next } });
      if (done.count) report.reencrypted += 1;
      else report.skippedChanged += 1;
    }
  }

  return report;
}

/**
 * Production start-up check (plan, section 2, item 3): when values written before the key ring
 * still exist, their legacy key must be configured. Returns the problems found (no keys, no ids).
 */
export async function missingLegacyKeys(ring = keyRing()): Promise<string[]> {
  const problems: string[] = [];
  if (!ring.legacyMessages) {
    const old =
      (await prisma.message.findFirst({ where: { encrypted: true, OR: [{ body: { startsWith: 'v1:' } }, { attachments: { startsWith: 'v1:' } }] }, select: { id: true } })) ??
      (await prisma.report.findFirst({ where: { details: { contains: '[evidence:v1:' } }, select: { id: true } }));
    if (old) problems.push('messages written before the key ring exist, but MESSAGE_KEY_LEGACY_V1 is not set');
  }
  if (!ring.legacyTotp) {
    const old = await prisma.user.findFirst({ where: { totpSecret: { not: null }, NOT: { totpSecret: { startsWith: 't2:' } } }, select: { id: true } });
    if (old) problems.push('authenticator secrets written before the key ring exist, but TOTP_KEY_LEGACY is not set');
  }
  return problems;
}
