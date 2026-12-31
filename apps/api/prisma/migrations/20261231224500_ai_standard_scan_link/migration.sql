-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "standardScanId" TEXT;

-- CreateIndex
CREATE INDEX "Scan_standardScanId_idx" ON "Scan"("standardScanId");
