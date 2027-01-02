# Prevue API

NestJS REST API for Prevue.

```bash
pnpm --filter @prevue/api dev
```

The development server applies pending Prisma migrations, then listens on http://localhost:3101.

- Health: `GET /health`
- Metrics: `GET /metrics`
- OpenAPI: `GET /openapi.json`

## Endpoints

List endpoints always return `{ items, page, limit, total }`. If `page` or `limit` is omitted, the API uses page 1 and 10 items. `limit` cannot exceed 100.

| Method | Path                                      | Purpose                                                                                              |
| ------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                 | Application, database and storage health                                                             |
| GET    | `/metrics`                                | Request counts, error rates, durations, memory, database size, query time and latest backup time     |
| GET    | `/owner`                                  | Stored owner identity                                                                                |
| GET    | `/openapi.json`                           | OpenAPI document                                                                                     |
| POST   | `/applications`                           | Register a target. Body: `name`, `baseUrl`, optional `apiBaseUrl`                                    |
| GET    | `/applications`                           | Page of applications                                                                                 |
| POST   | `/scans`                                  | Start a scan. Body: `applicationId` and optional `mode`, scan limits, or `openApiUrl`. Prevue launches each supported browser and scans with every browser that starts. |
| GET    | `/scans`                                  | Page of visible scans. Optional `applicationId`                                                      |
| GET    | `/scans/recycle-bin`                      | Page of recycled scans                                                                               |
| GET    | `/scans/recycle-bin/count`                | Recycle-bin total and version                                                                        |
| GET    | `/scans/:id`                              | Scan detail. `view=status` returns a summary. Full view pages `routes`, `elements` and `testResults` |
| POST   | `/scans/:id/pause`                        | Pause a running scan                                                                                 |
| POST   | `/scans/:id/resume`                       | Resume a paused scan                                                                                 |
| POST   | `/scans/:id/cancel`                       | Cancel an active scan                                                                                |
| POST   | `/scans/:id/retry`                        | Retry a failed scan                                                                                  |
| POST   | `/scans/:id/restore`                      | Restore a recycled scan                                                                              |
| GET    | `/scans/:scanId/report`                   | Readiness report                                                                                     |
| GET    | `/scans/:scanId/report.json`              | JSON report download                                                                                 |
| GET    | `/scans/:scanId/report.html`              | HTML report download                                                                                 |
| GET    | `/scans/:scanId/report.pdf`               | PDF report download                                                                                  |
| GET    | `/findings`                               | Page of findings. Filters include `scanId`, `q`, `severity`, `status`, `module`                      |
| GET    | `/findings/filter-options`                | Filter values for `scanId`                                                                           |
| GET    | `/findings/:id`                           | Finding detail                                                                                       |
| GET    | `/findings/:id/evidence/:evidenceId/file` | Evidence file                                                                                        |

Validation failures return `400`. Missing records return `404`. Conflicting scan actions return `409`. Unexpected failures return `500` with `The request could not be completed.`

## Environment

Copy `.env.example` to `.env`. `PORT` must be an integer from 1 to 65535. `HOST` must be localhost, `127.0.0.1` or `::1`. Local database and evidence files stay inside `PREVUE_DATA_DIR`. Public mode may use an absolute data folder outside the repository.

`IS_LOCAL=true` enables AI Advanced Scan. Any other value, including unset, disables it. `GET /owner` returns that choice as `aiScanEnabled`. Public mode also disables AI scans.

## Migrations

From `apps/api`:

```bash
pnpm prisma:generate
pnpm exec prisma migrate deploy
```

API start commands run `scripts/migrate-safe.ts` first. When a database already exists and migrations are pending, Prevue creates and verifies a backup, then migrates. If that migration fails, the verified backup is restored and the failed data folder is kept.

Take a backup before migrating. The migration `20270101170000_drop_finding_analysis` drops the unused `FindingAnalysis` table. The migration `20270102010000_database_integrity` rebuilds tables to add CHECK constraints, the `Scan.standardScanId` foreign key, required discovered-element routes, integer AI costs, a stored `historyAt` sort column, and finding search indexes. Prisma does not reverse those changes. The following migration `20270102020000_history_sort_index` adds the covering index used by scan history order. `20270102030000_same_scan_constraints` adds triggers that keep related rows on the same scan and application. `20270102140000_scan_submission` stores public scan quotas. `20270102150000_rate_limit_bucket` stores public API rate-limit windows. `20270102183000_scan_submission_integrity` adds quota CHECK constraints and a `createdAt` index. `20270102190000_test_result_browser` stores one test result per browser. To recover, restore a backup taken before the migration. After restore, switch `PREVUE_DATA_DIR` and `DATABASE_URL` to the restored copy as printed by the restore command.

## Backup and restore

A backup fails when the database lists an evidence file that is missing on disk.

From the repository root, with no scan queued or running:

```bash
pnpm run backup
pnpm run restore --from "path-to-backup-folder"
```

Restore writes a new folder under `restored-data` and never replaces `data`. Periodically restore a backup, confirm the printed scan and evidence counts, then discard that copy. A backup that has never been restored is not a verified recovery.

To replace live data in place, stop the API and run `pnpm --filter @prevue/api recover --from "<verified backup>"`. Recovery refuses to run while the API lock is held. The previous data folder is moved aside and kept. Use `restore` when you want a separate copy, and `recover` only when live data must be replaced.

Local start takes a verified backup only when migrations are pending. The public deployment timer also runs the same encrypted backup once a day. The recovery point is the last successful backup. The recovery time is the time to restore that backup and point Prevue at the restored folder. Prevue never deletes backup folders. Remove old backups yourself when you no longer need them. New backups are encrypted with AES-256-GCM using `PREVUE_BACKUP_KEY` or `~/.prevue-backup-key`. Keep that key separately from the backups. Older unencrypted backups still restore. Encrypt or replace those leftover folders before relying on them. Keep backups on a private disk.

## Retention

Visible scan history keeps the newest 30 completed, cancelled, or failed scans by default. Older finished scans move to the recycle bin for 7 days, then Prevue deletes the scan rows and evidence files. Active scans are never recycled. Change the limits with `SCAN_RETENTION_LIMIT`, `SCAN_RECYCLE_BIN_DAYS` and `SCAN_CLEANUP_INTERVAL_MS`.

## Tests

```bash
pnpm --filter @prevue/api test
pnpm --filter @prevue/api test:e2e
pnpm audit
```

Unit tests do not need Playwright. End-to-end tests use an isolated database under `apps/api/.e2e-data` and Chromium.
