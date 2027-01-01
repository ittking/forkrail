#!/usr/bin/env bash
# Run only on a disposable GitHub-hosted VM, without credentials or live DNS.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ! -e /etc/orbit ]]
cd "$(dirname "$0")/../.."
version=$(python3 deploy/release/artifacts.py version)
pack="$PWD/dist/orbit-server-linux-x86_64.tar.gz"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Use reserved test domains. Do not put a first-login link in the runner log.
if ! sudo env ORBIT_SERVER_RELEASE="$pack" ORBIT_ADDRESS=192.0.2.10 ORBIT_ACME_STAGING=1 \
  ORBIT_APPS_DOMAIN=apps.example.invalid ORBIT_PUBLIC_ORIGIN=https://orbit.example.invalid \
  ORBIT_CONSOLE_ORIGIN=https://console.orbit.example.invalid \
  bash dist/server-install.sh >"$tmp/install" 2>&1; then
  sed -E 's@/sign-in#[^[:space:]]+@/sign-in#[redacted]@g' "$tmp/install" | tail -50
  exit 1
fi
sudo systemctl disable --now orbit-auto-update.timer
for service in helper server router; do systemctl is-active "orbit-$service"; done
[[ $(/usr/local/bin/orbit --version) == "orbit $version" ]]
sudo /usr/local/bin/orbit sign-in > "$tmp/link" 2>"$tmp/link-errors"
grep -q '^https://console.orbit.example.invalid/sign-in#' "$tmp/link"
sudo bash deploy/server/uninstall.sh
test ! -e /etc/orbit
test ! -e /usr/local/bin/orbit
