#!/usr/bin/env bash
# Solo builder-v2 puede escribir aquí. No necesita datos de la aplicación.
set -euo pipefail
sha=${1:?falta el SHA}
[[ $sha =~ ^[0-9a-f]{40}$ && $(id -un) == builder-v2 ]]
cd /opt/content-engine-v2/releases
test ! -e "$sha"
stage=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
git clone --quiet --depth 1 --no-tags --branch v2 https://github.com/squai-org/content-engine.git "$stage"
test "$(git -C "$stage" rev-parse HEAD)" = "$sha"
(
  cd "$stage"
  npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
  PUBLIC_URL=https://contenido.squai.io/v2 npm run build
  grep -q 'src="/v2/assets/' dist/web/index.html
  grep -q 'href="/v2/assets/' dist/web/index.html
  # Copia independiente para no modificar los navegadores del servicio activo ni del rollback.
  current=/opt/content-engine-v2/current
  manifest=node_modules/playwright-core/browsers.json
  if [[ -d $current/browsers ]] && cmp -s "$current/$manifest" "$manifest"; then
    cp -a --reflink=auto "$current/browsers" browsers
  fi
  PLAYWRIGHT_BROWSERS_PATH="$PWD/browsers" ./node_modules/.bin/playwright-core install chromium
  printf 'COMMIT_SHA=%s\n' "$sha" > release.env
)
chmod 755 "$stage"
mv -T "$stage" "$sha"
