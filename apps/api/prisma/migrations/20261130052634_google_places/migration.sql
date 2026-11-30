-- AlterTable
ALTER TABLE "Place" ADD COLUMN     "googleCheckedAt" TIMESTAMP(3),
ADD COLUMN     "googlePhotoCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "googlePlaceId" TEXT;
