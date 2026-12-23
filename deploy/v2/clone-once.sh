#!/usr/bin/env bash
# Una sola ejecución manual en la VM. Nunca forma parte del despliegue continuo.
set -euo pipefail
umask 077
source_dir=/var/lib/content-engine
dest=/var/lib/contenido-v2
envfile=/etc/content-engine-v2.env
exec 9>/run/content-engine-v2-clone.lock
flock -n 9
[[ $EUID == 0 && -d $dest && ! -L $dest ]]
if [[ -e "$dest/data" || -e "$envfile" || -e /var/backups/content-engine-v2/initial.tar.gz ]]; then
  echo 'Clonación rechazada. Ya existe una instalación v2.' >&2
  exit 1
fi
# No competir con respaldos ni releases. Nunca detener el servicio de origen.
exec 8</var/backups/content-engine/deploy.lock
flock -sn 8
curl -fsS --max-time 5 http://127.0.0.1:8787/api/health | jq -e '.ok and (.busy == false)' >/dev/null
stage=$(mktemp -d /var/backups/content-engine-v2/.seed.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/data"
python3 - "$source_dir" "$stage/data" <<'PY'
import pathlib, sqlite3, subprocess, sys
src, dst = map(pathlib.Path, sys.argv[1:])
db = sqlite3.connect((src/'content.db').as_uri() + '?mode=ro', uri=True)
version = db.execute('pragma data_version').fetchone()
def sync(*options):
    return subprocess.check_output(['rsync','-a','--safe-links','--exclude=/home','--exclude=/cache',
        '--exclude=/content.db*', *options, str(src)+'/', str(dst)+'/'])
sync()
out = sqlite3.connect(dst/'content.db')
db.backup(out)
if sync('--dry-run','--delete','--itemize-changes','--checksum','--omit-dir-times') or db.execute('pragma data_version').fetchone()!=version:
    sys.exit('El origen cambió durante la copia. Reintentar en un momento de reposo.')
if out.execute('pragma quick_check').fetchall()!=[('ok',)]:
    sys.exit('Copia SQLite inválida')
# En esta versión solo una pieza aprobada puede disparar publishDue.
if out.execute("select count(*) from items where status in ('aprobada','publicando')").fetchone()[0]:
    sys.exit('Hay envíos activos en origen. No arrancar una copia con envíos heredados.')
if out.execute("select count(*) from jobs where status in ('queued','running')").fetchone()[0]:
    sys.exit('Hay trabajos pendientes en origen. Esperar a que terminen.')
out.execute('update hooks set enabled = 0')
out.commit()
out.close()
db.close()
PY
for item in content.db workspace media; do test -e "$stage/data/$item"; done
# El secreto de firma y la sesión de Claude son independientes. Los canales ya autorizados
# viven en SQLite. Los secretos del servidor permanecen en la VM.
grep -E '^(ADMIN_PASSWORD|TIMEZONE|CLAUDE_BIN|IG_APP_ID|IG_APP_SECRET|IG_CONFIG_ID)=' /etc/content-engine.env > "$stage/env"
{
  echo 'HOST=127.0.0.1'
  echo 'PORT=8788'
  echo 'PUBLIC_URL=https://contenido.squai.io/v2'
  echo "DATA_DIR=$dest/data"
  printf 'SESSION_SECRET=%s\n' "$(openssl rand -hex 48)"
} >> "$stage/env"
tar -C "$stage/data" -czf "$stage/initial.tar.gz" .
chown -R contenido-v2:contenido-v2 "$stage/data"
chmod 700 "$stage/data"
mv "$stage/initial.tar.gz" /var/backups/content-engine-v2/initial.tar.gz
install -m 600 "$stage/env" "$envfile"
mv -T "$stage/data" "$dest/data"
echo 'Copia inicial completada. Automatizaciones heredadas desactivadas.'
