-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "joinMode" TEXT NOT NULL DEFAULT 'INSTANT';

-- AlterTable
ALTER TABLE "GamingGroup" ADD COLUMN     "joinMode" TEXT NOT NULL DEFAULT 'INSTANT';
