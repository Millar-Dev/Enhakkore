# Split payment allocation — design and test plan

**Date:** 15 December 2026
**Status:** design for owner review. **Not implemented.** No schema, route, ledger or web code has been changed for this.
**Base:** `sec-p1` (P-1 reference keys, P-2 maker-checker, P-3 confirm-unpaid) plus `sec-p1-recon` (backfill dry run).

> **Owner's request:** "Design a proper transaction allocation mechanism so one real transaction can be recorded once and allocated across multiple bookings without creating duplicate payment records. Present the design and tests before implementing this additional financial functionality."

---

## 1. Problem

P-1 made one transaction reference count as one payment. `Payment.refKey` and `FinanceTransaction.refKey` are unique, so a second use of a reference is refused (409 `reference_used`).

That correctly stops double counting. It also blocks a legitimate case: one parent sends 1,500,000 TZS by M-Pesa for three children's bookings, or one company bank transfer pays several event tickets. Today staff must either invent distinct references, which defeats P-1, or record the money on one booking, which makes the other bookings' balances wrong.

The fix is to record **the transaction once**, then **allocate** parts of it to bookings and registrations. The uniqueness moves from "one payment per reference" to "one transaction per reference".

## 2. Data model

All changes are **additive and nullable**. The existing single-booking flow keeps writing exactly what it writes today.

```prisma
/// One real movement of money (one M-Pesa / bank / cash receipt). Recorded once.
model PaymentTransaction {
  id              String    @id @default(cuid())
  /// "<METHOD>:<NORM>" exactly as services/paymentRefs.paymentRefKey builds it.
  /// Unique: one transaction per reference (the P-1 rule, moved here).
  /// NULL only for a CASH transaction with no reference (then it cannot be re-found by reference).
  refKey          String?   @unique
  refNorm         String?                 // NORM alone, for method-agnostic lookup
  rawReference    String?                 // as typed / as on the receipt
  /// MOBILE_MONEY | BANK_TRANSFER | CASH | CARD | OTHER
  method          String
  /// Total that arrived, integer minor units. Positive.
  amount          Int
  currency        String
  receivedAt      DateTime
  /// The member who paid, if known (no free-text payer name: PII stays on User).
  payerUserId     String?
  /// The receipt this transaction was approved from, if any (one receipt → at most one transaction).
  receiptId       String?   @unique
  /// RECORDED (money entered, awaiting second check) | VERIFIED (a second person confirmed it arrived)
  /// | VOIDED (entered in error; nothing verified was ever allocated)
  status          String    @default("RECORDED")
  /// Running totals, kept by guarded increments (see §3). Always:
  ///   allocatedAmount = Σ ACTIVE allocations;  allocatedAmount + unallocatedRefunded ≤ amount
  allocatedAmount     Int   @default(0)
  unallocatedRefunded Int   @default(0)
  /// Optimistic concurrency token shown to the web sheet (If-Match).
  version         Int       @default(0)
  recordedById    String
  verifiedById    String?
  verifiedAt      DateTime?
  voidedById      String?
  voidedAt        DateTime?
  voidReason      String?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  allocations     PaymentAllocation[]
  @@index([refNorm])
  @@index([status])
}

/// A part of one transaction credited to one booking OR one registration.
model PaymentAllocation {
  id              String    @id @default(cuid())
  transactionId   String
  bookingId       String?
  registrationId  String?
  amount          Int                     // positive minor units
  currency        String                  // = transaction.currency = target currency
  /// ACTIVE | REVERSED
  status          String    @default("ACTIVE")
  /// Money refunded to the payer out of this allocation (≤ amount).
  refundedAmount  Int       @default(0)
  /// The Payment row written for a booking allocation (trips), and the ledger line for every allocation.
  paymentId       String?   @unique
  ledgerLineId    String?   @unique
  /// Set when this allocation replaced another (a move), and on the one it replaced.
  replacesId      String?   @unique
  createdById     String
  createdAt       DateTime  @default(now())
  reversedById    String?
  reversedAt      DateTime?
  reversalReason  String?
  idempotencyKey  String?   @unique

  transaction     PaymentTransaction @relation(fields: [transactionId], references: [id])
  @@index([transactionId, status])
  @@index([bookingId])
  @@index([registrationId])
}
```

New nullable columns on the existing models. These are links only; no existing column changes meaning.

| Model | New column | Meaning |
|---|---|---|
| `Payment` | `transactionId String?` (indexed), `allocationId String? @unique` | Set only for payments created by an allocation. |
| `FinanceTransaction` | `paymentTransactionId String?` (indexed), `allocationId String? @unique` | Income line written for an allocation, or a REFUND/reversal line tied to one. |
| `PaymentReceipt` | `transactionId String?` | The transaction this receipt became. |

On PostgreSQL the migration also adds:
- `CHECK (amount > 0)` on both new tables;
- `CHECK ((bookingId IS NULL) <> (registrationId IS NULL))` on `PaymentAllocation`;
- `CHECK ("allocatedAmount" + "unallocatedRefunded" <= amount AND "allocatedAmount" >= 0)` on `PaymentTransaction`.

SQLite (local and test only) relies on the application checks in §3. CHECKs are added by hand in the migration SQL because Prisma does not model them.

### How it relates to today's rows

- **An allocation to a trip booking** writes, in the same database transaction:
  - one `Payment` (`provider: 'manual'`, `status: SUCCEEDED`, `amount` = allocation amount, `providerRef` = raw reference, `transactionId`, `allocationId`);
  - one ledger income line (`ledgerIncome`, PENDING, `paymentId`, `paymentTransactionId`, `allocationId`);
  - the same guarded `booking.amountPaid` increment as today.
- **An allocation to a registration** writes the ledger line and the guarded `amountPaid` increment. There is no `Payment` row, as today.
- **`Payment.refKey` and `FinanceTransaction.refKey` stay NULL on allocation rows.** Uniqueness now lives on `PaymentTransaction.refKey`. Two allocations of one transaction therefore never collide on the P-1 indexes, and the duplicate is impossible by construction, because there is only one transaction row.
- **The single-booking endpoints keep working unchanged** in phase 1: `POST /cc/applications/:id/payments`, `POST /cc/registrations/:id/payments` and receipt approval. They still write `Payment.refKey` and `FinanceTransaction.refKey`. In phase 2, behind the same flag, they can be rewired to "create a transaction with one allocation", with identical outward behaviour.
- **Reports keep summing ledger lines only**, so there is no double counting between transactions and payments. A transaction is never a ledger amount itself.

## 3. Invariants and how each is enforced

| # | Invariant | Enforcement |
|---|---|---|
| I1 | **Σ ACTIVE allocations ≤ transaction amount − unallocated refunds**, under any concurrency. | Every allocation runs inside one `prisma.$transaction`. (1) PostgreSQL: `SELECT id FROM "PaymentTransaction" WHERE id = $1 FOR UPDATE` (row lock held to commit; a second allocator waits). (2) Both databases: a guarded increment, `updateMany({ where: { id, status: { in: ['RECORDED','VERIFIED'] }, version: <expected?>, allocatedAmount: { lte: amount - unallocatedRefunded - x } }, data: { allocatedAmount: { increment: x }, version: { increment: 1 } } })`, which must return `count === 1` or the result is 409 `allocation_exceeds_remaining`. (3) After the writes, re-sum the ACTIVE allocations inside the same transaction and assert equality with `allocatedAmount`; otherwise throw, which rolls back. (4) PostgreSQL CHECK constraint as a last line. SQLite runs one writer at a time, so (2) and (3) suffice there. |
| I2 | **One transaction per reference** (P-1, moved). | `PaymentTransaction.refKey @unique`. Creating a transaction calls an extended `claimReference`: the advisory lock on `payref:<norm>`, then a method-agnostic check across `PaymentTransaction.refKey`/`refNorm`, `Payment.refKey`, `FinanceTransaction.refKey` and the legacy `providerRef` match. A reference already used by the **old** flow cannot start a transaction; that needs the migration in §5 first. |
| I3 | **No allocation to a closed target.** | The guarded `booking.updateMany` keeps today's `status in (APPLIED, PENDING_PAYMENT, CONFIRMED)`, `totalAmount` unchanged and `amountPaid ≤ total − x`. Registrations use `status in (PENDING_PAYMENT, CONFIRMED)` and `amountPaid ≤ due − x`. `count === 0` gives 409 (`booking_closed` or `payment_conflict`). Cancelled, refunded, declined or completed targets are refused. |
| I4 | **Currency matches.** | `allocation.currency = transaction.currency = booking.currency / registration.currency`, otherwise 422 `currency_mismatch`. No conversion. |
| I5 | **Bounds.** | `x` is a positive safe integer, at most `MAX_MANUAL_PAYMENT` and at most the target's outstanding balance. The checks are the same as `manualPaymentAmount`. |
| I6 | **Maker-checker (P-2) preserved.** | One ledger income line **per allocation**, written PENDING with `createdById` = allocator. Per allocation rather than per transaction because the P-2 "not your own booking" rule, the division (TRAVEL or EVENTS) and per-departure reporting are all per target. The **transaction** is verified by a second person: `POST …/verify` with `finance.publish`. The checker must differ from `recordedById` and from every allocator, and must not own any allocated booking or registration. Verification moves the transaction to VERIFIED and every PENDING allocation line to VERIFIED in one database transaction, using the same conditional `status: 'PENDING'` update as `verifyPaymentLine`. An allocation added after verification gets a PENDING line that needs its own second check. The generic `PATCH /cc/finance/transactions/:id` refuses lines with `allocationId` (409 `verify_via_transaction`), so nobody can bypass the transaction-level rules. |
| I7 | **Nobody allocates to their own booking.** | `assertNotOwnMoney` per target, exactly as today. The payer **may** differ from the booking owners; that is the legitimate split. |
| I8 | **Receipt → transaction is 1:1.** | `PaymentTransaction.receiptId @unique`. The receipt moves to APPROVED exactly once (existing conditional update). |
| I9 | **Refunds never exceed what was allocated or left over.** | See §4. Guarded decrements, the same pattern as the refund route today. |
| I10 | **Every write is audited.** | §8. |

## 4. Re-allocation, reversal and refund rules

- **Reverse an allocation** (put on the wrong booking). Permissions: `bookings.edit` (or `events.edit`) plus `finance.create`, and a reason of at least 10 characters. In one database transaction:
  - the allocation moves `ACTIVE → REVERSED` (conditional);
  - `transaction.allocatedAmount` decrements (guarded `≥ x`);
  - `booking.amountPaid` decrements (guarded `≥ x`);
  - the allocation's `Payment` moves `SUCCEEDED → REVERSED`. This is a new status value; `amountPaid` sums and gateways already ignore anything that is not SUCCEEDED.
  - **If the ledger line is still PENDING**, it is CANCELLED, with the reason in the audit.
  - **If it is VERIFIED**, the books are not edited. A compensating line is written instead: `type: REFUND`, `category: REALLOCATION_OUT`, PENDING, needing its own second check. **This is an owner decision (D2).**
  - Seats and confirmation are not changed automatically. If the booking falls below its deposit, staff get the existing P-3 "unpaid" warning, and confirming it unpaid still needs `bookings.confirm_unpaid`.
- **Move** = reverse plus a new allocation (`replacesId`) to another target, in **one** database transaction. Either both happen or neither. The new allocation's ledger line is PENDING and needs a second check.
- **Refund to the payer from an allocation.** This is today's refund route, extended:
  - it also increments `allocation.refundedAmount` (guarded `≤ amount`);
  - the REFUND ledger line gets `paymentTransactionId` and `allocationId`;
  - `booking.amountPaid` decrements as today.
- **Refund of unallocated money** (the payer sent too much). Use `POST …/refund-unallocated`:
  - guarded increment of `unallocatedRefunded`, which must stay `≤ amount − allocatedAmount`;
  - a REFUND line with `paymentTransactionId` and no target.
- **Void a transaction** (recorded in error, the money never arrived). Allowed only if no allocation line is VERIFIED. Effects:
  - every ACTIVE allocation is reversed as above;
  - the status becomes VOIDED.

  **The refKey stays held** (the reference stays blocked), as today's rule for cancelled lines. Releasing it needs an owner override; **this is decision D3**.
- **A refunded or reversed allocation never frees its reference for a *new* transaction.** It only frees *amount* inside the same transaction, which can be re-allocated.

## 5. Migration

1. **Schema migration (additive):**
   - two new tables;
   - five nullable columns;
   - indexes;
   - on PostgreSQL, CHECK constraints.

   It changes no data. Old rows keep working because nothing reads the new columns unless the flag is on.
2. **Feature flag** `SPLIT_ALLOCATIONS_ENABLED`, default `false`. While it is off, the new routes return 404 and the web hides the sheet.
3. **Data step (separate, owner-approved, after the historical backfill).** For every **keyed** `Payment` and every keyed ticket income line with no payment:
   - create one `PaymentTransaction` (same `refKey`; `amount` = the payment amount; method; currency; `recordedById`; `verifiedById`/`verifiedAt` from the ledger line; status VERIFIED if the line is VERIFIED, otherwise RECORDED);
   - create **one** `PaymentAllocation`;
   - set the link columns.

   This step never rewrites `Payment.refKey` or `FinanceTransaction.refKey` (both remain, and are consistent), and never changes any amount or status. Rules, the same as the backfill apply design:
   - it starts with a dry run;
   - you approve an ID list;
   - one database transaction per batch;
   - one audit entry per created transaction;
   - idempotent by `refKey`;
   - it aborts on any unique conflict;
   - it rehearses on a copy or backup first.

   **Rows in backfill classes (b), (c) and (x) are never migrated automatically.** A historical split, for example `QK…SPL1` in the fixture, can be merged by hand later into one transaction with two allocations: an explicit, audited, owner-approved action.
4. **Until the data step has run**, `claimReference` checks all of `PaymentTransaction`, `Payment.refKey`, `FinanceTransaction.refKey` and the legacy `providerRef`. So a reference can never be both an old-style payment and a new transaction.

## 6. API

All routes live under `/cc` and require staff. Each one writes an audit entry.

| Method and path | Permission | Purpose |
|---|---|---|
| `GET /cc/payment-transactions?reference=…` | `bookings.view` or `events.view` or `finance.view` | Look up by reference (normalised, method-agnostic). Returns the transaction with `remaining`, `version` and its allocations (IDs, target codes, amounts and statuses only). |
| `GET /cc/payment-transactions/:id` | same | Detail. |
| `POST /cc/payment-transactions` | `bookings.edit` for trip targets, `events.edit` for ticket targets | Record a transaction and its first allocations atomically. Body: `{ method, reference, amount, currency, receivedAt, receiptId?, payerUserId?, allocations: [{ bookingId \| registrationId, amount }] }`. Header `Idempotency-Key` is required. 409 `reference_used` (with `transactionId`, so the UI can offer "allocate from it" when there is a remainder). |
| `POST /cc/payment-transactions/:id/allocations` | as above, per target | Add allocations. `If-Match: <version>` is optional (stale → 409 `version_conflict` with fresh state); the server lock is always taken. `Idempotency-Key` is required. |
| `POST /cc/payment-transactions/:id/allocations/:allocationId/reverse` | target edit permission + `finance.create` | Reason required. |
| `POST /cc/payment-transactions/:id/allocations/:allocationId/move` | target edit permission + `finance.create` | `{ toBookingId \| toRegistrationId, reason }`. |
| `POST /cc/payment-transactions/:id/verify` | `finance.publish` | The second check. Refused for the recorder, any allocator, or the owner of any target. |
| `POST /cc/payment-transactions/:id/refund-unallocated` | `finance.create` + `bookings.edit` | Refund the remainder. |
| `POST /cc/payment-transactions/:id/void` | `finance.publish` | Reason required. Only when nothing is verified. |
| `POST /community/applications/:ref/receipts/:id/decision` (existing) | unchanged | `approve` gains an optional `transactionId`: the receipt's money is allocated from that existing transaction instead of creating a new payment. Without it, the behaviour is today's. |

Responses never include member names, phones or emails beyond what the existing admin booking views already show to the same permission.

## 7. Web admin UX — "Allocate payment" sheet

This follows the project's rule: no plain old-style forms; use sheets, chips, steppers and cards; show cached content at once and refresh in the background.

- **Entry points.**
  - The "Duplicate reference" badge on Payments: if the reference belongs to a transaction with money left, the badge becomes **"Allocate from QK7… · 120,000 TZS left"** and opens the sheet.
  - An **"Allocate"** action on a transaction card in Finance.
  - **"New split payment"** on the Payments page.
- **The sheet** is a bottom sheet on phones and a right-hand sheet on desktop.
  - **Header chips:** the reference chip (monospace, copy button), a method chip, a status chip (Recorded / Verified) and a currency chip.
  - **Remaining meter:** a large "**Remaining 120,000 TZS** of 1,500,000" with a segmented progress bar, one segment per allocation, colour-coded by status.
  - **Allocation cards:** booking code, trip and date, outstanding balance, the amount, and a status chip (Active, Awaiting check, Verified, Reversed). Overflow actions: Reverse and Move, each opening a small reason sheet (the existing `AskSheet`).
  - **Add allocation:** a search-and-pick chip row (`SearchSelect`) for bookings and registrations, then an amount stepper with quick chips: "Fill remaining", "Fill outstanding", "½".
    - Live validation: the stepper caps at `min(remaining, outstanding)`; a currency mismatch disables the pick, with a hint.
  - **Sticky footer:** "Allocate to 2 bookings · 80,000 TZS". It is disabled while invalid, and the button shows progress without blocking the sheet.
- **Speed.**
  - The sheet opens instantly from cached transaction data and refreshes `remaining` and `version` in the background.
  - The server stays authoritative: a 409 `allocation_exceeds_remaining` or `version_conflict` shows a toast "Someone else allocated meanwhile: 40,000 TZS left now", updates the meter in place, and keeps the staff member's picks.
- **Finance view:** a "Transactions awaiting second check" list with a one-tap **Verify** sheet. It shows the totals and every allocation, and explains when you cannot verify ("You recorded this", "This includes your own booking").

## 8. Concurrency: two staff allocating the same transaction

- **Two staff add allocations at once.**
  - On PostgreSQL, the row lock (`FOR UPDATE`) serialises them. The second one's guarded increment sees the first one's committed `allocatedAmount`. If the remainder is insufficient, it gets 409 `allocation_exceeds_remaining` with the fresh remainder, and its booking, payment and ledger writes roll back with it.
  - On SQLite, the writer lock serialises them, and the guarded increment gives the same result.
- **A double click, or a retry after a network error:** `Idempotency-Key @unique` on the allocation returns the first result (200, same body) instead of a second allocation.
- **The same booking paid from two transactions at once:** today's guarded `amountPaid ≤ total − x` makes the second one 409 `payment_conflict`.
- **Two people creating a transaction with the same reference:** the advisory lock on `payref:<norm>` and the unique `refKey` let exactly one win. The other gets 409 `reference_used` with the winner's `transactionId`.
- **Verify racing with reverse:** both are conditional updates on the line's `status`, so exactly one wins. Verify takes the transaction row lock first, so a reverse waits and then sees VERIFIED, which forces the compensating-line path.
- Lock order is always transaction row, then booking or registration, then lines, to avoid deadlocks. Transaction errors are retried with the existing `retryOnConflict` helper.

## 9. Audit trail

- **On the rows themselves:**
  - transaction: `recordedById`, `createdAt`, `verifiedById`, `verifiedAt`, `voidedById`, `voidedAt`, `voidReason` and `version`;
  - allocation: `createdById`, `createdAt`, `reversedById`, `reversedAt`, `reversalReason`, `replacesId` and `idempotencyKey`.
  - Ledger lines keep the P-2 maker and checker fields.
- **AuditLog, one entry per action** (`sensitive: true`, `action: 'finance'`, `entityType: 'payment-transactions'`):
  - actions: record, allocate, reverse, move, verify, refund-unallocated and void;
  - `before`/`after`: `{ allocatedAmount, remaining, status, version }` plus the allocation (`{ id, target code, amount }`), the reason, the idempotency key and the request ID;
  - summaries carry IDs, booking codes and amounts only.
- **A reconciliation endpoint** `GET /cc/payment-transactions/:id/reconcile` (`finance.view`) recomputes Σ allocations, Σ refunds, the booking `amountPaid` contributions and the ledger lines, and reports any drift. A nightly check can call the same function.

## 10. Rollback plan

1. **Flag off.** The routes return 404 and the UI hides. All existing flows are unaffected, because they never depended on the new tables.
2. **Data made while the flag was on stays valid.** Allocation-created payments and ledger lines are ordinary SUCCEEDED payments and PENDING/VERIFIED lines that existing reports already count correctly. Their references stay unique through `PaymentTransaction.refKey`, which `claimReference` keeps checking for as long as that table exists.
3. **Migration data step rollback.** The batch audit entries identify every created transaction and allocation. A reversal tool nulls the link columns and deletes those rows (only rows created by that batch; `Payment` and ledger amounts are never touched). The last resort is restoring the pre-step backup.
4. **Schema rollback**, only if no allocation was ever written: a down migration drops the two tables and five columns. Otherwise the schema stays, which is harmless because the columns are nullable.
5. **Before enabling in production:**
   - a backup;
   - rehearsal on a Neon branch or copy;
   - enabling for the owner's account first, then for finance staff.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Totals drift between `allocatedAmount`, Σ allocations and `booking.amountPaid`. | All changed in one database transaction with guarded increments; in-transaction re-sum assertion; reconcile endpoint and nightly check. |
| Reports double count (transaction amount plus payments). | Transactions are never ledger amounts; reports keep summing ledger lines only. Test R3. |
| Verified-line corrections need a new compensating category (`REALLOCATION_OUT`). | Owner decision D2; reports treat it as REFUND-type, so net income stays correct. |
| One-person teams can never verify (inherited from P-2). | Unchanged; documented. |
| SQLite has no `FOR UPDATE` or CHECK constraints. | Guarded increments and the single writer; PostgreSQL CI runs the race tests (they are only meaningful on PostgreSQL, as with P-4). |
| A payer is linked to several members' bookings. | `payerUserId` only; no payer name stored; staff views show booking codes. |
| Staff misuse splits to launder a reused reference. | Allocation needs the transaction's amount to cover it; every allocation is audited and second-checked; the reference is still unique. |
| Old-flow and new-flow coexistence. | `claimReference` checks both until the data step; a reference cannot exist in both. |
| Receipt amount differs from the transaction amount. | The transaction records what actually arrived (as `approve` does today); the receipt amount is kept, and the difference is shown in the sheet. |
| Cash without a reference has no uniqueness. | The same as today; a receipt number is required for cash transactions over a threshold (decision D4). |

## 12. Decisions for the owner

- **D1.** One ledger income line per allocation (recommended), rather than one per transaction.
- **D2.** Correcting a *verified* allocation writes a compensating `REFUND`/`REALLOCATION_OUT` line rather than editing the books.
- **D3.** A voided or refunded transaction keeps its reference blocked forever (recommended, as today), or the owner can release it.
- **D4.** Cash transactions: is a receipt number required above some amount?
- **D5.** In phase 2, should the existing single-booking endpoints internally create a transaction with one allocation? That gives one code path, but is a bigger change.

---

## 13. Test plan

These tests will live in a new `apps/api/tests/p1-split-allocation.test.ts`. They are written **after** approval and not added now, so the suite's 0-todo baseline stays clean. Each runs on SQLite and PostgreSQL; the race tests marked **(PG)** assert true concurrency only on PostgreSQL, and on SQLite they assert the invariant holds, which may show up as 503 `database_busy`.

### Recording and allocating

| Test | Expected |
|---|---|
| `A1 records one transaction with three allocations across three bookings` | 201. One `PaymentTransaction` (`refKey` set). Three `PaymentAllocation`s. Three `Payment`s with `transactionId`, `allocationId` and `refKey` NULL. Three PENDING income lines. Each `booking.amountPaid` up by its share. `allocatedAmount` = sum; remaining = amount − sum. |
| `A2 allocation to a registration writes a ledger line and no Payment` | 201. Line `registrationId` set; `registration.amountPaid` up; no `Payment` row. |
| `A3 mixed trip + ticket allocations from one transaction` | 201. TRAVEL and EVENTS lines; both targets credited. |
| `A4 sum of allocations equal to the amount is accepted; one minor unit more is refused` | Exact fit 201; +1 gives 409 `allocation_exceeds_remaining`, with no rows written (all counts unchanged). |
| `A5 allocation larger than the booking's outstanding is refused` | 422 `invalid_amount`; nothing written. |
| `A6 allocation to a CANCELLED / REFUNDED / DECLINED booking or CANCELLED registration is refused` | 409 `booking_closed` or `registration_closed`; transaction unchanged. |
| `A7 currency mismatch (USD transaction → TZS booking) is refused` | 422 `currency_mismatch`. |
| `A8 the allocator cannot allocate to their own booking` | 403; nothing written. |
| `A9 a second transaction with the same reference (any method, spacing or dash variant) is refused` | 409 `reference_used`, body includes the existing `transactionId`. |
| `A10 a reference already used by an old-style payment cannot start a transaction` | 409 `reference_used`. |
| `A11 an old-style payment cannot reuse a transaction's reference` | `POST /cc/applications/:id/payments` with that reference gives 409 `reference_used`. |
| `A12 Idempotency-Key replay returns the first result and writes nothing new` | Second call 200 with the same allocation id; allocation, payment and line counts unchanged. |
| `A13 receipt approval with transactionId allocates from the existing transaction` | Receipt APPROVED; one new allocation; no new transaction; P-1 `reference_used` is not raised. |
| `A14 negative auth: bookings.view only, events.edit for a trip target, no staff` | 403, 403, 401. |

### Maker-checker

| Test | Expected |
|---|---|
| `M1 allocation lines are PENDING with createdById = allocator` | Status PENDING; `verifiedById` null. |
| `M2 the recorder cannot verify the transaction` | 403 `maker_checker`. |
| `M3 an allocator (not the recorder) cannot verify` | 403 `maker_checker`. |
| `M4 a checker who owns one of the allocated bookings cannot verify` | 403. |
| `M5 a checker without finance.publish cannot verify` | 403. |
| `M6 a different finance.publish holder verifies: transaction and every PENDING allocation line become VERIFIED with verifiedById/At` | 200; audit entry with maker and checker. |
| `M7 PATCH /cc/finance/transactions/:id on an allocation line is refused` | 409 `verify_via_transaction`. |
| `M8 an allocation added after verification gets a PENDING line needing its own check` | The new line is PENDING; the old lines stay VERIFIED. |

### Reversal, move and refund

| Test | Expected |
|---|---|
| `R1 reversing a PENDING allocation frees its amount, cancels its line, marks its Payment REVERSED, decrements booking.amountPaid` | All in one database transaction; remaining goes up by x. |
| `R2 reversing a VERIFIED allocation writes a PENDING REALLOCATION_OUT line and never edits the verified line` | Verified line unchanged; new REFUND-type line. |
| `R3 departure and finance totals count each allocation once and never the transaction amount` | Report income = Σ verified allocation lines. |
| `R4 move = reverse + new allocation atomically; failure of the new allocation (closed target) leaves the old one ACTIVE` | 409, with no partial state. |
| `R5 refund from an allocation is capped at its amount and increments refundedAmount` | Over-refund 422; exact refund 200. |
| `R6 refund of unallocated money is capped at amount − allocated − already refunded` | Guarded; 409 on a race. |
| `R7 void is refused when any allocation line is VERIFIED; otherwise reverses all and keeps the refKey blocked` | 409, then 200; a later transaction with the same reference gives 409. |
| `R8 reason (≥10 chars) required for reverse/move/void` | 400. |

### Concurrency

| Test | Expected |
|---|---|
| `C1 (PG) 25 parallel allocations of 10% each on one transaction: exactly 10 succeed, 15 get 409, allocatedAmount = amount` | Σ ACTIVE allocations = amount; Payment and line counts = 10. |
| `C2 (PG) two staff allocate the last 50,000 at the same moment to different bookings` | One 201, one 409 with remaining 0; the losing booking's `amountPaid` unchanged. |
| `C3 (PG) parallel transaction creation with the same reference under different methods` | Exactly one 201. |
| `C4 (PG) verify racing reverse` | Exactly one wins; the end state is consistent with the winner (no VERIFIED line on a REVERSED allocation). |
| `C5 (PG) allocate racing void` | Either the allocation is reversed by the void, or the void is refused; never an ACTIVE allocation on a VOIDED transaction. |
| `C6 stale If-Match version gives 409 version_conflict with fresh state` | Body has the current `version` and `remaining`. |

### Compatibility and migration

| Test | Expected |
|---|---|
| `K1 with the flag off, every new route returns 404 and the existing payment flows behave exactly as on sec-p1` | All existing P-1 and P-2 tests pass unchanged. |
| `K2 the existing single-booking recording still writes Payment.refKey and FinanceTransaction.refKey` | Unchanged. |
| `K3 the migration dry run proposes one transaction + one allocation per keyed payment and none for backfill (b)/(c)/(x) rows` | Counts match. |
| `K4 the migration apply (on a copy) is idempotent and aborts the batch on a unique conflict` | A re-run gives 0 new rows; a conflict rolls back the batch. |
| `K5 reconcile reports zero drift after A1–R7; injected drift is reported` | — |
| `K6 the full API suite stays green on SQLite and PostgreSQL` | 1,042 existing tests plus the new ones, 0 fail. |
