-- CreateTable
CREATE TABLE "job_matches" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "profileVersion" INTEGER NOT NULL,
    "jobVersion" TIMESTAMP(3) NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "report" JSONB NOT NULL,
    "score" INTEGER NOT NULL,
    "eligible" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_matches_cacheKey_key" ON "job_matches"("cacheKey");
