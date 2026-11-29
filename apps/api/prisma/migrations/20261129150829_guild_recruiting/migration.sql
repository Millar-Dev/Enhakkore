-- AlterTable
ALTER TABLE "GamingGroup" ADD COLUMN     "inviteCode" TEXT;

-- AlterTable
ALTER TABLE "GuildApplication" ADD COLUMN     "inviteUsernames" TEXT NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE UNIQUE INDEX "GamingGroup_inviteCode_key" ON "GamingGroup"("inviteCode");
