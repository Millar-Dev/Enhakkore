-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "experienceSection" TEXT;

-- AlterTable
ALTER TABLE "Community" ADD COLUMN     "clubId" TEXT,
ADD COLUMN     "coverCredit" TEXT,
ADD COLUMN     "defaultKey" TEXT,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "region" TEXT,
ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'COUNTRY';

-- CreateTable
CREATE TABLE "CommunitySuggestion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "interest" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryId" TEXT,
    "reason" TEXT NOT NULL,
    "details" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "communityId" TEXT,
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunitySuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Club" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sportId" TEXT,
    "countryId" TEXT,
    "logoUrl" TEXT,
    "description" TEXT,
    "website" TEXT,
    "founded" INTEGER,
    "stadium" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Club_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "League" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "sportId" TEXT,
    "countryId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'DOMESTIC',
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "League_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClubLeague" (
    "id" TEXT NOT NULL,
    "clubId" TEXT NOT NULL,
    "leagueId" TEXT NOT NULL,

    CONSTRAINT "ClubLeague_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gathering" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "categoryId" TEXT,
    "hostId" TEXT NOT NULL,
    "countryId" TEXT,
    "cityId" TEXT,
    "area" TEXT,
    "address" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "capacity" INTEGER,
    "entryRequirements" TEXT,
    "ageRestriction" TEXT,
    "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
    "shareCode" TEXT NOT NULL,
    "photos" TEXT NOT NULL DEFAULT '[]',
    "coverIndex" INTEGER NOT NULL DEFAULT 0,
    "chatEnabled" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "moderationNote" TEXT,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Gathering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringRsvp" (
    "id" TEXT NOT NULL,
    "gatheringId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "notify" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GatheringRsvp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringUpdate" (
    "id" TEXT NOT NULL,
    "gatheringId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommunitySuggestion_status_createdAt_idx" ON "CommunitySuggestion"("status", "createdAt");

-- CreateIndex
CREATE INDEX "CommunitySuggestion_dedupeKey_idx" ON "CommunitySuggestion"("dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "Club_slug_key" ON "Club"("slug");

-- CreateIndex
CREATE INDEX "Club_status_idx" ON "Club"("status");

-- CreateIndex
CREATE UNIQUE INDEX "League_slug_key" ON "League"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "ClubLeague_clubId_leagueId_key" ON "ClubLeague"("clubId", "leagueId");

-- CreateIndex
CREATE UNIQUE INDEX "Gathering_slug_key" ON "Gathering"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Gathering_shareCode_key" ON "Gathering"("shareCode");

-- CreateIndex
CREATE INDEX "Gathering_status_startsAt_idx" ON "Gathering"("status", "startsAt");

-- CreateIndex
CREATE INDEX "Gathering_visibility_status_idx" ON "Gathering"("visibility", "status");

-- CreateIndex
CREATE INDEX "GatheringRsvp_gatheringId_status_idx" ON "GatheringRsvp"("gatheringId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringRsvp_gatheringId_userId_key" ON "GatheringRsvp"("gatheringId", "userId");

-- CreateIndex
CREATE INDEX "GatheringUpdate_gatheringId_createdAt_idx" ON "GatheringUpdate"("gatheringId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Community_defaultKey_key" ON "Community"("defaultKey");

-- CreateIndex
CREATE INDEX "Community_parentId_idx" ON "Community"("parentId");

-- CreateIndex
CREATE INDEX "Community_kind_status_idx" ON "Community"("kind", "status");

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Community" ADD CONSTRAINT "Community_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunitySuggestion" ADD CONSTRAINT "CommunitySuggestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunitySuggestion" ADD CONSTRAINT "CommunitySuggestion_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Club" ADD CONSTRAINT "Club_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "League" ADD CONSTRAINT "League_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubLeague" ADD CONSTRAINT "ClubLeague_clubId_fkey" FOREIGN KEY ("clubId") REFERENCES "Club"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubLeague" ADD CONSTRAINT "ClubLeague_leagueId_fkey" FOREIGN KEY ("leagueId") REFERENCES "League"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Gathering" ADD CONSTRAINT "Gathering_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringRsvp" ADD CONSTRAINT "GatheringRsvp_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "Gathering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringRsvp" ADD CONSTRAINT "GatheringRsvp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringUpdate" ADD CONSTRAINT "GatheringUpdate_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "Gathering"("id") ON DELETE CASCADE ON UPDATE CASCADE;
