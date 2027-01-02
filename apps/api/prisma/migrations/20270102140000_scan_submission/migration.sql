-- Public demo scan quotas survive process restarts and stay independent of scan deletion.
CREATE TABLE "ScanSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientIp" TEXT NOT NULL,
    "scanId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "ScanSubmission_clientIp_createdAt_idx" ON "ScanSubmission"("clientIp", "createdAt");
CREATE INDEX "ScanSubmission_scanId_idx" ON "ScanSubmission"("scanId");
