-- AlterTable
ALTER TABLE "Place" ADD COLUMN     "imageCredit" TEXT,
ADD COLUMN     "osmRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Place_osmRef_key" ON "Place"("osmRef");
