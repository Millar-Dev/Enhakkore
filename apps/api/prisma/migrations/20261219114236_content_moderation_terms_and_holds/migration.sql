-- CreateTable
CREATE TABLE "ModerationTerm" (
    "id" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'BOTH',
    "matchType" TEXT NOT NULL DEFAULT 'WORD',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModerationTerm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModerationHold" (
    "id" TEXT NOT NULL,
    "surface" TEXT NOT NULL,
    "contextId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "matches" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "clientKey" TEXT,
    "publishedId" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "reason" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModerationHold_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModerationTerm_enabled_category_idx" ON "ModerationTerm"("enabled", "category");

-- CreateIndex
CREATE UNIQUE INDEX "ModerationTerm_normalized_category_key" ON "ModerationTerm"("normalized", "category");

-- CreateIndex
CREATE INDEX "ModerationHold_status_createdAt_idx" ON "ModerationHold"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ModerationHold_authorId_status_idx" ON "ModerationHold"("authorId", "status");

-- CreateIndex
CREATE INDEX "ModerationHold_surface_status_idx" ON "ModerationHold"("surface", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ModerationHold_authorId_clientKey_key" ON "ModerationHold"("authorId", "clientKey");
