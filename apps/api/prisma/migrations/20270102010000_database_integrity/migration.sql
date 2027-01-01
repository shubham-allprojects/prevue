PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Scan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "targetApplicationId" TEXT NOT NULL,
    "parentScanId" TEXT,
    "standardScanId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "currentStage" TEXT,
    "progressPercent" INTEGER NOT NULL DEFAULT 0,
    "configSnapshot" TEXT NOT NULL,
    "failureReason" TEXT,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "deletedAt" DATETIME,
    "purgeAfter" DATETIME,
    "restoredAt" DATETIME,
    "historyAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Scan_status_check" CHECK ("status" IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')),
    CONSTRAINT "Scan_progressPercent_check" CHECK ("progressPercent" >= 0 AND "progressPercent" <= 100),
    CONSTRAINT "Scan_targetApplicationId_fkey" FOREIGN KEY ("targetApplicationId") REFERENCES "TargetApplication" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Scan_parentScanId_fkey" FOREIGN KEY ("parentScanId") REFERENCES "Scan" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Scan_standardScanId_fkey" FOREIGN KEY ("standardScanId") REFERENCES "Scan" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "new_Scan" (
    "id", "targetApplicationId", "parentScanId", "standardScanId", "status", "currentStage",
    "progressPercent", "configSnapshot", "failureReason", "startedAt", "finishedAt", "deletedAt",
    "purgeAfter", "restoredAt", "historyAt", "createdAt", "updatedAt"
)
SELECT
    "id", "targetApplicationId", "parentScanId", "standardScanId", "status", "currentStage",
    "progressPercent", "configSnapshot", "failureReason", "startedAt", "finishedAt", "deletedAt",
    "purgeAfter", "restoredAt", COALESCE("restoredAt", "createdAt"), "createdAt", "updatedAt"
FROM "Scan";

DROP TABLE "Scan";
ALTER TABLE "new_Scan" RENAME TO "Scan";

CREATE INDEX "Scan_targetApplicationId_createdAt_idx" ON "Scan"("targetApplicationId", "createdAt");
CREATE INDEX "Scan_status_idx" ON "Scan"("status");
CREATE INDEX "Scan_parentScanId_idx" ON "Scan"("parentScanId");
CREATE INDEX "Scan_standardScanId_idx" ON "Scan"("standardScanId");
CREATE INDEX "Scan_deletedAt_idx" ON "Scan"("deletedAt");
CREATE INDEX "Scan_createdAt_idx" ON "Scan"("createdAt");
CREATE INDEX "Scan_purgeAfter_idx" ON "Scan"("purgeAfter");
CREATE INDEX "Scan_deletedAt_createdAt_idx" ON "Scan"("deletedAt", "createdAt");
CREATE INDEX "Scan_deletedAt_historyAt_idx" ON "Scan"("deletedAt", "historyAt");
CREATE INDEX "Scan_restoredAt_idx" ON "Scan"("restoredAt");

CREATE TRIGGER "Scan_historyAt_insert" AFTER INSERT ON "Scan"
BEGIN
    UPDATE "Scan"
    SET "historyAt" = COALESCE(NEW."restoredAt", NEW."createdAt")
    WHERE "id" = NEW."id"
      AND "historyAt" IS NOT COALESCE(NEW."restoredAt", NEW."createdAt");
END;

CREATE TRIGGER "Scan_historyAt_update" AFTER UPDATE OF "restoredAt", "createdAt" ON "Scan"
BEGIN
    UPDATE "Scan"
    SET "historyAt" = COALESCE(NEW."restoredAt", NEW."createdAt")
    WHERE "id" = NEW."id";
END;

CREATE TABLE "new_DiscoveredRoute" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "httpStatus" INTEGER,
    "title" TEXT,
    "discoverySource" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveredRoute_httpStatus_check" CHECK ("httpStatus" IS NULL OR ("httpStatus" >= 100 AND "httpStatus" <= 599)),
    CONSTRAINT "DiscoveredRoute_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_DiscoveredRoute" ("id", "scanId", "url", "httpStatus", "title", "discoverySource", "createdAt")
SELECT "id", "scanId", "url", "httpStatus", "title", "discoverySource", "createdAt" FROM "DiscoveredRoute";
DROP TABLE "DiscoveredRoute";
ALTER TABLE "new_DiscoveredRoute" RENAME TO "DiscoveredRoute";
CREATE INDEX "DiscoveredRoute_scanId_idx" ON "DiscoveredRoute"("scanId");
CREATE UNIQUE INDEX "DiscoveredRoute_scanId_url_key" ON "DiscoveredRoute"("scanId", "url");

CREATE VIRTUAL TABLE "RouteFts" USING fts5(
    "routeId" UNINDEXED,
    "scanId" UNINDEXED,
    "url",
    tokenize = 'trigram'
);

INSERT INTO "RouteFts" ("routeId", "scanId", "url")
SELECT "id", "scanId", "url" FROM "DiscoveredRoute";

CREATE TRIGGER "RouteFts_insert" AFTER INSERT ON "DiscoveredRoute"
BEGIN
    INSERT INTO "RouteFts" ("routeId", "scanId", "url")
    VALUES (NEW."id", NEW."scanId", NEW."url");
END;

CREATE TRIGGER "RouteFts_update" AFTER UPDATE OF "url", "scanId" ON "DiscoveredRoute"
BEGIN
    DELETE FROM "RouteFts" WHERE "routeId" = OLD."id";
    INSERT INTO "RouteFts" ("routeId", "scanId", "url")
    VALUES (NEW."id", NEW."scanId", NEW."url");
END;

CREATE TRIGGER "RouteFts_delete" AFTER DELETE ON "DiscoveredRoute"
BEGIN
    DELETE FROM "RouteFts" WHERE "routeId" = OLD."id";
END;

DELETE FROM "DiscoveredElement" WHERE "routeId" IS NULL;

CREATE TABLE "new_DiscoveredElement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "role" TEXT,
    "name" TEXT,
    "selectorHint" TEXT,
    "isInteractive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DiscoveredElement_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DiscoveredElement_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "DiscoveredRoute" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_DiscoveredElement" ("id", "scanId", "routeId", "role", "name", "selectorHint", "isInteractive", "createdAt")
SELECT "id", "scanId", "routeId", "role", "name", "selectorHint", "isInteractive", "createdAt" FROM "DiscoveredElement";
DROP TABLE "DiscoveredElement";
ALTER TABLE "new_DiscoveredElement" RENAME TO "DiscoveredElement";
CREATE INDEX "DiscoveredElement_scanId_idx" ON "DiscoveredElement"("scanId");
CREATE INDEX "DiscoveredElement_routeId_idx" ON "DiscoveredElement"("routeId");
CREATE UNIQUE INDEX "DiscoveredElement_scanId_routeId_role_selectorHint_key" ON "DiscoveredElement"("scanId", "routeId", "role", "selectorHint");
CREATE UNIQUE INDEX "DiscoveredElement_identity_key" ON "DiscoveredElement"("scanId", "routeId", IFNULL("role", ''), IFNULL("selectorHint", ''));

CREATE TABLE "new_TestResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TestResult_outcome_check" CHECK ("outcome" IN ('pass', 'fail', 'error', 'skipped', 'potential_issue', 'untested')),
    CONSTRAINT "TestResult_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_TestResult" ("id", "scanId", "checkId", "target", "outcome", "createdAt")
SELECT "id", "scanId", "checkId", "target", "outcome", "createdAt" FROM "TestResult";
DROP TABLE "TestResult";
ALTER TABLE "new_TestResult" RENAME TO "TestResult";
CREATE INDEX "TestResult_scanId_outcome_idx" ON "TestResult"("scanId", "outcome");
CREATE UNIQUE INDEX "TestResult_scanId_checkId_target_key" ON "TestResult"("scanId", "checkId", "target");

CREATE TABLE "new_Finding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "comparison" TEXT,
    "rootCause" TEXT,
    "evidenceNotes" TEXT,
    "assumptions" TEXT,
    "reproductionSteps" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Finding_classification_check" CHECK ("classification" IN ('confirmed_defect', 'potential_issue', 'untested_area')),
    CONSTRAINT "Finding_module_check" CHECK ("module" IN ('browser', 'api', 'cross_layer', 'accessibility', 'performance', 'security', 'ai')),
    CONSTRAINT "Finding_severity_check" CHECK ("severity" IN ('critical', 'high', 'medium', 'low', 'informational')),
    CONSTRAINT "Finding_status_check" CHECK ("status" IN ('open', 'resolved', 'reopened')),
    CONSTRAINT "Finding_comparison_check" CHECK ("comparison" IS NULL OR "comparison" IN ('introduced', 'persistent', 'resolved')),
    CONSTRAINT "Finding_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_Finding" (
    "id", "scanId", "fingerprint", "classification", "module", "severity", "title", "status",
    "comparison", "rootCause", "evidenceNotes", "assumptions", "reproductionSteps", "createdAt", "updatedAt"
)
SELECT
    "id", "scanId", "fingerprint", "classification", "module", "severity", "title", "status",
    "comparison", "rootCause", "evidenceNotes", "assumptions", "reproductionSteps", "createdAt", "updatedAt"
FROM "Finding";
DROP TABLE "Finding";
ALTER TABLE "new_Finding" RENAME TO "Finding";
CREATE INDEX "Finding_scanId_severity_idx" ON "Finding"("scanId", "severity");
CREATE INDEX "Finding_fingerprint_idx" ON "Finding"("fingerprint");
CREATE UNIQUE INDEX "Finding_scanId_fingerprint_key" ON "Finding"("scanId", "fingerprint");
CREATE INDEX "Finding_scanId_status_idx" ON "Finding"("scanId", "status");
CREATE INDEX "Finding_scanId_title_idx" ON "Finding"("scanId", "title");

CREATE TABLE "new_Evidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "findingId" TEXT,
    "type" TEXT NOT NULL,
    "relativePath" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "contentType" TEXT NOT NULL,
    "redacted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Evidence_type_check" CHECK ("type" IN ('screenshot', 'console', 'network', 'snapshot', 'api_exchange', 'correlation')),
    CONSTRAINT "Evidence_byteSize_check" CHECK ("byteSize" >= 0),
    CONSTRAINT "Evidence_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Evidence_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "new_Evidence" ("id", "scanId", "findingId", "type", "relativePath", "sha256", "byteSize", "contentType", "redacted", "createdAt")
SELECT "id", "scanId", "findingId", "type", "relativePath", "sha256", "byteSize", "contentType", "redacted", "createdAt" FROM "Evidence";
DROP TABLE "Evidence";
ALTER TABLE "new_Evidence" RENAME TO "Evidence";
CREATE INDEX "Evidence_scanId_idx" ON "Evidence"("scanId");
CREATE INDEX "Evidence_findingId_idx" ON "Evidence"("findingId");
CREATE UNIQUE INDEX "Evidence_scanId_relativePath_key" ON "Evidence"("scanId", "relativePath");

CREATE TABLE "new_Report" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Report_verdict_check" CHECK ("verdict" IN ('ready', 'ready_with_warnings', 'not_ready')),
    CONSTRAINT "Report_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_Report" ("id", "scanId", "verdict", "payload", "createdAt", "updatedAt")
SELECT "id", "scanId", "verdict", "payload", "createdAt", "updatedAt" FROM "Report";
DROP TABLE "Report";
ALTER TABLE "new_Report" RENAME TO "Report";
CREATE UNIQUE INDEX "Report_scanId_key" ON "Report"("scanId");

CREATE TABLE "new_AiScanUsage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" INTEGER NOT NULL DEFAULT 0,
    "callCount" INTEGER NOT NULL DEFAULT 0,
    "budgetUsd" INTEGER NOT NULL,
    "pagesExplored" INTEGER NOT NULL DEFAULT 0,
    "testsExecuted" INTEGER NOT NULL DEFAULT 0,
    "findingsDiscovered" INTEGER NOT NULL DEFAULT 0,
    "currentActivity" TEXT,
    "stoppedReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AiScanUsage_counts_check" CHECK (
        "inputTokens" >= 0 AND "outputTokens" >= 0 AND "estimatedCostUsd" >= 0 AND "callCount" >= 0
        AND "budgetUsd" >= 0 AND "pagesExplored" >= 0 AND "testsExecuted" >= 0 AND "findingsDiscovered" >= 0
    ),
    CONSTRAINT "AiScanUsage_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "new_AiScanUsage" (
    "id", "scanId", "model", "inputTokens", "outputTokens", "estimatedCostUsd", "callCount", "budgetUsd",
    "pagesExplored", "testsExecuted", "findingsDiscovered", "currentActivity", "stoppedReason", "createdAt", "updatedAt"
)
SELECT
    "id", "scanId", "model", "inputTokens", "outputTokens",
    CAST(ROUND("estimatedCostUsd" * 1000000) AS INTEGER),
    "callCount",
    CAST(ROUND("budgetUsd" * 1000000) AS INTEGER),
    "pagesExplored", "testsExecuted", "findingsDiscovered", "currentActivity", "stoppedReason", "createdAt", "updatedAt"
FROM "AiScanUsage";
DROP TABLE "AiScanUsage";
ALTER TABLE "new_AiScanUsage" RENAME TO "AiScanUsage";
CREATE UNIQUE INDEX "AiScanUsage_scanId_key" ON "AiScanUsage"("scanId");

CREATE VIRTUAL TABLE "FindingFts" USING fts5(
    "findingId" UNINDEXED,
    "scanId" UNINDEXED,
    "title",
    "fingerprint",
    tokenize = 'trigram'
);

INSERT INTO "FindingFts" ("findingId", "scanId", "title", "fingerprint")
SELECT "id", "scanId", "title", "fingerprint" FROM "Finding";

CREATE TRIGGER "FindingFts_insert" AFTER INSERT ON "Finding"
BEGIN
    INSERT INTO "FindingFts" ("findingId", "scanId", "title", "fingerprint")
    VALUES (NEW."id", NEW."scanId", NEW."title", NEW."fingerprint");
END;

CREATE TRIGGER "FindingFts_update" AFTER UPDATE OF "title", "fingerprint", "scanId" ON "Finding"
BEGIN
    DELETE FROM "FindingFts" WHERE "findingId" = OLD."id";
    INSERT INTO "FindingFts" ("findingId", "scanId", "title", "fingerprint")
    VALUES (NEW."id", NEW."scanId", NEW."title", NEW."fingerprint");
END;

CREATE TRIGGER "FindingFts_delete" AFTER DELETE ON "Finding"
BEGIN
    DELETE FROM "FindingFts" WHERE "findingId" = OLD."id";
END;

PRAGMA foreign_keys=ON;
