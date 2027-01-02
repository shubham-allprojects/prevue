#!/usr/bin/env bash
set -euo pipefail

# Deploys one git SHA onto the Oracle VM. Persistent data stays in /var/lib/prevue.
APP_ROOT=/opt/prevue
RELEASES="$APP_ROOT/releases"
SHARED_DATA=/var/lib/prevue
BACKUP_DIR=/var/backups/prevue
REPO_URL="${PREVUE_REPO_URL:-https://github.com/shubham-allprojects/prevue.git}"
SHA="${1:-}"
BACKUP_PATH=""
DATA_TOUCHED=0

if [[ -z "$SHA" ]]; then
  echo "Pass the git SHA to deploy."
  exit 1
fi

mkdir -p "$RELEASES" "$SHARED_DATA" "$BACKUP_DIR" "$APP_ROOT/bin"
TARGET="$RELEASES/$SHA"
PREVIOUS=""
if [[ -L "$APP_ROOT/current" ]]; then
  PREVIOUS="$(readlink -f "$APP_ROOT/current")"
fi

if [[ ! -d "$TARGET" ]]; then
  git clone --depth 1 "$REPO_URL" "$TARGET"
  git -C "$TARGET" fetch --depth 1 origin "$SHA"
  git -C "$TARGET" checkout --detach "$SHA"
fi

cd "$TARGET"
set -a
# Production secrets stay on the server, not in the release folder.
source /etc/prevue/api.env
source /etc/prevue/web.env
set +a
pnpm install --frozen-lockfile
pnpm --filter @prevue/api exec prisma generate
pnpm --filter @prevue/web build
pnpm --filter @prevue/api build

stop_services() {
  systemctl stop prevue-api prevue-web || true
}

start_services() {
  systemctl restart prevue-api prevue-web
}

recover_data() {
  if [[ -z "$BACKUP_PATH" ]]; then
    return 0
  fi
  echo "Restoring the verified pre-migration backup. Existing data is moved aside, not deleted."
  (
    cd "$TARGET/apps/api"
    node scripts/recover-data.ts --from "$BACKUP_PATH"
  )
}

rollback() {
  stop_services
  if [[ "$DATA_TOUCHED" -eq 1 ]]; then
    recover_data
  fi
  if [[ -n "$PREVIOUS" ]]; then
    ln -sfn "$PREVIOUS" "$APP_ROOT/current"
    start_services
    echo "Rolled back to $PREVIOUS."
  fi
}

stop_services

if [[ -f "$SHARED_DATA/prevue.db" ]]; then
  BACKUP_LOG="$(mktemp)"
  if ! (
    cd "$TARGET/apps/api"
    node scripts/migrate-safe.ts --backup-only
  ) | tee "$BACKUP_LOG"; then
    echo "Pre-migration backup failed. Production data was not changed."
    rm -f "$BACKUP_LOG"
    if [[ -n "$PREVIOUS" ]]; then
      start_services
    fi
    exit 1
  fi
  BACKUP_PATH="$(sed -n 's/^PRE_MIGRATE_BACKUP=//p' "$BACKUP_LOG" | tail -n 1)"
  rm -f "$BACKUP_LOG"
  if [[ -z "$BACKUP_PATH" || ! -f "$BACKUP_PATH/manifest.json" ]]; then
    echo "The pre-migration backup could not be verified."
    if [[ -n "$PREVIOUS" ]]; then
      start_services
    fi
    exit 1
  fi
fi

DATA_TOUCHED=1
if ! pnpm --filter @prevue/api exec prisma migrate deploy; then
  echo "Migration failed."
  rollback
  exit 1
fi

ln -sfn "$TARGET" "$APP_ROOT/current"
install -m 755 "$TARGET/deploy/deploy.sh" "$APP_ROOT/bin/deploy.sh"
start_services

if ! curl -fsS http://127.0.0.1:3101/health >/dev/null; then
  echo "API health check failed."
  rollback
  exit 1
fi
if ! curl -fsS -H "Host: ${PREVUE_PUBLIC_HOST}" http://127.0.0.1:3100/ >/dev/null; then
  echo "Web health check failed."
  rollback
  exit 1
fi

echo "Deployed $SHA."
