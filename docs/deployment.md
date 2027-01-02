# Public deployment preparation

This document describes how to run Prevue as a public HTTPS demo on an Oracle Cloud Ubuntu VM. It does not deploy anything by itself.

## What the public demo does

- Visitors open the HTTPS URL, enter a website URL, and start a Standard Scan.
- There is no login, registration, or demo password.
- AI Advanced Scan stays visible, but the button is disabled and the API rejects AI scan requests unless `IS_LOCAL=true`. The web app follows `GET /owner` `aiScanEnabled`.
- The API listens only on `127.0.0.1:3101`. Caddy exposes HTTPS on ports 80 and 443, sends pages to Next.js, and sends `/backend/*` to the API.

## Public limits

| Restriction              | Limit                  |
| ------------------------ | ---------------------- |
| Scans per IP             | 5 per rolling 24 hours |
| Globally active scans    | 1                      |
| Queued scans per IP      | 1                      |
| Scan submission cooldown | 60 seconds             |
| Maximum scan duration    | 5 minutes              |
| Maximum pages per scan   | 20                     |
| Read requests            | 120 per IP per minute  |
| Write requests           | 30 per IP per minute   |

Scan quotas and general API rate-limit counters are stored in SQLite and survive restarts.

Client IP comes from `X-Forwarded-For` only when the TCP peer is a trusted proxy (`PREVUE_TRUSTED_PROXY`, default loopback).

## Server layout

- Application releases: `/opt/prevue/releases/<sha>` and `/opt/prevue/current`
- Persistent data: `/var/lib/prevue` (database, evidence, reports)
- Backups: `/var/backups/prevue`
- Environment files: `/etc/prevue/api.env` and `/etc/prevue/web.env`

Production starts with a fresh database. Do not copy a local `data` folder, scan history, or evidence onto the server.

## First-time server setup

1. Install Node.js 24, pnpm 12, Caddy, and Playwright Chromium dependencies.
2. Create a `prevue` user and the directories above.
3. Copy `deploy/api.env.example` and `deploy/web.env.example` to `/etc/prevue/` and replace the example hostname.
4. Set `PREVUE_BACKUP_KEY` in `/etc/prevue/api.env`. Keep `IS_LOCAL=false`, `NODE_ENV=production`, and `PREVUE_PUBLIC=1`.
5. Install the systemd units and timer from `deploy/`.
6. Copy `deploy/deploy.sh` to `/opt/prevue/bin/deploy.sh` and make it executable.
7. Point DNS at the VM, then copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile` with the real hostname.
8. Start `prevue-api`, `prevue-web`, `prevue-backup.timer`, and Caddy.
9. Build the web app with `/etc/prevue/web.env` loaded so `NEXT_PUBLIC_PREVUE_PUBLIC=1` is included in the browser bundle.

Caddy obtains Let's Encrypt certificates only after a real domain and server exist. A hostname site also redirects HTTP to HTTPS. The API refuses to start in public mode unless production env, HTTPS origin, external data and backup folders, backup key, and trusted proxy are set. Deploy installs Playwright Chromium, Firefox, and WebKit into `/opt/prevue/ms-playwright`.

## Backup and restore

The daily timer runs the existing encrypted backup command. Each backup writes a new folder and never overwrites an earlier backup.

Periodically restore a backup into a separate folder, confirm the scan and evidence counts, then discard that copy. Restore never replaces live data:

```bash
pnpm run restore --from "/var/backups/prevue/prevue-backup-<stamp>"
```

The command verifies the backup, writes a new folder, and leaves `/var/lib/prevue` unchanged. To use the restored copy, stop Prevue, point `PREVUE_DATA_DIR` and `DATABASE_URL` at the restored folder, then start Prevue again.

A backup fails if the database lists an evidence file that is not on disk. Restore also refuses that incomplete backup.

## Deploy recovery

`deploy/deploy.sh` stops the API, creates and verifies an encrypted backup in `/var/backups/prevue`, then runs migrations. If the backup fails, production data is left unchanged and the previous services are started again.

If a migration or health check fails, the script moves the current `/var/lib/prevue` folder aside, restores the verified pre-migration backup into `/var/lib/prevue`, and rolls `/opt/prevue/current` back to the previous release. The failed data folder is kept for inspection and is not deleted. The same data recovery can be run with:

```bash
pnpm --filter @prevue/api recover --from "/var/backups/prevue/prevue-backup-<stamp>"
```

## GitHub deployment

`.github/workflows/deploy.yml` runs after the API and Web workflows succeed on `master`. It uses these GitHub Secrets:

- `PREVUE_DEPLOY_HOST`
- `PREVUE_DEPLOY_USER`
- `PREVUE_DEPLOY_SSH_KEY`

If those secrets are missing, the workflow skips deployment. The workflow runs `/opt/prevue/bin/deploy.sh`. That script loads both production env files, builds the apps, stops the services, creates and verifies a backup, applies migrations, and restarts the services. A failed backup leaves production data unchanged. A failed migration or health check restores the verified backup, keeps the failed data folder, and rolls `/opt/prevue/current` back to the previous release.

## Remaining work before a real launch

- Create the Oracle VM, DNS name, and SSH deploy key.
- Put the real hostname into Caddy, the env files, and GitHub Secrets.
- Open only ports 22, 80, and 443 on the VM firewall.
- Confirm Caddy issued a Let's Encrypt certificate and that HTTP redirects to HTTPS.
