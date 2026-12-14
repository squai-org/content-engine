#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/release.sh"

if [[ ! -s "$archive" ]]; then
  echo "Falta el respaldo previo al deploy: $archive" >&2
  exit 1
fi
restore manual
