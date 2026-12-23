-- AlterTable
ALTER TABLE "BookingTraveller" ADD COLUMN     "leftAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "FinanceTransaction" ADD COLUMN     "refundDueId" TEXT,
ADD COLUMN     "rejectReason" TEXT,
ADD COLUMN     "rejectedAt" TIMESTAMP(3),
ADD COLUMN     "rejectedById" TEXT;

-- CreateTable
CREATE TABLE "RefundDue" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amountDue" INTEGER NOT NULL DEFAULT 0,
    "amountRecorded" INTEGER NOT NULL DEFAULT 0,
    "amountVerified" INTEGER NOT NULL DEFAULT 0,
    "amountRetained" INTEGER NOT NULL DEFAULT 0,
    "dueBy" TIMESTAMP(3) NOT NULL,
    "rejectedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundDue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundDueEntry" (
    "id" TEXT NOT NULL,
    "refundDueId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT,
    "terms" TEXT,
    "status" TEXT NOT NULL DEFAULT 'APPLIED',
    "sourceKey" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "RefundDueEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefundDue_reference_key" ON "RefundDue"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "RefundDue_bookingId_key" ON "RefundDue"("bookingId");

-- CreateIndex
CREATE INDEX "RefundDue_resolvedAt_dueBy_idx" ON "RefundDue"("resolvedAt", "dueBy");

-- CreateIndex
CREATE UNIQUE INDEX "RefundDueEntry_sourceKey_key" ON "RefundDueEntry"("sourceKey");

-- CreateIndex
CREATE INDEX "RefundDueEntry_refundDueId_idx" ON "RefundDueEntry"("refundDueId");

-- CreateIndex
CREATE INDEX "RefundDueEntry_status_idx" ON "RefundDueEntry"("status");

-- CreateIndex
CREATE INDEX "FinanceTransaction_bookingId_idx" ON "FinanceTransaction"("bookingId");

-- CreateIndex
CREATE INDEX "FinanceTransaction_refundDueId_idx" ON "FinanceTransaction"("refundDueId");

-- AddForeignKey
ALTER TABLE "RefundDue" ADD CONSTRAINT "RefundDue_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDueEntry" ADD CONSTRAINT "RefundDueEntry_refundDueId_fkey" FOREIGN KEY ("refundDueId") REFERENCES "RefundDue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
