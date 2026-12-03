-- CreateTable
CREATE TABLE "PredictionPost" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "sport" TEXT NOT NULL DEFAULT 'football',
    "betpawaCode" TEXT,
    "sportybetCode" TEXT,
    "codesCheckedAt" TIMESTAMP(3),
    "codesValidity" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "stake" DOUBLE PRECISION,
    "totalOdds" DOUBLE PRECISION,
    "currency" TEXT,
    "validUntil" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "outcome" TEXT NOT NULL DEFAULT 'PENDING',
    "settledAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdByName" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PredictionPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionMatch" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'THESPORTSDB',
    "eventId" TEXT NOT NULL,
    "sport" TEXT NOT NULL DEFAULT 'football',
    "leagueId" TEXT,
    "leagueName" TEXT NOT NULL,
    "leagueLogo" TEXT,
    "round" TEXT,
    "season" TEXT,
    "homeId" TEXT,
    "homeName" TEXT NOT NULL,
    "homeLogo" TEXT,
    "awayId" TEXT,
    "awayName" TEXT NOT NULL,
    "awayLogo" TEXT,
    "kickoffAt" TIMESTAMP(3) NOT NULL,
    "venue" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NS',
    "homeScore" INTEGER,
    "awayScore" INTEGER,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PredictionMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionSelection" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "matchId" TEXT,
    "market" TEXT NOT NULL,
    "pick" TEXT NOT NULL DEFAULT 'CUSTOM',
    "line" DOUBLE PRECISION,
    "scope" TEXT NOT NULL DEFAULT 'MATCH',
    "playerId" TEXT,
    "playerName" TEXT,
    "label" TEXT NOT NULL,
    "odds" DOUBLE PRECISION,
    "bookmaker" TEXT,
    "oddsCheckedAt" TIMESTAMP(3),
    "analysis" TEXT,
    "imageUrl" TEXT,
    "matchText" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "proposedStatus" TEXT,
    "proposedValue" TEXT,
    "proposedSource" TEXT,
    "proposedAt" TIMESTAMP(3),
    "settledById" TEXT,
    "settledByName" TEXT,
    "settledAt" TIMESTAMP(3),
    "evidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PredictionSelection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionSettlement" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "selectionId" TEXT,
    "kind" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "state" TEXT,
    "actorId" TEXT,
    "actorName" TEXT,
    "evidence" TEXT,
    "source" TEXT,
    "reviewedById" TEXT,
    "reviewedName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionOdds" (
    "id" TEXT NOT NULL,
    "selectionId" TEXT NOT NULL,
    "odds" DOUBLE PRECISION NOT NULL,
    "bookmaker" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionOdds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PredictionView" (
    "id" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "contentKind" TEXT NOT NULL,
    "visitor" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 1,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PredictionPost_kind_status_publishedAt_idx" ON "PredictionPost"("kind", "status", "publishedAt");

-- CreateIndex
CREATE INDEX "PredictionPost_status_outcome_idx" ON "PredictionPost"("status", "outcome");

-- CreateIndex
CREATE INDEX "PredictionMatch_kickoffAt_idx" ON "PredictionMatch"("kickoffAt");

-- CreateIndex
CREATE UNIQUE INDEX "PredictionMatch_source_eventId_key" ON "PredictionMatch"("source", "eventId");

-- CreateIndex
CREATE INDEX "PredictionSelection_postId_sortOrder_idx" ON "PredictionSelection"("postId", "sortOrder");

-- CreateIndex
CREATE INDEX "PredictionSelection_matchId_idx" ON "PredictionSelection"("matchId");

-- CreateIndex
CREATE INDEX "PredictionSelection_status_proposedStatus_idx" ON "PredictionSelection"("status", "proposedStatus");

-- CreateIndex
CREATE INDEX "PredictionSettlement_postId_createdAt_idx" ON "PredictionSettlement"("postId", "createdAt");

-- CreateIndex
CREATE INDEX "PredictionSettlement_selectionId_createdAt_idx" ON "PredictionSettlement"("selectionId", "createdAt");

-- CreateIndex
CREATE INDEX "PredictionSettlement_kind_state_idx" ON "PredictionSettlement"("kind", "state");

-- CreateIndex
CREATE INDEX "PredictionOdds_selectionId_createdAt_idx" ON "PredictionOdds"("selectionId", "createdAt");

-- CreateIndex
CREATE INDEX "PredictionView_day_idx" ON "PredictionView"("day");

-- CreateIndex
CREATE INDEX "PredictionView_subjectType_subjectId_idx" ON "PredictionView"("subjectType", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "PredictionView_subjectType_subjectId_visitor_day_key" ON "PredictionView"("subjectType", "subjectId", "visitor", "day");

-- AddForeignKey
ALTER TABLE "PredictionSelection" ADD CONSTRAINT "PredictionSelection_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PredictionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionSelection" ADD CONSTRAINT "PredictionSelection_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "PredictionMatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionSettlement" ADD CONSTRAINT "PredictionSettlement_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PredictionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionSettlement" ADD CONSTRAINT "PredictionSettlement_selectionId_fkey" FOREIGN KEY ("selectionId") REFERENCES "PredictionSelection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PredictionOdds" ADD CONSTRAINT "PredictionOdds_selectionId_fkey" FOREIGN KEY ("selectionId") REFERENCES "PredictionSelection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
