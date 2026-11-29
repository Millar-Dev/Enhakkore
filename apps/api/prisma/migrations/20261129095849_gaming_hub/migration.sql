-- AlterTable
ALTER TABLE "ConversationMember" ADD COLUMN     "leftAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "GamingGroup" ADD COLUMN     "city" TEXT,
ADD COLUMN     "countryId" TEXT,
ADD COLUMN     "foundedOn" TIMESTAMP(3),
ADD COLUMN     "gameGuildId" TEXT,
ADD COLUMN     "gameId" TEXT,
ADD COLUMN     "guildKey" TEXT,
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "modes" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "recruiting" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "verification" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "verifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "GamingGroupMember" ADD COLUMN     "activeGameKey" TEXT,
ADD COLUMN     "leftAt" TIMESTAMP(3),
ADD COLUMN     "permissions" TEXT NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "GameConfig" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "coverImage" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "supportsGuilds" BOOLEAN NOT NULL DEFAULT false,
    "modes" TEXT NOT NULL DEFAULT '[]',
    "playerIdLabel" TEXT NOT NULL DEFAULT 'Player ID',
    "playerIdRequired" BOOLEAN NOT NULL DEFAULT true,
    "guildIdLabel" TEXT NOT NULL DEFAULT 'Guild ID',
    "statFields" TEXT NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GamingProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "gameUsername" TEXT NOT NULL,
    "playerId" TEXT,
    "screenshotUrl" TEXT,
    "photoUrl" TEXT,
    "stats" TEXT NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GamingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildApplication" (
    "id" TEXT NOT NULL,
    "applicantId" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "guildName" TEXT NOT NULL,
    "gameGuildId" TEXT NOT NULL,
    "activeKey" TEXT,
    "applicantPlayerId" TEXT NOT NULL,
    "applicantUsername" TEXT,
    "applicantRole" TEXT NOT NULL,
    "countryId" TEXT,
    "city" TEXT,
    "modes" TEXT NOT NULL DEFAULT '[]',
    "foundedOn" TIMESTAMP(3),
    "logoUrl" TEXT,
    "evidence" TEXT NOT NULL DEFAULT '[]',
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "groupId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuildApplication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GamingMembershipEvent" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "byId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GamingMembershipEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameMatch" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "mode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "homeUserId" TEXT,
    "awayUserId" TEXT,
    "homeGuildId" TEXT,
    "awayGuildId" TEXT,
    "createdById" TEXT NOT NULL,
    "message" TEXT,
    "scheduledAt" TIMESTAMP(3),
    "proposedAt" TIMESTAMP(3),
    "proposedById" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "homePublishOk" BOOLEAN NOT NULL DEFAULT false,
    "awayPublishOk" BOOLEAN NOT NULL DEFAULT false,
    "streamUrl" TEXT,
    "homeScore" INTEGER,
    "awayScore" INTEGER,
    "resultStatus" TEXT NOT NULL DEFAULT 'NONE',
    "reportedById" TEXT,
    "reportedSide" TEXT,
    "confirmedById" TEXT,
    "evidence" TEXT NOT NULL DEFAULT '[]',
    "disputeNote" TEXT,
    "verifiedById" TEXT,
    "resultAt" TIMESTAMP(3),
    "conversationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameMatchRoster" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "GameMatchRoster_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GameConfig_categoryId_key" ON "GameConfig"("categoryId");

-- CreateIndex
CREATE INDEX "GamingProfile_gameId_idx" ON "GamingProfile"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "GamingProfile_userId_gameId_key" ON "GamingProfile"("userId", "gameId");

-- CreateIndex
CREATE UNIQUE INDEX "GuildApplication_activeKey_key" ON "GuildApplication"("activeKey");

-- CreateIndex
CREATE INDEX "GuildApplication_status_idx" ON "GuildApplication"("status");

-- CreateIndex
CREATE INDEX "GuildApplication_applicantId_idx" ON "GuildApplication"("applicantId");

-- CreateIndex
CREATE INDEX "GamingMembershipEvent_groupId_createdAt_idx" ON "GamingMembershipEvent"("groupId", "createdAt");

-- CreateIndex
CREATE INDEX "GamingMembershipEvent_userId_createdAt_idx" ON "GamingMembershipEvent"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatch_conversationId_key" ON "GameMatch"("conversationId");

-- CreateIndex
CREATE INDEX "GameMatch_kind_status_idx" ON "GameMatch"("kind", "status");

-- CreateIndex
CREATE INDEX "GameMatch_gameId_resultStatus_idx" ON "GameMatch"("gameId", "resultStatus");

-- CreateIndex
CREATE INDEX "GameMatch_homeUserId_idx" ON "GameMatch"("homeUserId");

-- CreateIndex
CREATE INDEX "GameMatch_awayUserId_idx" ON "GameMatch"("awayUserId");

-- CreateIndex
CREATE INDEX "GameMatch_homeGuildId_idx" ON "GameMatch"("homeGuildId");

-- CreateIndex
CREATE INDEX "GameMatch_awayGuildId_idx" ON "GameMatch"("awayGuildId");

-- CreateIndex
CREATE UNIQUE INDEX "GameMatchRoster_matchId_userId_key" ON "GameMatchRoster"("matchId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "GamingGroup_guildKey_key" ON "GamingGroup"("guildKey");

-- CreateIndex
CREATE INDEX "GamingGroup_gameId_verification_idx" ON "GamingGroup"("gameId", "verification");

-- CreateIndex
CREATE UNIQUE INDEX "GamingGroupMember_activeGameKey_key" ON "GamingGroupMember"("activeGameKey");

-- AddForeignKey
ALTER TABLE "GamingGroup" ADD CONSTRAINT "GamingGroup_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameConfig" ADD CONSTRAINT "GameConfig_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GamingProfile" ADD CONSTRAINT "GamingProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GamingProfile" ADD CONSTRAINT "GamingProfile_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuildApplication" ADD CONSTRAINT "GuildApplication_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GamingMembershipEvent" ADD CONSTRAINT "GamingMembershipEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "GamingGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatchRoster" ADD CONSTRAINT "GameMatchRoster_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
