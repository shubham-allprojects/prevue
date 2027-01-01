# Prevue

Modular monorepo with a Next.js frontend and a NestJS backend.

## Structure

- `apps/web` — Next.js frontend
- `apps/api` — NestJS REST API
- `packages` — reserved for shared code
- `docs` — project documentation

## Requirements

- Node.js 24.15 or newer
- pnpm 12 or newer

## Setup

```bash
pnpm install
```

## Run

On Windows, from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-prevue.ps1
```

That command prepares the local database, starts the API and web app, and opens the UI.

From the repository root:

```bash
pnpm dev
```

Independently:

```bash
pnpm dev:web
pnpm dev:api
```

- Web: http://localhost:3100
- API health: http://localhost:3101/health

Both only accept connections from this computer.

The web app reads `apps/web/.env`. `NEXT_PUBLIC_API_URL` is the API origin, default `http://localhost:3101`. It is not a secret. See `apps/web/README.md`.

## Backup and restore

Prevue keeps its database and evidence in `data`. Back them up together when no scan is queued or running:

```bash
pnpm run backup
pnpm run backup --dest "D:/PrevueBackups"
```

Each run creates and verifies a new folder, and existing backups are never changed. The default destination is
`PrevueBackups` in your home folder. Set `PREVUE_BACKUP_DIR` in `apps/api/.env` to change it. Backups contain scan
evidence, so store them somewhere private.

```bash
pnpm run restore --from "D:/PrevueBackups/prevue-backup-<time>"
```

Restore verifies the backup and writes it to a new folder under `restored-data`. It never replaces `data`. The command
prints the two settings that switch Prevue to the restored copy.

Evidence folders without a matching scan are moved to `data/evidence-quarantine`. Prevue never deletes them, and
backups include them.

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm audit
```

GitHub Actions runs the web checks in `.github/workflows/web.yml` and the API checks in `.github/workflows/api.yml` on every push and pull request. Both workflows scan production dependencies with `pnpm audit --prod`. The API workflow runs lint, formatting, types, unit tests, the Nest build, and API end-to-end tests. The web workflow skips visual screenshot checks, because the saved images were taken on Windows.
