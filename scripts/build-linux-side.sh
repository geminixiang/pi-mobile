#!/bin/sh
set -e
cd "$(dirname "$0")/.."
export PI_LINUX_DIR="${PI_LINUX_DIR:-$HOME/github/pi-linux/build/embed-wt/build/embed-artifact}"
export ORG_GRADLE_PROJECT_piSide=linux
export ORG_GRADLE_PROJECT_piSideLabel="pi Linux"
OUT="${1:-/tmp/pi-mobile-linux-side.apk}"
[ -f "$PI_LINUX_DIR/pi-linux-embed.json" ] || { echo "no pi-linux embed artifact at $PI_LINUX_DIR (set PI_LINUX_DIR)" >&2; exit 1; }
./scripts/build-android.sh
mv pi-mobile.apk "$OUT"
REVISION=$(node -p 'const m = require(process.argv[1]); m.revision + (m.dirty ? "-dirty" : "")' "$PI_LINUX_DIR/pi-linux-embed.json")
echo "built $OUT: dev.geminixiang.pimobile.linux, pi-mobile $(git rev-parse --short HEAD)$(git diff --quiet HEAD || echo -dirty), pi-linux $REVISION, sha256 $(shasum -a 256 "$OUT" | cut -d' ' -f1)"
