#!/usr/bin/env bash
set -euo pipefail
router_ip="${ORBIT_UPDATE_ROUTER_IP:-127.0.0.1}"
tls_options=()
if [[ -n ${ORBIT_CONSOLE_ORIGIN:-} ]]; then
  [[ $ORBIT_CONSOLE_ORIGIN =~ ^https://([a-z0-9.-]+)/?$ ]] || {
    echo "Invalid Orbit console origin" >&2
    exit 1
  }
  host="${BASH_REMATCH[1]}"
  origin="https://$host"
  port=443
else
  host="${ORBIT_ADDRESS:-}"
  [[ $host =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || {
    echo "Missing local Orbit server address" >&2
    exit 1
  }
  port=4747
  origin="https://$host:$port"
  # The self-hosted IP endpoint can have a self-signed certificate. Probe the local router
  # without sending credentials or following redirects.
  tls_options=(--insecure)
fi
export ORBIT_RELEASES=https://github.com/ittking/orbit/releases
state=/var/lib/orbit-auto-update
releases=/var/lib/orbit/releases
exec 9>"$state/lock"
flock -n 9 || exit 0
healthy() {
  systemctl is-active --quiet orbit-helper &&
  systemctl is-active --quiet orbit-server &&
  systemctl is-active --quiet orbit-router &&
  [[ $(curl -fsS --max-time 6 --noproxy '*' --connect-to "$host:$port:$router_ip:$port" ${tls_options[@]+"${tls_options[@]}"} \
        -o /dev/null -w '%{http_code}' "$origin/sign-in") == 200 ]]
}
ready() {
  for i in {1..12}; do
    if healthy; then return 0; fi
    sleep 5
  done
  return 1
}
version() { orbit --version | awk '{print $2}'; }
valid_version() { [[ $1 =~ ^(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$ ]]; }
kept_version() { if [[ -r "$releases/$1/version" ]]; then head -n1 "$releases/$1/version"; fi; }
old=$(version)
valid_version "$old" && [[ "$old" == "$(kept_version current)" ]] || {
  echo "Orbit's active binary and retained release are not consistent" >&2
  exit 1
}
new=$(curl --proto '=https' --proto-redir '=https' -fsSL --max-time 45 --retry 2 "$ORBIT_RELEASES/latest/download/orbit-latest.json" |
  python3 -c 'import json,sys; j=json.load(sys.stdin); print(j["version"] if j["servers"] is True else "")')
valid_version "$new" || { echo "Latest does not advertise a stable Orbit server release" >&2; exit 1; }
echo "Installed $old, latest $new"
dpkg --compare-versions "$new" gt "$old" || exit 0
if [[ -e "$state/blocked-$new" ]]; then echo "Blocked $new after failed upgrade"; exit 1; fi
healthy || { echo "Preflight failed"; exit 1; }
# The CLI verifies the signed version-specific checksum before invoking setup.
touch "$state/blocked-$new"
upgrade() {
  # A first-login URL may appear in setup output. Keep it out of journald.
  orbit upgrade --yes "$@" 2>&1 | sed -E 's@/sign-in(#[^[:space:]]+|\?[^[:space:]]+)@/sign-in[redacted]@g'
}
if upgrade --to "$new" && [[ $(version) == "$new" ]] && ready; then
  rm -f "$state/blocked-$new"
  echo "Healthy after upgrade to $new"
  exit 0
fi
echo "Upgrade failed, blocking $new"
# setup can already have rolled itself back. Never roll back twice.
if [[ $(kept_version current) == "$new" && $(kept_version previous) == "$old" ]]; then
  upgrade --back || echo "Orbit rollback failed" >&2
fi
[[ $(version) == "$old" ]] && ready && echo "Healthy on $old"
exit 1
