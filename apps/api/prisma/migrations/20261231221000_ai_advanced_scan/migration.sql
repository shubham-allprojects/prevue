-- CreateTable
CREATE TABLE "AiScanUsage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" REAL NOT NULL DEFAULT 0,
    "callCount" INTEGER NOT NULL DEFAULT 0,
    "budgetUsd" REAL NOT NULL,
    "pagesExplored" INTEGER NOT NULL DEFAULT 0,
    "testsExecuted" INTEGER NOT NULL DEFAULT 0,
    "findingsDiscovered" INTEGER NOT NULL DEFAULT 0,
    "currentActivity" TEXT,
    "stoppedReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AiScanUsage_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AiScanUsage_scanId_key" ON "AiScanUsage"("scanId");
