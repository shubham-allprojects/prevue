-- DropIndex
DROP INDEX "Scan_deletedAt_historyAt_idx";

-- CreateIndex
CREATE INDEX "Scan_deletedAt_historyAt_createdAt_id_idx" ON "Scan"("deletedAt", "historyAt", "createdAt", "id");
