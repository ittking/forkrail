#!/usr/bin/env bash
# Build the dashboard for servers of one processor, for pack.sh: `orbit-web-built`, in a .tar.gz.
#
#   deploy/server/web.sh x86_64|aarch64 BIN_DIR WEB_DIR OUT_TGZ [ORBIT]
#
# BIN_DIR holds the programs built for it (its orbit-runtime goes into the build), and WEB_DIR is
# the dashboard's checkout, taken at its HEAD. ORBIT is this checkout's `orbit` for the
# computer this runs on: target/release/orbit unless it's given.
#
# It's one build for every server, which each publishes with an id of its own (`orbit
# own-dashboard`): its settings come when it runs, so nothing of a server is in it. Beside it are the
# licences of what it and orbit's programs are built with, THIRD-PARTY-NOTICES.txt.
set -euo pipefail
[ $# = 4 ] || [ $# = 5 ] || { sed -n '2,11s/^# \{0,1\}//p' "$0" >&2; exit 2; }
arch="$1" bin="$2" web="$3" out="$4"
root="$(cd "$(dirname "$0")/../.." && pwd)"
orbit="${5:-$root/target/release/orbit}"
case "$arch" in x86_64 | aarch64) ;; *) echo "not a processor: $arch" >&2; exit 2 ;; esac
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/src" "$work/out"
# A vendored dashboard lives under web/ in the release commit. Also support a standalone checkout.
prefix=$(git -C "$web" rev-parse --show-prefix)
git -C "$(git -C "$web" rev-parse --show-toplevel)" archive --format=tar --prefix=orbit-web/ "HEAD:${prefix%/}" | tar -xf - -C "$work/src"
cat > "$work/request.json" <<JSON
{"id": "00000000", "project": "orbit-web", "target": "production", "base_domain": "orbit.invalid", "deployer": "orbit release"}
JSON
ORBIT_SERVER=1 ORBIT_SERVER_PROCESSOR="$arch" ORBIT_NO_SOURCE=1 ORBIT_BOOTSTRAP="$bin/orbit-runtime" \
  "$orbit" build "$work/src/orbit-web" --out "$work/out/orbit-web-built" --request "$work/request.json" >&2
[ ! -e "$work/out/orbit-web-built/source.zip" ] || { echo "the dashboard's build kept its source" >&2; exit 1; }
python3 -I "$root/deploy/release/notices.py" "$root" "$work/out/THIRD-PARTY-NOTICES.txt" "$work/src/orbit-web" >&2
tar --no-xattrs -C "$work/out" -czf "$out" orbit-web-built THIRD-PARTY-NOTICES.txt
ls -l "$out" >&2
