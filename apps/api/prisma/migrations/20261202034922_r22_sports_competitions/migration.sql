-- CreateTable
CREATE TABLE "SportsCompetition" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sport" TEXT NOT NULL DEFAULT 'Football',
    "countryCode" TEXT,
    "region" TEXT,
    "summary" TEXT,
    "description" TEXT,
    "coverImage" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SportsCompetition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SportsCompetitionTeam" (
    "id" TEXT NOT NULL,
    "competitionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "logoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SportsCompetitionTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SportsCompetitionMatch" (
    "id" TEXT NOT NULL,
    "competitionId" TEXT NOT NULL,
    "homeTeamId" TEXT NOT NULL,
    "awayTeamId" TEXT NOT NULL,
    "round" TEXT,
    "kickoffAt" TIMESTAMP(3) NOT NULL,
    "venue" TEXT,
    "homeScore" INTEGER,
    "awayScore" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SportsCompetitionMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kickoffAt" TIMESTAMP(3) NOT NULL,
    "link" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SportsCompetition_slug_key" ON "SportsCompetition"("slug");

-- CreateIndex
CREATE INDEX "SportsCompetition_status_kind_idx" ON "SportsCompetition"("status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "SportsCompetitionTeam_competitionId_name_key" ON "SportsCompetitionTeam"("competitionId", "name");

-- CreateIndex
CREATE INDEX "SportsCompetitionMatch_competitionId_kickoffAt_idx" ON "SportsCompetitionMatch"("competitionId", "kickoffAt");

-- CreateIndex
CREATE INDEX "SportsCompetitionMatch_kickoffAt_idx" ON "SportsCompetitionMatch"("kickoffAt");

-- CreateIndex
CREATE INDEX "MatchReminder_sentAt_kickoffAt_idx" ON "MatchReminder"("sentAt", "kickoffAt");

-- CreateIndex
CREATE UNIQUE INDEX "MatchReminder_userId_source_matchId_key" ON "MatchReminder"("userId", "source", "matchId");

-- AddForeignKey
ALTER TABLE "SportsCompetitionTeam" ADD CONSTRAINT "SportsCompetitionTeam_competitionId_fkey" FOREIGN KEY ("competitionId") REFERENCES "SportsCompetition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SportsCompetitionMatch" ADD CONSTRAINT "SportsCompetitionMatch_competitionId_fkey" FOREIGN KEY ("competitionId") REFERENCES "SportsCompetition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SportsCompetitionMatch" ADD CONSTRAINT "SportsCompetitionMatch_homeTeamId_fkey" FOREIGN KEY ("homeTeamId") REFERENCES "SportsCompetitionTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SportsCompetitionMatch" ADD CONSTRAINT "SportsCompetitionMatch_awayTeamId_fkey" FOREIGN KEY ("awayTeamId") REFERENCES "SportsCompetitionTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
