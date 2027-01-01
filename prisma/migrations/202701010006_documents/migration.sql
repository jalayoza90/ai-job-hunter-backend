-- CreateTable
CREATE TABLE "generated_documents" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "profileVersion" INTEGER NOT NULL,
    "jobVersion" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_documents_pkey" PRIMARY KEY ("id")
);
