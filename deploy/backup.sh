#!/usr/bin/env bash
set -euo pipefail
umask 077

DATA_DIR="${DATA_DIR:-/var/lib/content-engine}"
DEST="${DEST:-/var/backups/content-engine}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$DEST"
# El deploy ya tiene el bloqueo. El respaldo diario espera a que termine.
if [[ ${1:-} != --predeploy ]]; then
  exec 9>"$DEST/deploy.lock"
  flock 9
fi
work="$(mktemp -d "$DEST/.backup.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT

test -s "$DATA_DIR/content.db"
sqlite3 "$DATA_DIR/content.db" ".backup '$work/content.db'"
if [[ ${1:-} == --predeploy ]]; then
  echo "${2:?Falta el commit anterior}" > "$work/commit"
  tar -czf "$work/archive" -C "$work" commit content.db -C "$DATA_DIR" workspace media
  mv -f "$work/archive" "$DEST/predeploy.tar.gz"
  echo "Respaldo previo: $DEST/predeploy.tar.gz"
  exit 0
fi

tar -czf "$DEST/content-$(date +%F).tar.gz" -C "$work" content.db -C "$DATA_DIR" workspace media
find "$DEST" -name 'content-*.tar.gz' -mtime +"$KEEP_DAYS" -delete
