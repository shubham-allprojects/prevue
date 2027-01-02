# Rate-limit buckets

This migration adds `RateLimitBucket` so public API rate-limit counters survive an API restart. Existing scan, finding, and evidence rows are unchanged.

Prisma does not reverse every step. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
