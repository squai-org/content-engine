#!/usr/bin/env bash
# Solo v2. No tomar credenciales de Claude ni incluir el WAL en el archivo.
set -euo pipefail
umask 077
dest=/var/backups/content-engine-v2
data=/var/lib/contenido-v2/data
exec 9>/run/content-engine-v2-deploy.lock
flock -w 900 9
tmp=$(mktemp -d "$dest/.daily.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
sqlite3 -readonly "$data/content.db" ".backup '$tmp/content.db'"
test "$(sqlite3 -readonly "$tmp/content.db" 'pragma quick_check')" = ok
# `adjuntos` nace con el primer archivo que se adjunta en el chat.
adjuntos=()
if [[ -d "$data/adjuntos" ]]; then adjuntos=(adjuntos); fi
tar -czf "$tmp/archive" -C "$tmp" content.db -C "$data" workspace media marca insumos composiciones "${adjuntos[@]}"
mv "$tmp/archive" "$dest/daily-$(date +%F).tar.gz"
find "$dest" -maxdepth 1 -type f -name 'daily-*.tar.gz' -mtime +13 -delete
