#!/usr/bin/env bash
# Instalado y propiedad de root fuera de cualquier checkout. Sin escucha SSH ni secretos de GitHub.
# El comando forzado de main lo invoca solo después de habilitar el corte en la VM.
set -euo pipefail
base=/opt/content-engine-v2
state=/var/lib/contenido-v2/data
backups=/var/backups/content-engine-v2
repo=https://github.com/squai-org/content-engine.git
api=https://api.github.com/repos/squai-org/content-engine/actions/workflows/ci.yml/runs
health=http://127.0.0.1:8788/api/health
service=content-engine-v2
umask 077
branch=v2
mode=timer
if [[ -f /etc/content-engine-main.enabled ]]; then
  # El temporizador temporal queda inerte incluso si vuelve a arrancar.
  if [[ $# == 0 ]]; then exit 0; fi
  [[ $# == 2 && ( $1 == main || $1 == manual ) && $2 =~ ^[0-9a-f]{40}$ ]] || exit 2
  mode=$1
  branch=main
elif [[ $# != 0 ]]; then
  echo 'La VM aún no está preparada para main.' >&2
  exit 2
fi
exec 9>/run/content-engine-v2-deploy.lock
if [[ $mode == timer ]]; then
  flock -n 9 || exit 0
else
  flock -w 600 9
fi
test -s "$state/content.db"
test -s /etc/content-engine-v2.env
head_sha() { timeout 30 git ls-remote --exit-code "$repo" "refs/heads/$branch" | cut -f1; }
if [[ $mode == timer ]]; then
  candidate=$(head_sha)
  release=$candidate
else
  candidate=$2
  release=main-$candidate
fi
[[ $candidate =~ ^[0-9a-f]{40}$ ]]
previous=$(basename "$(readlink "$base/current")")
[[ $previous =~ ^(main-)?[0-9a-f]{40}$ ]]
if [[ $mode == timer && $previous == main-* ]]; then exit 1; fi
promoting=false
if [[ $branch == main && $previous != main-* ]]; then
  # Solo el primer push aprobado puede cambiar la raíz, nunca un rollback manual.
  [[ $mode == main ]] || exit 1
  promoting=true
  config=/usr/local/libexec/content-engine-v2
  cmp "$config/Caddyfile" /etc/caddy/Caddyfile
  [[ $(systemctl show -p ActiveState --value content-engine-v2-deploy.timer) == inactive ]]
  curl -fsS --max-time 5 "$health" | jq -e '.base=="/v2" and .deploymentPaused==true' >/dev/null
elif [[ $branch == main ]]; then
  [[ $(systemctl show -p ActiveState --value content-engine.service) == inactive ]]
fi
if [[ $release == "$previous" ]]; then exit 0; fi
if [[ -f "$backups/failed-$release" ]]; then
  if [[ $mode == timer ]]; then exit 0; fi
  echo "Versión bloqueada tras un fallo de activación: $release" >&2
  exit 1
fi
# El mismo commit debe ser el último push de v2 con el workflow completo en verde.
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
wait_for_ci() {
  local status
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
}
# En main el workflow automático exige CI verde y el comando forzado valida la referencia.
if [[ $mode == timer ]]; then
  headers=$(mktemp)
  trap 'rm -f -- "$headers"' EXIT
  wait_for_ci
elif [[ $mode == main ]]; then
  [[ $(head_sha) == "$candidate" ]] || exit 1
fi
if [[ ! -e $base/releases/$release/release.env ]]; then
  systemd-run -q --wait --pipe --collect --uid=builder-v2 -p CPUQuota=140% -p MemoryMax=3G -p ProtectSystem=strict -p PrivateTmp=true -p NoNewPrivileges=yes -p 'InaccessiblePaths=/var/lib/content-engine /etc/content-engine.env /opt/content-engine /var/lib/contenido-v2 /var/backups' -p 'ReadWritePaths=/var/lib/builder-v2 /opt/content-engine-v2/releases' -E HOME=/var/lib/builder-v2/home /usr/local/libexec/content-engine-v2/build.sh "$candidate" "$branch"
fi
grep -Fxq "COMMIT_SHA=$candidate" "$base/releases/$release/release.env"
if [[ $branch == main ]]; then
  grep -Fxq 'PUBLIC_URL=https://contenido.squai.io' "$base/releases/$release/release.env"
fi
# Dejar pasar publicaciones cercanas o en curso. El siguiente ciclo reintenta.
idle() {
  local count enabled='' paused=false
  if [[ $promoting == true && $2 == "$state" ]]; then paused=true; fi
  curl -fsS --max-time 5 "$1" | jq -e --argjson paused "$paused" '
    .ok and .busy==false and ($paused==false or .deploymentPaused==true)
  ' >/dev/null || return 1
  # Con el programador parado solo puede quedar un envío interrumpido. Conciliar antes de reanudar.
  if [[ $paused == true ]]; then
    count=$(sqlite3 -readonly "$2/content.db" "select exists (select 1 from items where status='publicando')") || return 1
    [[ $count == 0 ]]
    return
  fi
  # V1 no tiene la columna withdrawn. Una reconexión solo bloquea si ya puede enviar.
  if [[ $2 == "$state" ]]; then enabled='and p.withdrawn=0'; fi
  count=$(sqlite3 -readonly "$2/content.db" "select exists (
    select 1 from items i where i.status='publicando' or
      (i.status='aprobada' and datetime(i.scheduled_at)<=datetime('now','+3 minutes')
       and exists (
         select 1 from publications p join channels c
           on c.profile_id=p.profile_id and c.network=p.network
         where p.item_id=i.id $enabled and p.status in ('programada','esperando-reconexion')
           and c.token<>'' and (c.expires_at is null or c.expires_at>strftime('%s','now')*1000)
       ))
  )") || return 1
  [[ $count == 0 ]]
}
deadline=$((SECONDS + 600))
until idle "$health" "$state"; do
  if [[ $mode == timer ]]; then exit 0; fi
  if [[ $promoting == true ]]; then
    echo 'V2 en pausa no puede vaciar la cola. Revisar la ventana del corte.' >&2
    exit 1
  fi
  if (( SECONDS >= deadline )); then
    echo 'No hay una ventana segura para el despliegue. Se conserva la versión activa.' >&2
    exit 1
  fi
  sleep 5
done
if [[ $mode != manual ]] && [[ $(head_sha) != "$candidate" ]]; then
  if [[ $mode == timer ]]; then exit 0; fi
  exit 1
fi
v1_idle() {
  [[ $(systemctl show -p ActiveState --value content-engine.service) == active ]] || return 1
  idle http://127.0.0.1:8787/api/health /var/lib/content-engine
}
if [[ $promoting == true ]]; then v1_idle; fi
switch_to() {
  ln -sfn "releases/$1" "$base/next" || return 1
  mv -Tf "$base/next" "$base/current"
}
healthy() {
  local expected=/v2
  if [[ $1 == main-* ]]; then expected=/; fi
  for _ in {1..30}; do
    if curl -fs --max-time 3 "${@:2}" | jq -e --arg sha "${1#main-}" --arg base "$expected" --argjson cut "$promoting" '
      .ok and .base==$base and .commit==$sha and ($cut==false or .deploymentPaused==true)
    ' >/dev/null; then return 0; fi
    sleep 1
  done
  return 1
}
use_proxy() {
  install -o root -g root -m 644 "$1" /etc/caddy/Caddyfile || return 1
  systemctl reload caddy
}
proxy_changed=false
switched=false
recover() {
  trap - ERR
  echo "Error al activar $candidate. Intentando recuperar el código anterior $previous." >&2
  if [[ $switched == true ]]; then
    touch "$backups/failed-$release" || echo 'No se pudo registrar la versión fallida.' >&2
    if [[ $proxy_changed == true ]] && ! use_proxy "$config/Caddyfile"; then
      # Caddy puede seguir enviando la raíz al puerto 8788. Conservar los dos destinos.
      echo 'ERROR: no se confirmó la reversión de Caddy. V1 sigue activa y V2 sigue en la raíz en pausa.' >&2
      exit 1
    fi
    systemctl stop "$service"
    switch_to "$previous"
  fi
  # No restaurar a ciegas una cola que podría contener envíos ya aceptados.
  systemctl start "$service"
  healthy "$previous" "$health"
  exit 1
}
systemctl stop "$service"
set -E
trap recover ERR
tar -C "$state" -cf "$backups/predeploy.tmp" .
mv -f "$backups/predeploy.tmp" "$backups/predeploy.tar"
echo "${previous#main-}" > "$backups/predeploy.sha"
switch_to "$release"
switched=true
systemctl start "$service"
healthy "$release" "$health"
if [[ $promoting == true ]]; then
  v1_idle
  cmp "$config/Caddyfile" /etc/caddy/Caddyfile
  proxy_changed=true
  use_proxy "$config/Caddyfile.main"
  healthy "$release" --resolve contenido.squai.io:443:127.0.0.1 https://contenido.squai.io/api/health
  v1_idle
fi
trap - ERR
# La raíz ya responde por Caddy. Si falla la parada, mantener V2 en pausa y la raíz disponible.
if [[ $promoting == true ]]; then systemctl disable --now content-engine.service; fi
echo "$branch activa en $candidate"
# Conservar dos releases. La limpieza se ejecuta sin privilegios y solo dentro de releases.
runuser -u builder-v2 -- find "$base/releases" -mindepth 1 -maxdepth 1 -type d \
  -regextype posix-extended -regex '.*/(main-)?[0-9a-f]{40}' ! -name "$release" ! -name "$previous" -exec rm -rf -- {} +
