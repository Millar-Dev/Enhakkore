-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "refKey" TEXT;

-- AlterTable
ALTER TABLE "FinanceTransaction" ADD COLUMN     "refKey" TEXT;

-- AlterTable
ALTER TABLE "PaymentReceipt" ADD COLUMN     "refNorm" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Payment_refKey_key" ON "Payment"("refKey");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceTransaction_refKey_key" ON "FinanceTransaction"("refKey");

-- CreateIndex
CREATE INDEX "PaymentReceipt_refNorm_idx" ON "PaymentReceipt"("refNorm");
