# Prevue API

NestJS REST API for Prevue.

```bash
pnpm --filter @prevue/api dev
```

The development server listens on http://localhost:3101.

- Health: `GET /health`
- Metrics: `GET /metrics`
- OpenAPI: `GET /openapi.json`

## Endpoints

List endpoints always return `{ items, page, limit, total }`. If `page` or `limit` is omitted, the API uses page 1 and 10 items. `limit` cannot exceed 100.

| Method | Path                                      | Purpose                                                                                              |
| ------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| GET    | `/health`                                 | Application, database and storage health                                                             |
| GET    | `/metrics`                                | Request counts, error rates, durations and memory                                                    |
| GET    | `/owner`                                  | Stored owner identity                                                                                |
| GET    | `/openapi.json`                           | OpenAPI document                                                                                     |
| POST   | `/applications`                           | Register a target. Body: `name`, `baseUrl`, optional `apiBaseUrl`                                    |
| GET    | `/applications`                           | Page of applications                                                                                 |
| POST   | `/scans`                                  | Start a scan. Body: `applicationId` and optional scan limits or `mode`                               |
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

Copy `.env.example` to `.env`. `PORT` must be an integer from 1 to 65535. `HOST` must be localhost, `127.0.0.1` or `::1`. Database and evidence files stay inside `PREVUE_DATA_DIR`.

## Migrations

From `apps/api`:

```bash
pnpm prisma:generate
pnpm exec prisma migrate deploy
```

Take a backup before migrating. The migration `20270101170000_drop_finding_analysis` drops the unused `FindingAnalysis` table. Prisma does not reverse that drop. To recover the dropped table, restore a backup taken before the migration. After restore, switch `PREVUE_DATA_DIR` and `DATABASE_URL` to the restored copy as printed by the restore command.

## Backup and restore

From the repository root, with no scan queued or running:

```bash
pnpm run backup
pnpm run restore --from "path-to-backup-folder"
```

Restore writes a new folder under `restored-data` and never replaces `data`.

## Tests

```bash
pnpm --filter @prevue/api test
pnpm --filter @prevue/api test:e2e
pnpm audit
```

Unit tests do not need Playwright. End-to-end tests use an isolated database under `apps/api/.e2e-data` and Chromium.
