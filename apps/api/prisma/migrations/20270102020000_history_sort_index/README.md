# History sort index

Scan history is ordered by `historyAt`, then `createdAt`, then `id`. This index lets SQLite return that order without a temporary sort.

Prisma can reverse this index change. A backup is still the recovery path if the live database needs to return to the previous schema.
