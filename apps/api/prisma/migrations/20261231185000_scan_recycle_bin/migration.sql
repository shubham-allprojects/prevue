-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "Scan" ADD COLUMN "purgeAfter" DATETIME;

-- CreateIndex
CREATE INDEX "Scan_deletedAt_idx" ON "Scan"("deletedAt");
CREATE INDEX "Scan_createdAt_idx" ON "Scan"("createdAt");
CREATE INDEX "Scan_purgeAfter_idx" ON "Scan"("purgeAfter");
