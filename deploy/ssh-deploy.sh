#!/usr/bin/env bash
# Comando forzado del usuario `deploy` (ver deploy/README.md). Solo acepta un SHA de 40 hex.
set -euo pipefail

sha="${SSH_ORIGINAL_COMMAND:-}"
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Se esperaba un SHA de commit de 40 caracteres hexadecimales." >&2
  exit 2
fi
exec sudo /usr/bin/bash /opt/content-engine/deploy/deploy.sh "$sha"
