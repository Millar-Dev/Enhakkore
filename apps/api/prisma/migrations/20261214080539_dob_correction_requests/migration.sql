-- AlterTable
ALTER TABLE "User" ADD COLUMN     "ageCategoryChangedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "DobCorrectionRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currentDob" TIMESTAMP(3) NOT NULL,
    "requestedDob" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DobCorrectionRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DobCorrectionRequest_userId_status_idx" ON "DobCorrectionRequest"("userId", "status");

-- CreateIndex
CREATE INDEX "DobCorrectionRequest_status_createdAt_idx" ON "DobCorrectionRequest"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "DobCorrectionRequest" ADD CONSTRAINT "DobCorrectionRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
