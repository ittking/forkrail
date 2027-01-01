#!/usr/bin/env bash
# Linux x86_64 release for the native Ubuntu 24.04 server.
set -euo pipefail
cd "$(dirname "$0")/../.."
version=${1:?expected CLI version}
test "$(target/release/forkrail --version)" = "forkrail $version"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir dist "$work/server" "$work/cli"
# Pin the base filesystem and tool manifest. Build the UI from this commit.
curl -fsSL --retry 3 https://github.com/ittking/forkrail/releases/download/v0.6.6/forkrail-server-linux-x86_64.tar.gz -o "$work/base.tar.gz"
echo "b319e3906144bfbbd68a0a67c39d2ce1d3904b92f66756c9afd3f1eecb7171d1  $work/base.tar.gz" | sha256sum -c
tar -C "$work/server" -xzf "$work/base.tar.gz" ./base.tgz ./tools.json
bash deploy/server/web.sh x86_64 "$PWD/target/release" "$PWD/web" "$work/server/web.tgz"
tar -xzOf "$work/server/web.tgz" THIRD-PARTY-NOTICES.txt > "$work/server/THIRD-PARTY-NOTICES.txt"
bash deploy/server/image.sh x86_64 "$work/server"
for exe in forkrail forkrail-{helper,router,runtime,builder,server}; do
  file "target/release/$exe" | grep -q 'ELF 64-bit.*x86-64'
  install -m755 "target/release/$exe" "$work/server/"
done
for script in setup settings uninstall geoip; do
  bash -n "deploy/server/$script.sh"
  install -m755 "deploy/server/$script.sh" "$work/server/"
done
cp LICENSE NOTICE "$work/server/"
cp "$work/server/"{forkrail,LICENSE,NOTICE,THIRD-PARTY-NOTICES.txt} "$work/cli/"
tar -C "$work/server" -czf dist/forkrail-server-linux-x86_64.tar.gz .
tar -C "$work/cli" -czf dist/forkrail-x86_64-unknown-linux-gnu.tar.gz forkrail LICENSE NOTICE THIRD-PARTY-NOTICES.txt
cp deploy/release/install.sh dist/install.sh
cp deploy/server/install.sh dist/server-install.sh
git rev-parse HEAD > dist/base-commit.txt
jq -n --arg version "$version" --arg sha "$(git rev-parse HEAD)" \
  '{version:$version, notes:["ittking/forkrail Linux x86_64", $sha], monthly_usd:0, min_cli:"0.6.6", servers:true}' >dist/forkrail-latest.json
