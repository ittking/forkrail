#!/usr/bin/env bash
# Exercise the decisions without invoking any production service or touching /var/lib.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{current,previous,state}
sed -e 's|^state=.*|state=$tmp/state|' -e 's|^releases=.*|releases=$tmp|' update.sh > "$tmp/run"
export tmp DASHBOARD_HOST=test.invalid ROUTER_IP=127.0.0.1
sleep() { :; }
systemctl() { return 0; }
curl() {
  if [[ $* == *latest* ]]; then
    printf '{"version":"%s","servers":true}\n' "$candidate"
  elif [[ $scenario == unhealthy && $(cat "$tmp/current/version") == 1.0.1 ]]; then
    echo 503
  else echo 200; fi
}
forkrail() {
  if [[ $1 == --version ]]; then echo "forkrail $(cat "$tmp/current/version")"; return; fi
  echo "$*" >> "$tmp/calls"
  if [[ $3 == --back ]]; then
    cp "$tmp/previous/version" "$tmp/current/version"
  elif [[ $scenario == rejected ]]; then return 1
  else
    cp "$tmp/current/version" "$tmp/previous/version"
    echo "$4" > "$tmp/current/version"
  fi
}
export -f sleep systemctl curl forkrail
export scenario=normal candidate=1.0.0
echo 1.0.0 > "$tmp/current/version"
bash "$tmp/run"
candidate=0.9.0
bash "$tmp/run"
test ! -e "$tmp/calls"
candidate=1.0.1
scenario=rejected
if bash "$tmp/run"; then exit 1; fi
if bash "$tmp/run"; then exit 1; fi
test "$(wc -l < "$tmp/calls")" -eq 1
rm "$tmp/state/blocked-1.0.1"
scenario=unhealthy
if bash "$tmp/run"; then exit 1; fi
grep -q 'upgrade --yes --back' "$tmp/calls"
test "$(cat "$tmp/current/version")" = 1.0.0
test -e "$tmp/state/blocked-1.0.1"
candidate=1.0.2
scenario=normal
bash "$tmp/run"
test "$(cat "$tmp/current/version")" = 1.0.2
test ! -e "$tmp/state/blocked-1.0.2"
