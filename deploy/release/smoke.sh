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
# Tools are published only after this test passes. Use the exact packs
# built in this job, outside ProtectHome and PrivateTmp.
tools=$(sudo mktemp -d /opt/orbit-smoke.XXXXXX)
trap 'sudo rm -rf "$tools"; rm -rf "$tmp"' EXIT
sudo chmod 755 "$tools"
sudo install -m644 dist/tools/* "$tools/"
if ! sudo env ORBIT_TOOLS_FROM="$tools" ORBIT_SERVER_RELEASE="$pack" ORBIT_ADDRESS=192.0.2.10 ORBIT_ACME_STAGING=1 \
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
# Exercise the private VPS build path without a cloud account, DNS or an external app.
mkdir "$tmp/example"
printf '<!doctype html><title>Orbit VPS probe</title>\n' > "$tmp/example/index.html"
if ! sudo /usr/local/bin/orbit deploy "$tmp/example" --prod --project orbitprobe >"$tmp/deploy" 2>&1; then
  echo "Local sample deployment failed" >&2
  tail -40 "$tmp/deploy" | sed -E 's@https?://[^[:space:]]+@[url]@g; s@[A-Za-z0-9_+=/-]{32,}@[redacted]@g' >&2
  sudo journalctl -u 'orbit-box-*.service' -n 50 --no-pager -o cat |
    grep -Ei 'failed|GLIBC|exit|killed|memory|not found|permission|panic|denied|error' |
    sed -E 's@https?://[^[:space:]]+@[url]@g; s@[A-Za-z0-9_+=/-]{32,}@[redacted]@g' >&2 || true
  exit 1
fi
curl --noproxy '*' -fsS --retry 6 --retry-delay 2 --retry-all-errors --max-time 15 \
  -H 'Host: orbitprobe.apps.example.invalid' http://198.18.0.1:9005/ -o "$tmp/result"
grep -q 'Orbit VPS probe' "$tmp/result"
sudo bash deploy/server/uninstall.sh
test ! -e /etc/orbit
test ! -e /usr/local/bin/orbit
