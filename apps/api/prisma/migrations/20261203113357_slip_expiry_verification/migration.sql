-- AlterTable
ALTER TABLE "PredictionPost" ADD COLUMN     "awaitingSince" TIMESTAMP(3),
ADD COLUMN     "expiryTimeZone" TEXT,
ADD COLUMN     "reminderMinutes" INTEGER,
ADD COLUMN     "reminderSentAt" TIMESTAMP(3),
ADD COLUMN     "settlementNote" TEXT,
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedById" TEXT,
ADD COLUMN     "verifiedByName" TEXT,
ADD COLUMN     "voidRule" TEXT;

-- CreateIndex
CREATE INDEX "PredictionPost_kind_status_validUntil_idx" ON "PredictionPost"("kind", "status", "validUntil");

-- Slips settled before this change were settled by the team: keep them in History.
UPDATE "PredictionPost" SET "verifiedAt" = COALESCE("settledAt", "updatedAt") WHERE "kind" = 'SLIP' AND "outcome" IN ('WON', 'LOST', 'VOID');
