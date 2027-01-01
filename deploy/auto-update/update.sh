#!/usr/bin/env bash
set -euo pipefail
: "${DASHBOARD_HOST:?set DASHBOARD_HOST}"
: "${ROUTER_IP:?set ROUTER_IP}"
export FORKRAIL_RELEASES=https://github.com/ittking/forkrail/releases
state=/var/lib/forkrail-auto-update
releases=/var/lib/forkrail/releases
exec 9>"$state/lock"
flock -n 9 || exit 0
healthy() {
  systemctl is-active --quiet forkrail-helper &&
  systemctl is-active --quiet forkrail-server &&
  systemctl is-active --quiet forkrail-router &&
  [[ $(curl -fsS --max-time 6 --resolve "$DASHBOARD_HOST:443:$ROUTER_IP" \
        -o /dev/null -w '%{http_code}' "https://$DASHBOARD_HOST/sign-in") == 200 ]]
}
ready() {
  for i in {1..12}; do
    if healthy; then return 0; fi
    sleep 5
  done
  return 1
}
version() { forkrail --version | awk '{print $2}'; }
old=$(version)
[[ "$old" == "$(cat "$releases/current/version")" ]]
new=$(curl -fsSL --max-time 45 --retry 2 "$FORKRAIL_RELEASES/latest/download/forkrail-latest.json" |
  python3 -c 'import json,sys; j=json.load(sys.stdin); print(j["version"] if j["servers"] is True else "")')
[[ $new =~ ^[0-9]{1,8}\.[0-9]{1,8}\.[0-9]{1,8}$ ]]
echo "Installed $old, latest $new"
dpkg --compare-versions "$new" gt "$old" || exit 0
if [[ -e "$state/blocked-$new" ]]; then echo "Blocked $new after failed upgrade"; exit 1; fi
healthy || { echo "Preflight failed"; exit 1; }
# The CLI verifies the signed version-specific checksum before invoking setup.
touch "$state/blocked-$new"
upgrade() {
  # A first-login URL may appear in setup output. Keep it out of journald.
  forkrail upgrade --yes "$@" 2>&1 | sed -E 's@/sign-in#[^[:space:]]+@/sign-in#[redacted]@g'
}
if upgrade --to "$new" && [[ $(version) == "$new" ]] && ready; then
  rm -f "$state/blocked-$new"
  echo "Healthy after upgrade to $new"
  exit 0
fi
echo "Upgrade failed, blocking $new"
# setup can already have rolled itself back. Never roll back twice.
if [[ $(cat "$releases/current/version") == "$new" && $(cat "$releases/previous/version") == "$old" ]]; then
  upgrade --back
fi
[[ $(version) == "$old" ]] && ready && echo "Healthy on $old"
exit 1
