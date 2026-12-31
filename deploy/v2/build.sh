#!/usr/bin/env bash
# Solo builder-v2 puede escribir aquí. No necesita datos de la aplicación.
set -euo pipefail
sha=${1:?falta el SHA}
[[ $sha =~ ^[0-9a-f]{40}$ && $(id -un) == builder-v2 ]]
branch=${2:-v2}
case "$branch" in
  v2) release=$sha; prefix=/v2 ;;
  main) release=main-$sha; prefix='' ;;
  *) exit 2 ;;
esac
cd /opt/content-engine-v2/releases
test ! -e "$release"
stage=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
git -C "$stage" init -q
git -C "$stage" remote add origin https://github.com/squai-org/content-engine.git
git -C "$stage" fetch -q --depth 1 --no-tags origin "$sha"
git -C "$stage" checkout -q --detach FETCH_HEAD
test "$(git -C "$stage" rev-parse HEAD)" = "$sha"
(
  cd "$stage"
  npm ci --ignore-scripts --prefer-offline --no-audit --no-fund
  PUBLIC_URL="https://contenido.squai.io$prefix" npm run build
  grep -Fq "src=\"$prefix/assets/" dist/web/index.html
  grep -Fq "href=\"$prefix/assets/" dist/web/index.html
  # Copia independiente para no modificar los navegadores del servicio activo ni del rollback.
  current=/opt/content-engine-v2/current
  manifest=node_modules/playwright-core/browsers.json
  if [[ -d $current/browsers ]] && cmp -s "$current/$manifest" "$manifest"; then
    cp -a --reflink=auto "$current/browsers" browsers
  fi
  PLAYWRIGHT_BROWSERS_PATH="$PWD/browsers" ./node_modules/.bin/playwright-core install chromium
  printf 'COMMIT_SHA=%s\nPUBLIC_URL=https://contenido.squai.io%s\n' "$sha" "$prefix" > release.env
)
chmod 755 "$stage"
mv -T "$stage" "$release"
