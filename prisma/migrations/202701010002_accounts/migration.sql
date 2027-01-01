-- AlterTable
ALTER TABLE "users" ADD COLUMN     "profile" JSONB,
ADD COLUMN     "profileChanged" TIMESTAMP(3),
ADD COLUMN     "profileVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "recoveryHash" TEXT,
ADD COLUMN     "recoveryUntil" TIMESTAMP(3),
ADD COLUMN     "sessionHash" TEXT,
ADD COLUMN     "sessionUntil" TIMESTAMP(3),
ADD COLUMN     "singleton" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE UNIQUE INDEX "users_singleton_key" ON "users"("singleton");

-- CreateIndex
CREATE UNIQUE INDEX "users_sessionHash_key" ON "users"("sessionHash");
ALTER TABLE "users" ADD CONSTRAINT singleton_account CHECK ("singleton" = 1);
