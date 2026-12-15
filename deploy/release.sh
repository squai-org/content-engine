#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/content-engine}"
DATA_DIR="${DATA_DIR:-/var/lib/content-engine}"
DEST="${DEST:-/var/backups/content-engine}"
APP_USER="${APP_USER:-contenido}"
APP_HOME="${APP_HOME:-/var/lib/content-engine/home}"
SERVICE="${SERVICE:-content-engine}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8787/api/health}"
WAIT_SECONDS="${DEPLOY_WAIT_SECONDS:-600}"
BROWSERS="${PLAYWRIGHT_BROWSERS_PATH:-/opt/ms-playwright}"
PLAYWRIGHT_CLI="${PLAYWRIGHT_CLI:-$APP_DIR/node_modules/.bin/playwright-core}"
PLAYWRIGHT_DEPS=""
if command -v apt-get >/dev/null; then
  PLAYWRIGHT_DEPS="--with-deps"
fi

as_app() {
  runuser -u "$APP_USER" -- env HOME="$APP_HOME" "$@"
}

build() {
  as_app npm --prefix "$APP_DIR" ci --ignore-scripts || return 1
  as_app npm --prefix "$APP_DIR" run build || return 1
  PLAYWRIGHT_BROWSERS_PATH="$BROWSERS" "$PLAYWRIGHT_CLI" install $PLAYWRIGHT_DEPS chromium || return 1
}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

wait_idle() {
  local waited=0
  while [ "$waited" -lt "$WAIT_SECONDS" ]; do
    if ! curl -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null | grep -q '"busy": *true'; then
      return 0
    fi
    [ "$waited" -eq 0 ] && echo "Hay una ejecución corriendo. Espero hasta ${WAIT_SECONDS}s."
    sleep 5
    waited=$((waited + 5))
  done
  echo "Sigue ocupado tras ${WAIT_SECONDS}s. Reinicio igual; la ejecución se reintentará desde cero."
}

activate() {
  if [ -f "$APP_DIR/deploy/$SERVICE.service" ]; then
    install -m 644 "$APP_DIR/deploy/$SERVICE.service" "/etc/systemd/system/$SERVICE.service" || return 1
    systemctl daemon-reload || return 1
  fi
  systemctl restart "$SERVICE" || return 1
  healthy
}

mkdir -p "$DEST"
exec 9>"$DEST/deploy.lock"
flock -n 9
archive="$DEST/predeploy.tar.gz"

normalize_statuses() (
  cd "$APP_DIR"
  as_app node --input-type=module - "$DATA_DIR/content.db" <<'JS'
import { DatabaseSync } from 'node:sqlite';
import { STATUSES } from './src/server/domain.ts';

if (!STATUSES.includes('idea')) throw new Error('La versión destino no admite idea');
const db = new DatabaseSync(process.argv[2]);
const params = STATUSES.map(() => '?').join(',');
const result = db.prepare(`UPDATE items SET status = 'idea' WHERE status NOT IN (${params})`).run(...STATUSES);
db.close();
console.log(`Piezas devueltas a idea: ${result.changes}`);
JS
)

restore() {
  local stage previous entry
  stage="$(mktemp -d "$DATA_DIR/.restore.XXXXXXXX")"
  echo "Restaurando $archive en $stage"
  tar -xzf "$archive" -C "$stage" commit content.db workspace media
  previous="$(cat "$stage/commit")"
  [[ "$previous" =~ ^[0-9a-f]{40}$ ]]
  [[ -s "$stage/content.db" && -d "$stage/workspace" && -d "$stage/media" ]]
  [[ "$(sqlite3 "$stage/content.db" 'PRAGMA quick_check')" == ok ]]
  if [[ "$1" == manual ]]; then
    wait_idle
    systemctl stop "$SERVICE"
  fi
  as_app git -C "$APP_DIR" checkout --detach "$previous"
  chown -R "$APP_USER" "$stage/content.db" "$stage/workspace" "$stage/media"

  # Apartar también los diarios de SQLite para que no se apliquen a la copia.
  mkdir "$stage/replaced"
  for entry in content.db content.db-wal content.db-shm content.db-journal workspace media; do
    if [[ -e "$DATA_DIR/$entry" ]]; then
      mv "$DATA_DIR/$entry" "$stage/replaced/"
    fi
  done
  mv "$stage/content.db" "$stage/workspace" "$stage/media" "$DATA_DIR/"
  build
  if [[ "$1" == manual ]]; then
    normalize_statuses
  fi
  rm -rf "$stage"
  systemctl reset-failed "$SERVICE" || true
  activate || { echo "La versión anterior tampoco responde. Revisa: journalctl -u $SERVICE" >&2; return 1; }
  echo "Restaurado ${previous:0:9}. Servicio saludable."
}
