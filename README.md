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

`pnpm dev`, `pnpm dev:api`, and `pnpm --filter @prevue/api dev` apply pending migrations before the API starts.

Independently:

```bash
pnpm dev:web
pnpm dev:api
```

- Web: http://localhost:3100
- API health: http://localhost:3101/health

Both only accept connections from this computer.

The web app reads `apps/web/.env`. `NEXT_PUBLIC_API_URL` is the API origin, default `http://localhost:3101`. It is not a secret. See `apps/web/README.md`.

AI Advanced Scan is enabled only when `IS_LOCAL=true` in `apps/api/.env`. The API then reports `aiScanEnabled: true` from `GET /owner`, and the web app follows that value. When `IS_LOCAL` is false or unset, the AI Advanced Scan card stays visible and disabled.

Prevue detects Chromium, Firefox, and WebKit by launching each browser. A scan then runs in every browser that started, and the scan page shows which browsers ran and why any browser was unavailable.

## Backup and restore

Prevue keeps its database and evidence in `data`. Back them up together when no scan is queued or running:

```bash
pnpm run backup
pnpm run backup --dest "D:/PrevueBackups"
```

Each run creates and verifies a new folder, and existing backups are never changed. The default destination is
`PrevueBackups` in your home folder. Set `PREVUE_BACKUP_DIR` in `apps/api/.env` to change it. New backups are
encrypted with AES-256-GCM. Set `PREVUE_BACKUP_KEY` in `apps/api/.env`, or keep `~/.prevue-backup-key`. Without
that key, encrypted backups cannot be restored. Store the key separately from the backup folders. Older
unencrypted backups still restore. Encrypt or replace those leftover folders before relying on them. Backups contain scan
evidence, so store them somewhere private.

```bash
pnpm run restore --from "D:/PrevueBackups/prevue-backup-<time>"
```

Restore verifies the backup and writes it to a new folder under `restored-data`. It never replaces `data`. The command
prints the two settings that switch Prevue to the restored copy.

Evidence folders without a matching scan are moved to `data/evidence-quarantine`. Prevue never deletes them, and
backups include them.

Prevue does not take automatic backups. The recovery point is the last successful backup. Restore time is the recovery time. Prevue never deletes backup folders. Remove old backups yourself when you no longer need them. Keep the backup key separately from the backup folders.

Periodically restore a backup with `pnpm run restore --from "<backup>"`, confirm the printed scan and evidence counts, then discard that restored copy. A backup that has never been restored is not a verified recovery.

Scan history keeps the newest 30 finished scans by default. Older finished scans stay in the recycle bin for 7 days, then Prevue deletes them with their evidence.

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm format:check
pnpm audit
```

GitHub Actions runs the web checks in `.github/workflows/web.yml` and the API checks in `.github/workflows/api.yml` on every push and pull request. Both workflows scan production dependencies with `pnpm audit --prod`. The API workflow runs lint, formatting, types, unit tests, the Nest build, and API end-to-end tests. The web workflow skips visual screenshot checks, because the saved images were taken on Windows.
