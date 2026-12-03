-- CreateTable
CREATE TABLE "PredictionAudience" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "visitor" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT,
    "bookmaker" TEXT NOT NULL DEFAULT '',
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PredictionAudience_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PredictionAudience_postId_action_lastAt_idx" ON "PredictionAudience"("postId", "action", "lastAt");

-- CreateIndex
CREATE UNIQUE INDEX "PredictionAudience_postId_action_visitor_bookmaker_key" ON "PredictionAudience"("postId", "action", "visitor", "bookmaker");

-- AddForeignKey
ALTER TABLE "PredictionAudience" ADD CONSTRAINT "PredictionAudience_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PredictionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
