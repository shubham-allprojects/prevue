-- AlterTable
ALTER TABLE "Scan" ADD COLUMN "currentStage" TEXT;
ALTER TABLE "Scan" ADD COLUMN "progressPercent" INTEGER NOT NULL DEFAULT 0;
