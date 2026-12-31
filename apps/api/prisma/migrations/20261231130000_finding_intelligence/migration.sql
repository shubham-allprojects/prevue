-- AlterTable
ALTER TABLE "Finding" ADD COLUMN "comparison" TEXT;
ALTER TABLE "Finding" ADD COLUMN "rootCause" TEXT;
ALTER TABLE "Finding" ADD COLUMN "evidenceNotes" TEXT;
ALTER TABLE "Finding" ADD COLUMN "assumptions" TEXT;
ALTER TABLE "Finding" ADD COLUMN "reproductionSteps" TEXT;

-- CreateIndex
CREATE INDEX "Finding_scanId_status_idx" ON "Finding"("scanId", "status");
