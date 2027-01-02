# Scan submissions

This migration adds `ScanSubmission` so public demo scan quotas survive an API restart and stay independent of scan deletion. Existing scan, finding, and evidence rows are unchanged.

Prisma does not reverse this table. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
