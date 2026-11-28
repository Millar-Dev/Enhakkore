-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "pausedFrom" TEXT,
ADD COLUMN     "repeatDays" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "repeatEvery" TEXT,
ADD COLUMN     "repeatUntil" TIMESTAMP(3),
ADD COLUMN     "scheduleType" TEXT NOT NULL DEFAULT 'ONE_TIME';

-- AlterTable
ALTER TABLE "Enquiry" ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decidedById" TEXT,
ADD COLUMN     "decisionReason" TEXT;

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "type" TEXT NOT NULL DEFAULT 'ANNOUNCEMENT',
    "audience" TEXT NOT NULL DEFAULT '{"kind":"ALL"}',
    "audienceLabel" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Announcement_createdAt_idx" ON "Announcement"("createdAt");
