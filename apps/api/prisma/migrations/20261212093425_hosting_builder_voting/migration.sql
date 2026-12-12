-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "builderFields" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "hostable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "requiresReview" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "attendeesVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "builderKey" TEXT,
ADD COLUMN     "coHostIds" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "details" TEXT NOT NULL DEFAULT '{}',
ADD COLUMN     "hostType" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
ADD COLUMN     "minParticipants" INTEGER,
ADD COLUMN     "privateLocation" TEXT,
ADD COLUMN     "region" TEXT,
ADD COLUMN     "venue" TEXT,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'PUBLIC';

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "attendeesVisible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "builderKey" TEXT,
ADD COLUMN     "coHostIds" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "details" TEXT NOT NULL DEFAULT '{}',
ADD COLUMN     "joinMode" TEXT NOT NULL DEFAULT 'INSTANT',
ADD COLUMN     "privateLocation" TEXT,
ADD COLUMN     "region" TEXT,
ADD COLUMN     "registrationDeadline" TIMESTAMP(3),
ADD COLUMN     "reviewNotes" TEXT,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'PUBLIC';

-- CreateTable
CREATE TABLE "HostDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "optionKey" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "data" TEXT NOT NULL DEFAULT '{}',
    "publishedType" TEXT,
    "publishedId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VotingCampaign" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "description" TEXT NOT NULL,
    "rules" TEXT NOT NULL,
    "coverImage" TEXT,
    "organiserName" TEXT NOT NULL,
    "countryId" TEXT,
    "category" TEXT NOT NULL DEFAULT 'Awards',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "opensAt" TIMESTAMP(3) NOT NULL,
    "closesAt" TIMESTAMP(3) NOT NULL,
    "voteRule" TEXT NOT NULL DEFAULT 'ONE_PER_ACCOUNT',
    "allowance" INTEGER NOT NULL DEFAULT 1,
    "allowanceDaily" BOOLEAN NOT NULL DEFAULT false,
    "eligibleCountryId" TEXT,
    "minAge" INTEGER,
    "resultsVisibility" TEXT NOT NULL DEFAULT 'AFTER_VERIFICATION',
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "resultsPublishedAt" TIMESTAMP(3),
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VotingCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VotingCandidate" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "photo" TEXT,
    "bio" TEXT,
    "category" TEXT,
    "details" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VotingCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Vote" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "slotKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COUNTED',
    "voidReason" TEXT,
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "ipHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Vote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VotingAudit" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VotingAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "HostDraft_userId_updatedAt_idx" ON "HostDraft"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VotingCampaign_slug_key" ON "VotingCampaign"("slug");

-- CreateIndex
CREATE INDEX "VotingCampaign_status_closesAt_idx" ON "VotingCampaign"("status", "closesAt");

-- CreateIndex
CREATE INDEX "VotingCandidate_campaignId_status_idx" ON "VotingCandidate"("campaignId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VotingCandidate_campaignId_number_key" ON "VotingCandidate"("campaignId", "number");

-- CreateIndex
CREATE INDEX "Vote_campaignId_candidateId_status_idx" ON "Vote"("campaignId", "candidateId", "status");

-- CreateIndex
CREATE INDEX "Vote_campaignId_userId_idx" ON "Vote"("campaignId", "userId");

-- CreateIndex
CREATE INDEX "Vote_campaignId_ipHash_idx" ON "Vote"("campaignId", "ipHash");

-- CreateIndex
CREATE UNIQUE INDEX "Vote_campaignId_slotKey_key" ON "Vote"("campaignId", "slotKey");

-- CreateIndex
CREATE INDEX "VotingAudit_campaignId_createdAt_idx" ON "VotingAudit"("campaignId", "createdAt");

-- AddForeignKey
ALTER TABLE "HostDraft" ADD CONSTRAINT "HostDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VotingCampaign" ADD CONSTRAINT "VotingCampaign_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VotingCandidate" ADD CONSTRAINT "VotingCandidate_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "VotingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vote" ADD CONSTRAINT "Vote_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "VotingCampaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Vote" ADD CONSTRAINT "Vote_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "VotingCandidate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VotingAudit" ADD CONSTRAINT "VotingAudit_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "VotingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
