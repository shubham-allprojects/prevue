-- Keep one result per browser so cross-browser scans do not overwrite each other.
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_TestResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "browser" TEXT NOT NULL DEFAULT 'chromium',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TestResult_outcome_check" CHECK ("outcome" IN ('pass', 'fail', 'error', 'skipped', 'potential_issue', 'untested')),
    CONSTRAINT "TestResult_browser_check" CHECK ("browser" IN ('chromium', 'firefox', 'webkit')),
    CONSTRAINT "TestResult_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_TestResult" ("id", "scanId", "checkId", "target", "outcome", "browser", "createdAt")
SELECT "id", "scanId", "checkId", "target", "outcome", 'chromium', "createdAt" FROM "TestResult";
DROP TABLE "TestResult";
ALTER TABLE "new_TestResult" RENAME TO "TestResult";
CREATE INDEX "TestResult_scanId_outcome_idx" ON "TestResult"("scanId", "outcome");
CREATE UNIQUE INDEX "TestResult_scanId_checkId_target_browser_key" ON "TestResult"("scanId", "checkId", "target", "browser");
PRAGMA foreign_keys=ON;
