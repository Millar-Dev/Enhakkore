-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "clientId" TEXT;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "coverImage" TEXT,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "visible" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "ActivityParticipant" ADD COLUMN     "attendanceById" TEXT,
ADD COLUMN     "attendedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "subcategoryId" TEXT,
ADD COLUMN     "tags" TEXT NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "ActivityRecap" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "caption" TEXT NOT NULL DEFAULT '',
    "media" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "shareToCommunity" BOOLEAN NOT NULL DEFAULT true,
    "clientKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityRecap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecapReaction" (
    "id" TEXT NOT NULL,
    "recapId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecapReaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecapComment" (
    "id" TEXT NOT NULL,
    "recapId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecapComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityRecap_status_createdAt_idx" ON "ActivityRecap"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityRecap_activityId_createdAt_idx" ON "ActivityRecap"("activityId", "createdAt");

-- CreateIndex
CREATE INDEX "ActivityRecap_userId_createdAt_idx" ON "ActivityRecap"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityRecap_userId_clientKey_key" ON "ActivityRecap"("userId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "RecapReaction_recapId_userId_emoji_key" ON "RecapReaction"("recapId", "userId", "emoji");

-- CreateIndex
CREATE INDEX "RecapComment_recapId_createdAt_idx" ON "RecapComment"("recapId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_clientId_key" ON "Message"("conversationId", "clientId");

-- CreateIndex
CREATE INDEX "Category_parentId_idx" ON "Category"("parentId");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecap" ADD CONSTRAINT "ActivityRecap_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecap" ADD CONSTRAINT "ActivityRecap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecapReaction" ADD CONSTRAINT "RecapReaction_recapId_fkey" FOREIGN KEY ("recapId") REFERENCES "ActivityRecap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecapReaction" ADD CONSTRAINT "RecapReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecapComment" ADD CONSTRAINT "RecapComment_recapId_fkey" FOREIGN KEY ("recapId") REFERENCES "ActivityRecap"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecapComment" ADD CONSTRAINT "RecapComment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

