-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "restoredAt" DATETIME;

-- CreateIndex
CREATE INDEX "Scan_restoredAt_idx" ON "Scan"("restoredAt");
