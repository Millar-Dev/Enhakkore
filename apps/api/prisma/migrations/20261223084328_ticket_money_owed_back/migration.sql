-- Ticket money owed back (repair 2, part B). Only adds: new columns are empty on
-- every existing row, no row is rewritten, and the one column that changes
-- ("RefundDue"."bookingId") only stops being required, so that a debt can
-- belong to a ticket purchase instead of a trip booking.

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT;

-- AlterTable
ALTER TABLE "EventRegistration" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledById" TEXT,
ADD COLUMN     "currentValue" INTEGER,
ADD COLUMN     "validQuantity" INTEGER;

-- AlterTable
ALTER TABLE "RefundDue" ADD COLUMN     "registrationId" TEXT,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "RefundDueEntry" ADD COLUMN     "adjustmentId" TEXT;

-- CreateTable
CREATE TABLE "RegistrationAdjustment" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "quantityBefore" INTEGER NOT NULL,
    "quantityAfter" INTEGER NOT NULL,
    "valueBefore" INTEGER NOT NULL,
    "valueAfter" INTEGER NOT NULL,
    "amountOwed" INTEGER NOT NULL DEFAULT 0,
    "amountUsed" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "reopensId" TEXT,
    "agreedHow" TEXT,
    "agreedOn" TIMESTAMP(3),
    "agreementNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegistrationAdjustment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceReview" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT,
    "registrationId" TEXT,
    "result" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "figures" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "openKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,

    CONSTRAINT "FinanceReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationAdjustment_reopensId_key" ON "RegistrationAdjustment"("reopensId");

-- CreateIndex
CREATE UNIQUE INDEX "RegistrationAdjustment_registrationId_sequence_key" ON "RegistrationAdjustment"("registrationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceReview_openKey_key" ON "FinanceReview"("openKey");

-- CreateIndex
CREATE INDEX "FinanceReview_bookingId_idx" ON "FinanceReview"("bookingId");

-- CreateIndex
CREATE INDEX "FinanceReview_registrationId_idx" ON "FinanceReview"("registrationId");

-- CreateIndex
CREATE INDEX "FinanceReview_status_idx" ON "FinanceReview"("status");

-- CreateIndex
CREATE INDEX "EventRegistration_userId_idx" ON "EventRegistration"("userId");

-- CreateIndex
CREATE INDEX "FinanceTransaction_registrationId_idx" ON "FinanceTransaction"("registrationId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundDue_registrationId_key" ON "RefundDue"("registrationId");

-- CreateIndex
CREATE INDEX "RefundDueEntry_adjustmentId_idx" ON "RefundDueEntry"("adjustmentId");

-- AddForeignKey
ALTER TABLE "RegistrationAdjustment" ADD CONSTRAINT "RegistrationAdjustment_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegistrationAdjustment" ADD CONSTRAINT "RegistrationAdjustment_reopensId_fkey" FOREIGN KEY ("reopensId") REFERENCES "RegistrationAdjustment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDue" ADD CONSTRAINT "RefundDue_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundDueEntry" ADD CONSTRAINT "RefundDueEntry_adjustmentId_fkey" FOREIGN KEY ("adjustmentId") REFERENCES "RegistrationAdjustment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceReview" ADD CONSTRAINT "FinanceReview_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceReview" ADD CONSTRAINT "FinanceReview_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "EventRegistration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Written by hand: rules Prisma cannot express.
-- A debt, and a check of an older record, belong to exactly one booking or ticket purchase.
ALTER TABLE "RefundDue" ADD CONSTRAINT "RefundDue_one_owner" CHECK (("bookingId" IS NULL) <> ("registrationId" IS NULL));
ALTER TABLE "FinanceReview" ADD CONSTRAINT "FinanceReview_one_owner" CHECK (("bookingId" IS NULL) <> ("registrationId" IS NULL));

-- What is still valid can never be more than what was bought, nor below zero.
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_valid_quantity" CHECK ("validQuantity" IS NULL OR ("validQuantity" >= 0 AND "validQuantity" <= "quantity"));
ALTER TABLE "EventRegistration" ADD CONSTRAINT "EventRegistration_current_value" CHECK ("currentValue" IS NULL OR ("currentValue" >= 0 AND "currentValue" <= "amountDue"));
