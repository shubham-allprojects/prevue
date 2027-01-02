# Scan submission integrity

This migration adds CHECK constraints so `ScanSubmission.clientIp` cannot be empty, and an index on `createdAt` for quota pruning. Existing quota rows are copied unchanged.

Prisma does not reverse this table rebuild. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
