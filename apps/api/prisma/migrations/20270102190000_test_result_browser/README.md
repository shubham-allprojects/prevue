# Test result browser

This migration adds `TestResult.browser` so each browser keeps its own check results. Existing rows are recorded as Chromium.

Prisma does not reverse this table rebuild. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
