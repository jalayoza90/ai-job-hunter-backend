-- CreateTable
CREATE TABLE "scheduled_tasks" (
    "name" TEXT NOT NULL,
    "due" TIMESTAMP(3) NOT NULL,
    "lease" TIMESTAMP(3),
    "owner" TEXT,
    "last" TIMESTAMP(3),
    "failures" INTEGER NOT NULL DEFAULT 0,
    "result" TEXT,

    CONSTRAINT "scheduled_tasks_pkey" PRIMARY KEY ("name")
);
