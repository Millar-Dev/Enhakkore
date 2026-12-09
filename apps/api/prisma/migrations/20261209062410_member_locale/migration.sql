-- AlterTable
ALTER TABLE "User" ADD COLUMN     "locale" TEXT;

-- AlterTable
ALTER TABLE "DeviceToken" ADD COLUMN     "appVersion" TEXT,
ADD COLUMN     "locale" TEXT;
