-- AlterTable
ALTER TABLE "Club" ADD COLUMN     "topRank" INTEGER;

-- CreateIndex
CREATE INDEX "Club_topRank_idx" ON "Club"("topRank");
