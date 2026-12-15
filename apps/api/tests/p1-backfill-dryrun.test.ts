import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { normalizeTransactionRef, paymentRefKey } from '../src/services/paymentRefs';
import {
  type Report,
  WriteAttemptError,
  classify,
  junkReason,
  loadSnapshot,
  main,
  normalizeRef,
  readOnlyClient,
  refKeyFor,
  renderMarkdown,
} from '../scripts/payment-ref-backfill-dryrun';
import { FIXTURE_PII, type FixtureCase, buildBackfillFixture } from './p1-backfill-fixture';
import { prisma } from './helpers';

/**
 * P-1 follow-up: the historical reference backfill is a DRY RUN. These tests
 * prove (1) each kind of historical row lands in the right class, (2) only
 * reliably matched rows are proposed a key, (3) the script performs zero
 * writes, and (4) the output holds no names, emails, phones or notes.
 */

const API_DIR = path.resolve(__dirname, '..');
const SCRIPT = path.join(API_DIR, 'scripts/payment-ref-backfill-dryrun.ts');
const url = process.env.DATABASE_URL!;
let cases: FixtureCase[];
let report: Report;
let outDir: string;

/** Everything the script could touch, as counts, newest updatedAt and a hash of every row. */
async function dbState() {
  const [payments, ledger, receipts, bookings, registrations, audits] = await Promise.all([
    prisma.payment.findMany({ orderBy: { id: 'asc' } }),
    prisma.financeTransaction.findMany({ orderBy: { id: 'asc' } }),
    prisma.paymentReceipt.findMany({ orderBy: { id: 'asc' } }),
    prisma.booking.findMany({ orderBy: { id: 'asc' } }),
    prisma.eventRegistration.findMany({ orderBy: { id: 'asc' } }),
    prisma.auditLog.count(),
  ]);
  const newest = (rows: { updatedAt: Date }[]) => rows.reduce((max, row) => Math.max(max, row.updatedAt.getTime()), 0);
  return {
    counts: { payments: payments.length, ledger: ledger.length, receipts: receipts.length, bookings: bookings.length, registrations: registrations.length, audits },
    updatedAt: { ledger: newest(ledger), receipts: newest(receipts), bookings: newest(bookings), registrations: newest(registrations) },
    hash: createHash('sha256').update(JSON.stringify([payments, ledger, receipts, bookings, registrations])).digest('hex'),
    keyed: {
      payments: payments.filter((p) => p.refKey !== null).length,
      ledger: ledger.filter((l) => l.refKey !== null).length,
      receipts: receipts.filter((r) => r.refNorm !== null).length,
    },
  };
}

const groupOf = (id: string) => report.groups.filter((g) => g.rows.some((r) => r.id === id));

before(async () => {
  ({ cases } = await buildBackfillFixture(prisma));
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1-backfill-'));
});
after(() => {
  fs.rmSync(outDir, { recursive: true, force: true });
});

describe('normalisation matches the live P-1 rules', () => {
  test('normalizeRef / refKeyFor are identical to services/paymentRefs for every variant', () => {
    const variants = [null, undefined, '', '   ', 'qk7abc1234', 'QK7 ABC 1234', 'QK7-ABC-1234', ' qk7‐abc–1234 ', 'QK7—ABC―1234', 'QK7−ABC 12 34', 'N/A', 'cash', 'A1', 'ref#12/34'];
    for (const value of variants) {
      assert.equal(normalizeRef(value), normalizeTransactionRef(value), String(value));
      for (const method of ['MOBILE_MONEY', 'BANK_TRANSFER', 'cash']) assert.equal(refKeyFor(method, value), paymentRefKey(method, value), `${method} ${value}`);
    }
  });

  test('junk rules: placeholders, too short, repeated, empty', () => {
    assert.equal(junkReason('N/A'), 'placeholder_reference');
    assert.equal(junkReason(' cash '), 'placeholder_reference');
    assert.equal(junkReason('n-a'), 'placeholder_reference');
    assert.equal(junkReason('A1'), 'too_short');
    assert.equal(junkReason('00000000'), 'repeated_character');
    assert.equal(junkReason('---'), 'empty_reference');
    assert.equal(junkReason('///'), 'no_letters_or_digits');
    assert.equal(junkReason('QK7ABC1234'), null);
  });
});

describe('classification of the synthetic historical rows', () => {
  before(async () => {
    const result = await main(['--dry-run', '--database-url', url, '--out', outDir], () => {});
    assert.equal(result.code, 0);
    report = result.report!;
  });

  test('every case lands in the expected class (and duplicate kind / reason)', () => {
    const results: string[] = [];
    for (const item of cases) {
      const groups = new Set(item.ids.flatMap((id) => groupOf(id)));
      assert.equal(groups.size, 1, `${item.name}: all rows of the case are in one group (got ${groups.size})`);
      const [group] = [...groups];
      results.push(`${item.name} → ${group.class}${group.duplicateKind ? `/${group.duplicateKind}` : ''} ${group.reasons.join(',')}`);
      assert.equal(group.class, item.expected, `${item.name}: ${JSON.stringify({ class: group.class, kind: group.duplicateKind, reasons: group.reasons })}`);
      if (item.duplicateKind) assert.equal(group.duplicateKind, item.duplicateKind, item.name);
      if (item.reason) assert.ok(group.reasons.some((r) => r.startsWith(item.reason!)), `${item.name}: reasons ${group.reasons.join(', ')}`);
    }
    console.log(results.join('\n'));
  });

  test('only reliably matched historical rows get a proposed key; it is the key the live code would write', () => {
    for (const group of report.groups) {
      for (const row of group.rows) {
        if (group.class !== 'reliably_matched' || !row.historical) {
          assert.equal(row.proposedKey, null, `${group.groupId} ${row.table}:${row.id} (${group.class}) must not be proposed a key`);
          continue;
        }
        if (row.table === 'PaymentReceipt') assert.equal(row.proposedKey, normalizeTransactionRef(row.rawReference));
        else assert.equal(row.proposedKey, paymentRefKey(group.rows.find((r) => r.table === 'Payment')?.method ?? row.method!, row.rawReference));
      }
    }
    const clean = cases.find((c) => c.name.startsWith('clean single (trip'))!;
    const group = groupOf(clean.ids[0])[0];
    assert.deepEqual(group.rows.map((r) => [r.table, r.proposedKey]).sort(), [
      ['FinanceTransaction', `MOBILE_MONEY:${group.normalisedReference}`],
      ['Payment', `MOBILE_MONEY:${group.normalisedReference}`],
      ['PaymentReceipt', group.normalisedReference],
      ['PaymentReceipt', group.normalisedReference],
    ].sort());
    const ticket = groupOf(cases.find((c) => c.name.startsWith('clean single (ticket'))!.ids[0])[0];
    assert.equal(ticket.rows[0].proposedKey, `BANK_TRANSFER:${ticket.normalisedReference}`);
  });

  test('rows already keyed are shown for context but never re-proposed', () => {
    const item = cases.find((c) => c.keyedIds)!;
    for (const id of item.keyedIds!) {
      const row = groupOf(id)[0].rows.find((r) => r.id === id)!;
      assert.equal(row.historical, false);
      assert.equal(row.proposedKey, null);
      assert.ok(row.currentKey);
    }
  });

  test('every historical fixture row is classified exactly once; duplicates and ambiguous are all on the review list', () => {
    const seen = new Map<string, number>();
    for (const g of report.groups) for (const r of g.rows) if (r.historical) seen.set(r.id, (seen.get(r.id) ?? 0) + 1);
    for (const id of cases.flatMap((c) => c.ids)) assert.equal(seen.get(id), 1, id);
    for (const [, count] of seen) assert.equal(count, 1);
    const reviewIds = new Set(report.reviewList.flatMap((item) => item.rowIds.map((r) => r.split(':')[1])));
    for (const item of cases.filter((c) => c.expected === 'duplicate' || c.expected === 'ambiguous')) for (const id of item.ids) assert.ok(reviewIds.has(id), `${item.name}: ${id} on review list`);
    for (const item of cases.filter((c) => c.expected === 'reliably_matched' || c.expected === 'not_keyable')) for (const id of item.ids) assert.ok(!reviewIds.has(id), `${item.name}: ${id} not on review list`);
  });

  test('the output holds IDs, references and amounts only: no names, emails, phones or notes', () => {
    const files = fs.readdirSync(outDir).map((f) => fs.readFileSync(path.join(outDir, f), 'utf8'));
    assert.equal(files.length, 2, 'one JSON and one Markdown file');
    const forbidden = [FIXTURE_PII.attendeeName, FIXTURE_PII.attendeePhone, FIXTURE_PII.attendeeEmail, FIXTURE_PII.staffNote, 'grace@traveller.demo', 'Grace', 'admin@enhakkore.com', url.includes('@') ? url : '\u0000'];
    for (const text of [...files, JSON.stringify(report), renderMarkdown(report)]) for (const word of forbidden) assert.ok(!text.includes(word), `output contains ${word}`);
    JSON.parse(files.find((f) => f.startsWith('{'))!);
  });
});

describe('the dry run performs zero writes', () => {
  test('a whole run (in process) leaves every row, count, updatedAt and key exactly as it was', async () => {
    const before = await dbState();
    const result = await main(['--dry-run', '--database-url', url, '--out', outDir], () => {});
    assert.equal(result.code, 0);
    assert.ok(result.report!.summary.proposedKeys.Payment > 0, 'there was something it would have keyed');
    assert.deepEqual(await dbState(), before);
  });

  test('the command line run (child process) leaves the database unchanged too', async () => {
    const before = await dbState();
    const run = spawnSync('npx', ['tsx', SCRIPT, '--dry-run', '--database-url', url, '--out', outDir], { cwd: API_DIR, encoding: 'utf8', env: { ...process.env, DATABASE_URL: '' } });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /dry run complete \(nothing written\)/);
    assert.deepEqual(await dbState(), before);
  });

  test('every SQL statement the loader sends is a SELECT', async () => {
    const statements: string[] = [];
    const logged = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: 'event', level: 'query' }] });
    logged.$on('query', (event) => statements.push(event.query));
    try {
      await loadSnapshot(readOnlyClient(logged));
    } finally {
      await logged.$disconnect();
    }
    assert.ok(statements.length >= 8, `statements seen: ${statements.length}`);
    for (const sql of statements) assert.match(sql.trim(), /^SELECT\b/i, sql);
  });

  test('the read-only client throws on every write path before it reaches the database', async () => {
    const before = await dbState();
    const db = readOnlyClient(prisma as unknown as PrismaClient);
    const anyId = (await prisma.payment.findFirstOrThrow({ select: { id: true } })).id;
    const attempts: [string, () => Promise<unknown>][] = [
      ['payment.update', () => db.payment.update({ where: { id: anyId }, data: { refKey: 'MOBILE_MONEY:X' } })],
      ['payment.updateMany', () => db.payment.updateMany({ data: { refKey: null } })],
      ['payment.create', () => db.payment.create({ data: { bookingId: 'x', amount: 1 } })],
      ['payment.upsert', () => db.payment.upsert({ where: { id: anyId }, create: { bookingId: 'x', amount: 1 }, update: {} })],
      ['payment.delete', () => db.payment.delete({ where: { id: anyId } })],
      ['financeTransaction.deleteMany', () => db.financeTransaction.deleteMany({})],
      ['financeTransaction.updateMany', () => db.financeTransaction.updateMany({ data: { refKey: null } })],
      ['paymentReceipt.update', () => db.paymentReceipt.updateMany({ data: { refNorm: 'X' } })],
      ['payment.findFirst (only findMany/count allowed)', () => db.payment.findFirst()],
      ['$executeRaw', () => db.$executeRaw`UPDATE "Payment" SET "refKey" = NULL`],
      ['$executeRawUnsafe', () => db.$executeRawUnsafe('DELETE FROM "Payment"')],
      ['$queryRawUnsafe', () => db.$queryRawUnsafe('UPDATE "Payment" SET "refKey" = NULL RETURNING 1')],
      ['$transaction', () => db.$transaction([])],
    ];
    for (const [label, attempt] of attempts) {
      // Raw SQL and $transaction throw synchronously; model writes reject. Either way, nothing is sent.
      await assert.rejects(async () => attempt(), (error: unknown) => error instanceof WriteAttemptError, label);
    }
    assert.equal(await db.payment.count(), before.counts.payments, 'count still works');
    assert.deepEqual(await dbState(), before);
  });

  test('refuses to run without --dry-run, with an apply flag, or without an explicit database URL', async () => {
    const lines: string[] = [];
    assert.equal((await main(['--database-url', url], (l) => lines.push(l))).code, 2);
    assert.equal((await main(['--dry-run', '--apply', '--database-url', url], (l) => lines.push(l))).code, 2);
    const saved = process.env.BACKFILL_DATABASE_URL;
    delete process.env.BACKFILL_DATABASE_URL;
    assert.equal((await main(['--dry-run'], (l) => lines.push(l))).code, 2);
    if (saved !== undefined) process.env.BACKFILL_DATABASE_URL = saved;
    assert.match(lines[0], /pass --dry-run/);
    const run = spawnSync('npx', ['tsx', SCRIPT, '--database-url', url, '--out', path.join(outDir, 'refused')], { cwd: API_DIR, encoding: 'utf8' });
    assert.equal(run.status, 2);
    assert.ok(!fs.existsSync(path.join(outDir, 'refused')), 'nothing written to disk either');
  });
});

describe('pure classifier edge cases (no database)', () => {
  const base = { bookings: [{ id: 'b1', reference: 'ENH-1', status: 'CONFIRMED', currency: 'TZS' }, { id: 'b2', reference: 'ENH-2', status: 'CONFIRMED', currency: 'TZS' }], registrations: [], totals: {} };
  const pay = (id: string, bookingId: string, ref: string, amount = 1000) => ({ id, bookingId, method: 'MOBILE_MONEY', provider: 'manual', providerRef: ref, amount, currency: 'TZS', status: 'SUCCEEDED', refKey: null, note: null, refundedAt: null });
  const inc = (id: string, paymentId: string, bookingId: string, ref: string, amount = 1000) => ({ id, type: 'INCOME', amount, currency: 'TZS', status: 'PENDING', paymentMethod: 'MOBILE_MONEY', reference: ref, bookingId, registrationId: null, paymentId, refKey: null });

  test('same booking, different amounts → duplicate / same_target_different_amount', () => {
    const r = classify({ ...base, payments: [pay('p1', 'b1', 'QKZZ12345', 1000), pay('p2', 'b1', 'QKZZ12345', 2000)], ledger: [inc('l1', 'p1', 'b1', 'QKZZ12345', 1000), inc('l2', 'p2', 'b1', 'QKZZ12345', 2000)], receipts: [] });
    assert.equal(r.groups[0].class, 'duplicate');
    assert.equal(r.groups[0].duplicateKind, 'same_target_different_amount');
  });

  test('payment vs ledger method or amount disagreement → ambiguous', () => {
    const line = { ...inc('l1', 'p1', 'b1', 'QKZZ54321'), paymentMethod: 'BANK_TRANSFER' };
    const r = classify({ ...base, payments: [pay('p1', 'b1', 'QKZZ54321')], ledger: [line], receipts: [] });
    assert.equal(r.groups[0].class, 'ambiguous');
    assert.ok(r.groups[0].reasons.includes('method_mismatch:payment_vs_ledger'));
    const r2 = classify({ ...base, payments: [pay('p1', 'b1', 'QKZZ54321', 1000)], ledger: [inc('l1', 'p1', 'b1', 'QKZZ54321', 900)], receipts: [] });
    assert.ok(r2.groups[0].reasons.includes('amount_mismatch:payment_vs_ledger'));
  });

  test('receipts on two bookings with one reference and no payment → ambiguous', () => {
    const rc = (id: string, bookingId: string) => ({ id, reference: `RCP-${id}`, bookingId, amount: 1000, currency: 'TZS', transactionRef: 'QKRR11111', refNorm: null, status: 'SUBMITTED' });
    const r = classify({ ...base, payments: [], ledger: [], receipts: [rc('r1', 'b1'), rc('r2', 'b2')] });
    assert.equal(r.groups[0].class, 'ambiguous');
    assert.ok(r.groups[0].reasons.includes('receipts_only:same_reference_on_several_bookings'));
  });

  test('a ledger line whose registration no longer exists → ambiguous (missing link)', () => {
    const line = { ...inc('l9', '', '', 'BTMISSING01'), paymentId: null, bookingId: null, registrationId: 'gone', paymentMethod: 'BANK_TRANSFER' };
    const r = classify({ ...base, payments: [], ledger: [line], receipts: [] });
    assert.equal(r.groups[0].class, 'ambiguous');
    assert.ok(r.groups[0].reasons.includes('missing_link:ledger_target_not_found'));
  });
});
