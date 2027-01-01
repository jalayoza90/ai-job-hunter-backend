-- CreateTable
CREATE TABLE "jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "eligibility" TEXT NOT NULL,
    "contact" TEXT,
    "posted" TIMESTAMP(3),
    "expires" TIMESTAMP(3),
    "fingerprint" TEXT NOT NULL,
    "ambiguous" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_syncs" (
    "id" TEXT NOT NULL,
    "attempted" TIMESTAMP(3) NOT NULL,
    "success" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "source_syncs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "jobs_userId_fingerprint_idx" ON "jobs"("userId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_userId_source_external_key" ON "jobs"("userId", "source", "external");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_userId_url_key" ON "jobs"("userId", "url");
