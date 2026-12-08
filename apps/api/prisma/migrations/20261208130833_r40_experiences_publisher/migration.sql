-- AlterTable
ALTER TABLE "Place" ADD COLUMN     "videos" TEXT NOT NULL DEFAULT '[]',
ADD COLUMN     "visitedAt" TIMESTAMP(3),
ADD COLUMN     "visitNotes" TEXT;

-- CreateTable
CREATE TABLE "PublishReceipt" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "href" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublishReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublishReceipt_key_key" ON "PublishReceipt"("key");
