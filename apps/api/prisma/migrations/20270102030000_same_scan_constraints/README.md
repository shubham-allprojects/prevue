# Same-scan constraints

This migration adds SQLite triggers so a discovered element stays on the same scan as its route, evidence stays on the same scan as its finding, and a rerun or AI standard scan stays on the same application as the scan it points to.

Prisma does not reverse trigger changes. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
