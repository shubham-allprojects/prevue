-- Keep public scan quota rows usable and make createdAt pruning indexable.
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ScanSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientIp" TEXT NOT NULL,
    "scanId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScanSubmission_clientIp_check" CHECK (length(trim("clientIp")) > 0),
    CONSTRAINT "ScanSubmission_scanId_check" CHECK ("scanId" IS NULL OR length(trim("scanId")) > 0)
);
INSERT INTO "new_ScanSubmission" ("id", "clientIp", "scanId", "createdAt")
SELECT "id", "clientIp", "scanId", "createdAt" FROM "ScanSubmission";
DROP TABLE "ScanSubmission";
ALTER TABLE "new_ScanSubmission" RENAME TO "ScanSubmission";
CREATE INDEX "ScanSubmission_clientIp_createdAt_idx" ON "ScanSubmission"("clientIp", "createdAt");
CREATE INDEX "ScanSubmission_scanId_idx" ON "ScanSubmission"("scanId");
CREATE INDEX "ScanSubmission_createdAt_idx" ON "ScanSubmission"("createdAt");
PRAGMA foreign_keys=ON;
