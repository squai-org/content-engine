#!/usr/bin/env bash
set -euo pipefail
scripts="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
source "$scripts/release.sh"
TARGET="${1:-origin/${BRANCH:-main}}"

ensure_ffmpeg() {
  if { command -v ffmpeg && command -v ffprobe; } >/dev/null || { [ -x /usr/local/bin/ffmpeg ] && [ -x /usr/local/bin/ffprobe ]; }; then
    return 0
  fi
  if command -v apt-get >/dev/null; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg && return 0
  fi
  local arch tmp
  case "$(uname -m)" in
    aarch64 | arm64) arch=linuxarm64 ;;
    *) arch=linux64 ;;
  esac
  tmp="$(mktemp -d)"
  if curl -fsSL "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-$arch-gpl.tar.xz" -o "$tmp/ffmpeg.tar.xz" &&
    tar -xJf "$tmp/ffmpeg.tar.xz" -C "$tmp" --strip-components=2 --wildcards '*/bin/ffmpeg' '*/bin/ffprobe'; then
    install -m 755 "$tmp/ffmpeg" "$tmp/ffprobe" /usr/local/bin/
    if command -v restorecon >/dev/null; then
      restorecon /usr/local/bin/ffmpeg /usr/local/bin/ffprobe || true
    fi
  else
    echo "No pude instalar ffmpeg. Los reels no se exportarán hasta instalarlo." >&2
  fi
  rm -rf "$tmp"
}

ensure_build_tools() {
  if command -v cmake >/dev/null && command -v c++ >/dev/null && command -v make >/dev/null; then
    return 0
  fi
  if command -v apt-get >/dev/null; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y cmake g++ make
  elif command -v dnf >/dev/null; then
    dnf install -y cmake gcc-c++ make
  fi || echo "No pude instalar cmake y el compilador. La transcripción de videos no funcionará." >&2
}

ensure_ffmpeg
ensure_build_tools

previous="$(as_app git -C "$APP_DIR" rev-parse HEAD)"
as_app git -C "$APP_DIR" fetch --prune origin
wait_idle
systemctl stop "$SERVICE"
first_install=false
if [[ ! -e "$DATA_DIR/content.db" && ! -e "$DATA_DIR/workspace" && ! -e "$DATA_DIR/media" ]]; then
  first_install=true
  echo "Primera instalación, sin datos para respaldar."
else
  if ! bash "$scripts/backup.sh" --predeploy "$previous"; then
    echo "Falló el respaldo. Se cancela el deploy." >&2
    systemctl start "$SERVICE"
    exit 1
  fi
fi
if as_app git -C "$APP_DIR" checkout --detach "$TARGET" && build && activate; then
  echo "Desplegado $(as_app git -C "$APP_DIR" rev-parse --short=9 HEAD)"
  exit 0
fi

echo "Falló el deploy de $TARGET." >&2
systemctl stop "$SERVICE"
if [[ "$first_install" == false ]]; then
  restore automatic
fi
exit 1
