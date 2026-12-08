-- CreateTable
CREATE TABLE "NearbyPreference" (
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OFF',
    "invisible" BOOLEAN NOT NULL DEFAULT false,
    "autoDetect" BOOLEAN NOT NULL DEFAULT true,
    "radiusM" INTEGER NOT NULL DEFAULT 250,
    "notify" BOOLEAN NOT NULL DEFAULT true,
    "sharedInterestAlerts" BOOLEAN NOT NULL DEFAULT true,
    "showPhoto" BOOLEAN NOT NULL DEFAULT true,
    "showUsername" BOOLEAN NOT NULL DEFAULT true,
    "showInterests" BOOLEAN NOT NULL DEFAULT true,
    "consentVersion" TEXT,
    "consentAt" TIMESTAMP(3),
    "locationPermission" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NearbyPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "NearbyLocation" (
    "userId" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracyM" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NearbyLocation_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "NearbyMatch" (
    "id" TEXT NOT NULL,
    "userAId" TEXT NOT NULL,
    "userBId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEAR',
    "band" TEXT NOT NULL DEFAULT 'NEARBY',
    "enteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    "lastNotifiedAt" TIMESTAMP(3),
    "dismissedByA" TIMESTAMP(3),
    "dismissedByB" TIMESTAMP(3),

    CONSTRAINT "NearbyMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NearbyStat" (
    "day" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "NearbyStat_pkey" PRIMARY KEY ("day","key")
);

-- CreateIndex
CREATE INDEX "NearbyLocation_lat_lng_idx" ON "NearbyLocation"("lat", "lng");

-- CreateIndex
CREATE INDEX "NearbyLocation_expiresAt_idx" ON "NearbyLocation"("expiresAt");

-- CreateIndex
CREATE INDEX "NearbyMatch_userAId_status_idx" ON "NearbyMatch"("userAId", "status");

-- CreateIndex
CREATE INDEX "NearbyMatch_userBId_status_idx" ON "NearbyMatch"("userBId", "status");

-- CreateIndex
CREATE INDEX "NearbyMatch_status_lastSeenAt_idx" ON "NearbyMatch"("status", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "NearbyMatch_userAId_userBId_key" ON "NearbyMatch"("userAId", "userBId");

-- AddForeignKey
ALTER TABLE "NearbyPreference" ADD CONSTRAINT "NearbyPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NearbyLocation" ADD CONSTRAINT "NearbyLocation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
