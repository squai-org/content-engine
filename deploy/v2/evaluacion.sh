#!/usr/bin/env bash
# Evaluación creativa en la VM (#251). Se lanza a mano y nunca forma parte del despliegue. Ver docs/evaluacion-creativa.md.
#   evaluacion.sh preparar <versión> <rama o SHA>   código compilado aparte y copia de los datos, sin gastar
#   evaluacion.sh reunir|producir|revisar|calificar|informe ...   lo mismo que `npm run evaluacion`
# Trabaja en su propia carpeta. Los datos vivos se leen una vez, al preparar, y no se escriben.
set -euo pipefail
base=/var/lib/contenido-evaluacion
repo=https://github.com/squai-org/content-engine.git
envfile=/etc/content-engine-v2.env
live_v2=/var/lib/contenido-v2/data
unit=contenido-evaluacion
hidden='/var/lib/content-engine /etc/content-engine.env /etc/content-engine-v2.env /var/lib/contenido-v2/data /var/backups'
fail() { echo "$1" >&2; exit 1; }
[[ $EUID == 0 ]] || fail 'Ejecutar con sudo.'
command=${1:?falta el comando}
shift

install -d -m 755 "$base"
install -d -m 755 -o builder-v2 -g builder-v2 "$base/codigo"
install -d -m 700 -o contenido-v2 -g contenido-v2 "$base/resultados"

# Con el usuario y la sesión de Claude de V2, sin ver los datos vivos ni los secretos del servidor.
as_app() {
  local mode=$1 code=$2 key value
  shift 2
  local passed=()
  for key in CLAUDE_BIN TIMEZONE AGENT_MAX_BUDGET_USD; do
    value=$(sed -n "s/^$key=//p" "$envfile" | tail -n 1)
    if [[ -n $value ]]; then passed+=(-E "$key=$value"); fi
  done
  local how=(--wait --pipe)
  if [[ $mode == aparte ]]; then how=(--unit="$unit"); fi
  # Con terminal, Ctrl+C llega al proceso y lo cierra. Sin ella solo se suelta la espera.
  if [[ $mode == terminal ]]; then how=(--wait --pty); fi
  systemd-run --quiet --collect "${how[@]}" --uid=contenido-v2 --working-directory="$base/codigo/v2" \
    -p ProtectSystem=strict -p ProtectHome=true -p PrivateTmp=true -p NoNewPrivileges=yes -p UMask=0077 \
    -p "InaccessiblePaths=$hidden" -p "ReadWritePaths=$base/resultados /var/lib/contenido-v2/home" \
    -p CPUQuota=180% -p CPUWeight=20 -p IOWeight=20 -p MemoryMax=6G -p TasksMax=1024 \
    -E HOME=/var/lib/contenido-v2/home -E CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 \
    -E EVALUACION_DIR="$base/resultados" -E PLAYWRIGHT_BROWSERS_PATH="$base/codigo/$code/browsers" "${passed[@]}" \
    /usr/bin/node scripts/evaluacion.ts "$@"
}

build() {
  local version=$1 ref=$2
  systemd-run --quiet --wait --pipe --collect --uid=builder-v2 \
    -p ProtectSystem=strict -p PrivateTmp=true -p NoNewPrivileges=yes -p UMask=0022 -p CPUQuota=140% -p MemoryMax=3G \
    -p "InaccessiblePaths=$hidden $base/resultados /var/lib/contenido-v2" -p "ReadWritePaths=/var/lib/builder-v2 $base/codigo" \
    -E HOME=/var/lib/builder-v2/home \
    /usr/bin/bash -euo pipefail -c '
      cd "$1"
      rm -rf -- "$2.parcial"
      git clone --quiet "$4" "$2.parcial"
      git -C "$2.parcial" checkout --quiet --detach "origin/$3" 2>/dev/null || git -C "$2.parcial" checkout --quiet --detach "$3"
      cd "$2.parcial"
      npm ci --ignore-scripts --no-audit --no-fund
      PLAYWRIGHT_BROWSERS_PATH="$PWD/browsers" ./node_modules/.bin/playwright-core install chromium
      cd ..
      rm -rf -- "$2"
      mv -T "$2.parcial" "$2"
    ' _ "$base/codigo" "$version" "$ref" "$repo"
}

prepare() {
  local version=${1:-} ref=${2:-} source=$live_v2
  [[ $version =~ ^[a-z0-9][a-z0-9-]*$ && $ref =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || fail 'Uso: evaluacion.sh preparar <versión> <rama o SHA>'
  if [[ $version == main ]]; then source=/var/lib/content-engine; fi
  [[ $version == v2 || -d $base/codigo/v2 ]] || fail 'Preparar v2 primero: trae la herramienta.'
  [[ ! -e $base/resultados/datos/$version ]] || fail "$version ya está preparada. Para evaluar otro código, usa otro nombre: v2-prueba."
  build "$version" "$ref"
  # Root solo lee los datos vivos. La copia definitiva, ya sin credenciales, la hace la herramienta con el usuario de V2.
  local entry="$base/resultados/.entrada"
  trap 'rm -rf -- "$base/resultados/.entrada"' EXIT
  rm -rf -- "$entry"
  install -d -m 700 "$entry"
  sqlite3 -readonly "$source/content.db" ".backup '$entry/content.db'"
  cp -a "$source/workspace" "$entry/workspace"
  if [[ -d $source/media/_musica ]]; then
    mkdir "$entry/media"
    cp -a "$source/media/_musica" "$entry/media/_musica"
  fi
  chown -Rh contenido-v2:contenido-v2 "$entry"
  as_app aqui v2 copiar "$version" "$entry"
}

# Los criterios se editan en la Biblioteca de V2: cada revisión, nota e informe usa los que estén vigentes.
refresh_criteria() {
  local file=workspace/.claude/agents/evaluador.md
  [[ -d $base/resultados/datos/v2 ]] || fail 'Falta preparar v2.'
  runuser -u contenido-v2 -- cp "$live_v2/$file" "$base/resultados/datos/v2/$file"
}

spends() {
  local arg
  for arg in "$@"; do if [[ $arg == --gasto || $arg == --gasto=* ]]; then return 0; fi; done
  return 1
}

run() {
  local code=$1
  shift
  if ! spends "$@"; then as_app aqui "$code" "$@"; return; fi
  if systemctl is-active --quiet "$unit"; then fail "Ya hay una evaluación en marcha: journalctl -fu $unit"; fi
  as_app aparte "$code" "$@"
  echo "En marcha, sin depender de esta sesión. Seguirla: journalctl -fu $unit. Detenerla: systemctl stop $unit"
}

# Dos variantes de modelo usan el código y los datos de la misma versión: la que diga --datos.
prepared_by() {
  local name=${1:?falta la versión}
  while (( $# )); do
    case $1 in
      --datos) name=${2:?falta la versión de --datos} ;;
      --datos=*) name=${1#--datos=} ;;
    esac
    shift
  done
  [[ $name =~ ^[a-z0-9][a-z0-9-]*$ && -d $base/codigo/$name ]] || fail "Falta preparar $name."
  echo "$name"
}

case $command in
  preparar) prepare "$@" ;;
  reunir) as_app aqui v2 reunir "$@" --app "$base/codigo/${1:?falta la versión}" ;;
  producir) code=$(prepared_by "$@"); run "$code" producir "$@" --app "$base/codigo/$code" ;;
  revisar) refresh_criteria; as_app terminal v2 revisar "$@" ;;
  informe) refresh_criteria; as_app aqui v2 informe "$@" ;;
  calificar) refresh_criteria; run v2 calificar "$@" ;;
  *) fail 'Uso: evaluacion.sh preparar | reunir | producir | revisar | calificar | informe' ;;
esac
