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
# Nacen con el primer archivo que se adjunta en el chat y el primer montaje de YouTube, cuyo trabajo a medias no se guarda.
# Tampoco trabajo/, la carpeta de la consola de cada hilo.
nuevas=()
for carpeta in adjuntos montajes; do
  if [[ -d "$data/$carpeta" ]]; then nuevas+=("$carpeta"); fi
done
tar -czf "$tmp/archive" --exclude=montajes/trabajo -C "$tmp" content.db -C "$data" workspace media marca insumos composiciones "${nuevas[@]}"
mv "$tmp/archive" "$dest/daily-$(date +%F).tar.gz"
find "$dest" -maxdepth 1 -type f -name 'daily-*.tar.gz' -mtime +13 -delete
