#!/usr/bin/env bash
# Instalado y propiedad de root fuera de cualquier checkout. Sin escucha SSH ni secretos de GitHub.
set -euo pipefail
base=/opt/content-engine-v2
state=/var/lib/contenido-v2/data
backups=/var/backups/content-engine-v2
repo=https://github.com/squai-org/content-engine.git
api=https://api.github.com/repos/squai-org/content-engine/actions/workflows/ci.yml/runs
health=http://127.0.0.1:8788/api/health
service=content-engine-v2
umask 077
exec 9>/run/content-engine-v2-deploy.lock
flock -n 9 || exit 0
test -s "$state/content.db"
test -s /etc/content-engine-v2.env
head_sha() { timeout 30 git ls-remote --exit-code "$repo" refs/heads/v2 | cut -f1; }
candidate=$(head_sha)
[[ $candidate =~ ^[0-9a-f]{40}$ ]]
previous=$(basename "$(readlink "$base/current")")
[[ $previous =~ ^[0-9a-f]{40}$ ]]
if [[ $candidate == "$previous" ]]; then exit 0; fi
if [[ -f "$backups/failed-$candidate" ]]; then exit 0; fi
# El mismo commit debe ser el último push de v2 con el workflow completo en verde.
headers=$(mktemp)
trap 'rm -f -- "$headers"' EXIT
ci_status() {
  curl -fsS --max-time 15 --dump-header "$headers" -H 'Cache-Control: no-cache' \
    "$api?branch=v2&event=push&per_page=1&head_sha=$candidate" |
    jq -er --arg sha "$candidate" '
      .workflow_runs[0] |
      if .head_sha!=$sha or .head_branch!="v2" or .event!="push"
        or .head_repository.full_name!="squai-org/content-engine" then "pending"
      elif .status=="completed" and .conclusion=="success" then "success"
      elif .status=="in_progress" and .run_started_at and (now - (.run_started_at | fromdateiso8601)) >= 120 then "poll"
      else "pending" end'
}
status=$(ci_status) || exit 1
# Solo acelerar la espera final de CI. Con poca cuota o sin cabeceras sigue el temporizador normal.
for _ in {1..5}; do
  [[ $status == poll ]] || break
  # Reservar al menos una consulta por minuto hasta la renovación de la cuota.
  awk -v now="$(date +%s)" '
    tolower($1)=="x-ratelimit-remaining:" { remaining=$2+0 }
    tolower($1)=="x-ratelimit-reset:" { reset=$2+0 }
    END { exit !(reset > now && remaining > 20 && (remaining-1)*60 >= reset-now) }
  ' "$headers" || break
  sleep 12
  [[ $(head_sha) == "$candidate" ]] || exit 0
  status=$(ci_status) || exit 1
done
if [[ $status != success ]]; then
  echo "Sin CI aprobado para $candidate. Se conserva $previous."
  exit 0
fi
if [[ ! -e $base/releases/$candidate/release.env ]]; then
  systemd-run -q --wait --pipe --collect --uid=builder-v2 -p CPUQuota=140% -p MemoryMax=3G -p ProtectSystem=strict -p PrivateTmp=true -p NoNewPrivileges=yes -p 'InaccessiblePaths=/var/lib/content-engine /etc/content-engine.env /opt/content-engine /var/lib/contenido-v2 /var/backups' -p 'ReadWritePaths=/var/lib/builder-v2 /opt/content-engine-v2/releases' -E HOME=/var/lib/builder-v2/home /usr/local/libexec/content-engine-v2/build.sh "$candidate"
fi
[[ $(head_sha) == "$candidate" ]] || exit 0
curl -fsS --max-time 5 "$health" | jq -e '.ok and (.busy==false)' >/dev/null || exit 0
# Dejar pasar publicaciones cercanas o en curso. El siguiente ciclo reintenta.
idle=$(sqlite3 -readonly "$state/content.db" "select count(*) from items where status='publicando' or
 (status='aprobada' and datetime(scheduled_at)<=datetime('now','+3 minutes'))")
[[ $idle == 0 ]] || exit 0
switch_to() {
  ln -sfn "releases/$1" "$base/next"
  mv -Tf "$base/next" "$base/current"
}
healthy() {
  for _ in {1..30}; do
    if curl -fs --max-time 3 "$health" | jq -e --arg sha "$1" '.ok and .base=="/v2" and .commit==$sha' >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
recover() {
  echo "Error al activar $candidate. Intentando recuperar el código anterior $previous." >&2
  touch "$backups/failed-$candidate"
  systemctl stop "$service"
  switch_to "$previous"
  # No restaurar a ciegas una cola que podría contener envíos ya aceptados.
  systemctl start "$service"
  healthy "$previous"
  exit 1
}
systemctl stop "$service"
trap recover ERR
tar -C "$state" -cf "$backups/predeploy.tmp" .
mv -f "$backups/predeploy.tmp" "$backups/predeploy.tar"
echo "$previous" > "$backups/predeploy.sha"
switch_to "$candidate"
systemctl start "$service"
healthy "$candidate"
trap - ERR
echo "V2 activa en $candidate"
# Conservar dos releases. La limpieza se ejecuta sin privilegios y solo dentro de releases.
runuser -u builder-v2 -- find "$base/releases" -mindepth 1 -maxdepth 1 -type d \
  -regextype posix-extended -regex '.*/[0-9a-f]{40}' ! -name "$candidate" ! -name "$previous" -exec rm -rf -- {} +
