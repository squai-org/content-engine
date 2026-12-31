#!/usr/bin/env bash
# Ensayo aislado en CI. Git, enlaces, respaldo y comprobaciones reales con datos de prueba.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" PATH="$tmp/bin:$PATH"
export GIT_ALLOW_PROTOCOL=file
origin="$tmp/repo"
export base="$tmp/opt/content-engine-v2" config="$tmp/usr/local/libexec/content-engine-v2"
export etc="$tmp/etc"
state="$tmp/var/lib/contenido-v2/data"
mkdir -p "$HOME" "$tmp/bin" "$tmp/run" "$etc/caddy" "$config" "$state" "$base/releases" "$tmp/var/backups/content-engine-v2"
cp deploy/v2/Caddyfile* "$config/"
cp "$config/Caddyfile" "$etc/caddy/Caddyfile"
echo 'entorno de prueba' > "$etc/content-engine-v2.env"
v1="$tmp/var/lib/content-engine"
mkdir -p "$v1"
sqlite3 "$v1/content.db" <<'SQL'
CREATE TABLE items (id TEXT, status TEXT, scheduled_at TEXT);
CREATE TABLE publications (item_id TEXT, profile_id TEXT, network TEXT, status TEXT);
CREATE TABLE channels (profile_id TEXT, network TEXT, token TEXT, expires_at INTEGER);
INSERT INTO items VALUES ('pieza', 'aprobada', datetime('now', '-1 hour'));
INSERT INTO publications VALUES ('pieza', 'perfil', 'red', 'esperando-reconexion');
INSERT INTO channels VALUES ('perfil', 'red', '', NULL);
SQL
cp "$v1/content.db" "$state/content.db"
sqlite3 "$state/content.db" 'ALTER TABLE publications ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0'

# El ensayo no necesita privilegios ni rutas configurables en los scripts instalados.
for name in deploy/ssh-deploy.sh deploy/v2/deploy.sh deploy/v2/build.sh; do
  sed -E "s|https://github.com/squai-org/content-engine.git|$origin|g;
    s#/(etc/|opt/|var/|run/|usr/local/libexec/)#$tmp/\1#g;
    s/install -o root -g root/install/" "$name" > "$config/${name##*/}"
done
git init -q -b main "$origin"
git -C "$origin" config user.name CI
git -C "$origin" config user.email ci@example.invalid
git -C "$origin" commit -qm anterior --allow-empty
old=$(git -C "$origin" rev-parse HEAD)
git -C "$origin" switch -qc v2
git -C "$origin" commit -qm lateral --allow-empty
side=$(git -C "$origin" rev-parse HEAD)
git -C "$origin" switch -q main
mkdir -p "$origin/deploy/v2"
cp "$config/Caddyfile.main" "$origin/deploy/v2/"
git -C "$origin" add .
git -C "$origin" commit -qm raíz
sha=$(git -C "$origin" rev-parse HEAD)
mkdir -p "$base/releases/$sha/browsers" "$base/releases/$sha/node_modules/playwright-core"
echo "COMMIT_SHA=$sha" > "$base/releases/$sha/release.env"
echo 'navegador' > "$base/releases/$sha/browsers/instalado"
echo '{}' > "$base/releases/$sha/node_modules/playwright-core/browsers.json"
ln -s "releases/$sha" "$base/current"

cat > "$tmp/bin/simular" <<'SH'
#!/usr/bin/env bash
set -eu
case "${0##*/}" in
  sudo)
    [[ $1 == -n && $2 == "$config/deploy.sh" ]]
    shift
    exec bash "$@"
    ;;
  systemd-run)
    [[ ${@: -3:1} == "$config/build.sh" && ! -e "$HOME/stopped" ]]
    exec bash "${@: -3}"
    ;;
  id) echo builder-v2 ;;
  npm)
    case "$1" in
      ci)
        mkdir -p node_modules/{.bin,playwright-core}
        echo '{}' > node_modules/playwright-core/browsers.json
        printf '#!/bin/sh\ntest -s browsers/instalado\n' > node_modules/.bin/playwright-core
        chmod +x node_modules/.bin/playwright-core
        ;;
      run)
        [[ $PUBLIC_URL == https://contenido.squai.io ]]
        mkdir -p dist/web
        echo '<link href="/assets/app.css"><script src="/assets/app.js"></script>' > dist/web/index.html
        ;;
    esac
    ;;
  systemctl)
    case "$1 $2" in
      'show -p')
        if [[ ${!#} == content-engine.service && ! -e "$HOME/v1-stopped" ]]; then echo active; else echo inactive; fi
        ;;
      'disable --now')
        [[ $3 == content-engine.service ]]
        test -e "$HOME/verified"
        touch "$HOME/v1-stopped"
        ;;
      'stop content-engine-v2') touch "$HOME/stopped" ;;
      'start content-engine-v2') rm -f "$HOME/stopped" ;;
      'reload caddy')
        if [[ ${BAD_RESTORE:-false} == true ]] && cmp -s "$config/Caddyfile" "$etc/caddy/Caddyfile"; then
          touch "$HOME/restore-failed"
          exit 1
        fi
        cp "$etc/caddy/Caddyfile" "$HOME/reloaded"
        ;;
      *) exit 2 ;;
    esac
    ;;
  curl)
    if [[ ${!#} == http://127.0.0.1:8787/api/health ]]; then
      test ! -e "$HOME/v1-stopped"
      printf '{"ok":true,"busy":%s}\n' "${V1_BUSY:-false}"
      exit 0
    fi
    release=$(basename "$(readlink "$base/current")")
    prefix=/v2
    if [[ $release == main-* ]]; then prefix=/; fi
    if [[ $release == "${BAD_RELEASE:-}" ]]; then prefix=/incorrecta; fi
    if [[ ${!#} == https://contenido.squai.io/api/health ]]; then
      test ! -e "$HOME/v1-stopped"
      test -e "$HOME/reloaded"
      cmp "$config/Caddyfile.main" "$HOME/reloaded"
      if [[ ${BAD_PROXY:-false} == true ]]; then exit 1; fi
      touch "$HOME/verified"
    fi
    printf '{"ok":true,"busy":false,"base":"%s","commit":"%s","deploymentPaused":%s}\n' \
      "$prefix" "${release#main-}" "${PAUSED:-true}"
    ;;
  sleep|runuser) exit 0 ;;
  *) exit 2 ;;
esac
SH
chmod +x "$tmp/bin/simular"
for tool in sudo systemd-run id npm systemctl curl sleep runuser; do
  ln -s simular "$tmp/bin/$tool"
done
request() { SSH_ORIGINAL_COMMAND="$1" bash "$config/ssh-deploy.sh"; }
reject() {
  if request "$1"; then echo "Orden inesperadamente aceptada: $1" >&2; exit 1; fi
}
SSH_ORIGINAL_COMMAND="$old" bash "$config/ssh-deploy.sh" --check
reject "main:$sha"
reject "manual:$sha"
touch "$etc/content-engine-main.enabled"
reject "$sha"
reject "main:$side"
reject "main:$old"
reject "manual:$old"
reject "manual:$sha"
PAUSED=false reject "main:$sha"
V1_BUSY=true reject "main:$sha"
# Una publicación en curso siempre bloquea. La vencida solo bloquea al programador activo con conexión.
sqlite3 "$state/content.db" "UPDATE items SET status='publicando'"
reject "main:$sha"
sqlite3 "$state/content.db" "UPDATE items SET status='aprobada'; UPDATE channels SET token='conectada'"
sqlite3 "$v1/content.db" "UPDATE channels SET token='conectada'"
reject "main:$sha"
sqlite3 "$v1/content.db" "UPDATE channels SET token=''"
test "$(readlink "$base/current")" = "releases/$sha"
test ! -e "$HOME/reloaded"
BAD_PROXY=true BAD_RESTORE=true reject "main:$sha"
test -e "$HOME/restore-failed"
test ! -e "$HOME/v1-stopped"
test ! -e "$HOME/stopped"
cmp "$config/Caddyfile.main" "$HOME/reloaded"
test "$(readlink "$base/current")" = "releases/main-$sha"
# Simular la recuperación manual de Caddy y del enlace antes de repetir el corte.
cp "$config/Caddyfile" "$HOME/reloaded"
ln -sfn "releases/$sha" "$base/current"
rm "$tmp/var/backups/content-engine-v2/failed-main-$sha"
BAD_PROXY=true reject "main:$sha"
cmp "$config/Caddyfile" "$HOME/reloaded"
test ! -e "$HOME/v1-stopped"
test ! -e "$HOME/stopped"
cmp "$config/Caddyfile" "$etc/caddy/Caddyfile"
test "$(readlink "$base/current")" = "releases/$sha"
rm "$tmp/var/backups/content-engine-v2/failed-main-$sha"
request "main:$sha"
test -e "$HOME/v1-stopped"
sqlite3 "$state/content.db" "UPDATE channels SET token=''"
export PAUSED=false
test "$(readlink "$base/current")" = "releases/main-$sha"
cmp "$config/Caddyfile.main" "$etc/caddy/Caddyfile"
test -e "$HOME/reloaded"
test -s "$tmp/var/backups/content-engine-v2/predeploy.tar"
bash "$config/deploy.sh"
git -C "$origin" commit -qm siguiente --allow-empty
next=$(git -C "$origin" rev-parse HEAD)
reject "main:$sha"
# El mismo problema impide tanto escribir el respaldo como crear el marcador de fallo.
backups="$tmp/var/backups/content-engine-v2"
mv "$backups" "$backups.saved"
touch "$backups"
reject "main:$next"
test ! -e "$HOME/stopped"
test "$(readlink "$base/current")" = "releases/main-$sha"
rm "$backups"
mv "$backups.saved" "$backups"
export BAD_RELEASE=main-$next
reject "main:$next"
test -e "$tmp/var/backups/content-engine-v2/failed-main-$next"
test "$(readlink "$base/current")" = "releases/main-$sha"
test ! -e "$HOME/stopped"
