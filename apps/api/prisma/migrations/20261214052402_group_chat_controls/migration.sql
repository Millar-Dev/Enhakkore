-- AlterTable
ALTER TABLE "ConversationMember" ADD COLUMN     "bannedAt" TIMESTAMP(3),
ADD COLUMN     "bannedById" TEXT,
ADD COLUMN     "silencedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "chatAfterEnd" TEXT NOT NULL DEFAULT 'OPEN';

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "chatAccess" TEXT NOT NULL DEFAULT 'CONFIRMED',
ADD COLUMN     "chatAfterEnd" TEXT NOT NULL DEFAULT 'OPEN';
