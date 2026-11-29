#!/bin/sh
set -e
cd "$(dirname "$0")/.."
export ORG_GRADLE_PROJECT_piLinux=true
export ORG_GRADLE_PROJECT_piSide=linux
export ORG_GRADLE_PROJECT_piSideLabel="pi Linux"
OUT="${1:-/tmp/pi-mobile-linux-side.apk}"
./scripts/build-android.sh
mv pi-mobile.apk "$OUT"
echo "built $OUT: dev.geminixiang.pimobile.linux, pi-mobile $(git rev-parse --short HEAD)$(git diff --quiet HEAD || echo -dirty), pi-linux $(cat android/app/build/pi-linux.txt), sha256 $(shasum -a 256 "$OUT" | cut -d' ' -f1)"
