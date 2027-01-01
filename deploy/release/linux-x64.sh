#!/usr/bin/env bash
# Native Ubuntu 24.04 build. The six binaries must come from this checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=${1:?expected CLI version}
out=${2:-"$PWD/dist"}
[[ $(uname -s)-$(uname -m) == Linux-x86_64 ]]
test "$(target/release/orbit --version)" = "orbit $version"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$out"
mkdir "$out/tools" "$work/cli"
python3 deploy/server/base.py "$work/base" x86_64
mv "$work/base/base.tgz" "$work/base.tgz"
rm -rf "$work/base"
python3 deploy/server/tools.py "$work/tools" "$out/tools" x86_64
rm -rf "$work/tools"
bash deploy/server/web.sh x86_64 "$PWD/target/release" "$PWD/web" "$work/web.tgz"
bash deploy/server/pack.sh x86_64 "$PWD/target/release" "$work/base.tgz" \
  "$out/tools/tools-x86_64.json" "$work/web.tgz" "$out"
rm "$out/orbit-server-linux-x86_64.tar.gz.sha256" "$out/tools/tools-x86_64.json"
install -m755 target/release/orbit "$work/cli/"
cp LICENSE NOTICE "$work/cli/"
tar -xzOf "$work/web.tgz" THIRD-PARTY-NOTICES.txt > "$work/cli/THIRD-PARTY-NOTICES.txt"
tar --no-xattrs -C "$work/cli" -czf "$out/orbit-x86_64-unknown-linux-gnu.tar.gz" orbit LICENSE NOTICE THIRD-PARTY-NOTICES.txt
python3 deploy/release/artifacts.py server-installer deploy/server/install.sh "$out/server-install.sh"
python3 deploy/release/artifacts.py installer deploy/release/install.sh "$out/install.sh"
python3 deploy/release/artifacts.py metadata "$out" "$version" "$(git rev-parse HEAD)"
python3 deploy/release/artifacts.py check "$out" "$version" "$(git rev-parse HEAD)"
