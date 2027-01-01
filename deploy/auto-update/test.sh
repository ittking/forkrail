#!/usr/bin/env bash
# Exercise the decisions without invoking any production service or touching /var/lib.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{current,previous,state}
sed -e 's|^state=.*|state=$tmp/state|' -e 's|^releases=.*|releases=$tmp|' update.sh > "$tmp/run"
export tmp ORBIT_CONSOLE_ORIGIN=https://console.test.invalid
if ! command -v flock >/dev/null; then flock() { :; }; export -f flock; fi
if ! command -v dpkg >/dev/null; then
  dpkg() { [[ "$1" == --compare-versions && "$3" == gt ]] && python3 -c 'import sys; raise SystemExit(not tuple(map(int,sys.argv[1].split("."))) > tuple(map(int,sys.argv[2].split("."))))' "$2" "$4"; }
  export -f dpkg
fi
sleep() { :; }
systemctl() { return 0; }
curl() {
  if [[ $* == *latest* ]]; then
    printf '{"version":"%s","servers":true}\n' "$candidate"
  elif [[ -z ${ORBIT_CONSOLE_ORIGIN:-} ]]; then
    [[ $* == *"--connect-to 203.0.113.5:4747:127.0.0.1:4747 --insecure"* &&
       $* == *"https://203.0.113.5:4747/sign-in"* ]] || return 1
    echo 200
  elif [[ $* != *"--connect-to console.test.invalid:443:127.0.0.1:443"* || $* != *"https://console.test.invalid/sign-in"* || $* == *"--insecure"* ]]; then
    return 1
  elif [[ $scenario == preflight ]]; then
    echo 503
  elif [[ $scenario == unhealthy && $(cat "$tmp/current/version") == 1.0.1 ]]; then
    echo 503
  else echo 200; fi
}
orbit() {
  if [[ $1 == --version ]]; then echo "orbit $(cat "$tmp/current/version")"; return; fi
  echo "$*" >> "$tmp/calls"
  if [[ $3 == --back ]]; then
    cp "$tmp/previous/version" "$tmp/current/version"
  elif [[ $scenario == rejected ]]; then return 1
  else
    cp "$tmp/current/version" "$tmp/previous/version"
    echo "$4" > "$tmp/current/version"
  fi
}
export -f sleep systemctl curl orbit
export scenario=normal candidate=1.0.0
echo 1.0.0 > "$tmp/current/version"
bash "$tmp/run"
candidate=0.9.0
bash "$tmp/run"
test ! -e "$tmp/calls"
candidate=1.0.1
scenario=preflight
if bash "$tmp/run"; then exit 1; fi
test ! -e "$tmp/calls"
test ! -e "$tmp/state/blocked-1.0.1"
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

candidate=1.0.3
ORBIT_CONSOLE_ORIGIN= ORBIT_ADDRESS=203.0.113.5 bash "$tmp/run"
test "$(cat "$tmp/current/version")" = 1.0.3

printf "Orbit updater tests passed\n"
