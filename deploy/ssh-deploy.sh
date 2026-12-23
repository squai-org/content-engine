#!/usr/bin/env bash
# Comando forzado del usuario `deploy` (ver deploy/README.md). Solo acepta un SHA de 40 hex.
set -euo pipefail

sha="${SSH_ORIGINAL_COMMAND:-}"
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Se esperaba un SHA de commit de 40 caracteres hexadecimales." >&2
  exit 2
fi

# El workflow manual también acepta ramas o SHA. Validar en la VM antes de
# invocar sudo, de tomar un respaldo o de detener la aplicación actual.
umask 077
repo="$HOME/.cache/content-engine-main.git"
mkdir -p "$HOME/.cache"
exec 8>"$HOME/.cache/content-engine-main.lock"
flock -w 120 8
if [[ ! -d "$repo" ]]; then git init -q --bare "$repo"; fi
export GIT_TERMINAL_PROMPT=0
timeout 90 git --git-dir="$repo" fetch -q --no-tags --filter=blob:none \
  https://github.com/squai-org/content-engine.git '+refs/heads/main:refs/heads/main'
if ! git --git-dir="$repo" rev-list --first-parent refs/heads/main | grep -Fx "$sha" >/dev/null; then
  echo 'Despliegue rechazado. El SHA no pertenece a la línea principal de main.' >&2
  exit 3
fi
# Solo para la comprobación local. El comando forzado SSH nunca recibe argumentos.
if [[ ${1:-} == --check ]]; then exit 0; fi
exec 8>&-
umask 022
exec sudo /usr/bin/bash /opt/content-engine/deploy/deploy.sh "$sha"
