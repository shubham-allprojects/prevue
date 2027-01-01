# Database integrity

This migration adds SQLite CHECK constraints, the missing `Scan.standardScanId` foreign key, a stored `historyAt` sort column, integer AI cost storage, required discovered-element routes, null-safe discovered-element uniqueness, and FTS tables for finding search. Rows in `DiscoveredElement` with a null `routeId` are removed because those elements cannot be tied to a page.

Prisma does not reverse every step. Recover by restoring a backup taken before this migration, then pointing Prevue at the restored data directory.
