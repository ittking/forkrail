#!/usr/bin/env bash
# Local smoke tests. A temporary filesystem and fixtures replace all server and network access.
set -euo pipefail
cd "$(dirname "$0")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/etc"
sed -e 's|^ETC=/etc/orbit$|ETC="$TEST_ETC"|' settings.sh > "$tmp/settings.sh"
ip() { printf '1.1.1.1 dev test src 203.0.113.5\n'; }
export -f ip
export TEST_ETC="$tmp/etc"
env -u ORBIT_APPS_DOMAIN -u ORBIT_BASE_DOMAIN -u ORBIT_PUBLIC_ORIGIN -u ORBIT_CONSOLE_ORIGIN \
  bash "$tmp/settings.sh"
for file in server.env cli.env router.env; do
  grep -Fxq 'ORBIT_APPS_DOMAIN=orbit.internal' "$TEST_ETC/$file"
  grep -Fxq 'ORBIT_BASE_DOMAIN=orbit.internal' "$TEST_ETC/$file"
  grep -Fxq 'ORBIT_PUBLIC_ORIGIN=' "$TEST_ETC/$file"
  grep -Fxq 'ORBIT_CONSOLE_ORIGIN=' "$TEST_ETC/$file"
  if grep -Fq 'oopc.cc' "$TEST_ETC/$file"; then exit 1; fi
done
cp "$TEST_ETC/keys.env" "$tmp/keys"
ORBIT_BASE_DOMAIN=apps.example.com bash "$tmp/settings.sh"
grep -Fxq 'ORBIT_APPS_DOMAIN=apps.example.com' "$TEST_ETC/server.env"
grep -Fxq 'ORBIT_CONSOLE_ORIGIN=' "$TEST_ETC/cli.env"
reject() { if "$@" bash "$tmp/settings.sh" 2>/dev/null; then exit 1; fi; }
reject env ORBIT_CONSOLE_ORIGIN=https://console.example.com
reject env ORBIT_APPS_DOMAIN=other.example.com ORBIT_BASE_DOMAIN=apps.example.com
for invalid in http://console.example.com https://console.example.com/path https://console.example.com:8443 https://console.test https://console.apps.example.com https://example.com; do
  reject env ORBIT_PUBLIC_ORIGIN=https://orbit.example.com ORBIT_CONSOLE_ORIGIN="$invalid"
done
ORBIT_APPS_DOMAIN=apps.oopc.cc ORBIT_PUBLIC_ORIGIN=https://orbit.oopc.cc/ \
  ORBIT_CONSOLE_ORIGIN=https://console.orbit.oopc.cc bash "$tmp/settings.sh"
bash "$tmp/settings.sh"
cmp -s "$tmp/keys" "$TEST_ETC/keys.env"
grep -Fxq 'ORBIT_BASE_DOMAIN=apps.oopc.cc' "$TEST_ETC/server.env"
grep -Fxq 'ORBIT_PUBLIC_ORIGIN=https://orbit.oopc.cc' "$TEST_ETC/server.env"
grep -Fxq 'ORBIT_CONSOLE_ORIGIN=https://console.orbit.oopc.cc' "$TEST_ETC/cli.env"
ORBIT_APPS_DOMAIN=none ORBIT_PUBLIC_ORIGIN= ORBIT_CONSOLE_ORIGIN= bash "$tmp/settings.sh"
grep -Fxq 'ORBIT_BASE_DOMAIN=orbit.internal' "$TEST_ETC/server.env"
if grep -Fq 'oopc.cc' "$TEST_ETC/server.env" "$TEST_ETC/cli.env"; then exit 1; fi

# The native first-login link never reuses a destination returned by the CLI.
sed -n '/^# Use the explicitly configured console/,$p' setup.sh > "$tmp/show-login.sh"
(
  address=203.0.113.5
  console_origin=
  token_fixture="$(printf '%064d' 0)"
  export address console_origin token_fixture
  curl() { :; }
  orbit() { printf 'https://console.orbit.oopc.cc/sign-in#%s\n' "$token_fixture"; }
  start_updates() { :; }
  mark() { printf '::%s\n' "$*"; }
  say() { :; }
  export -f curl orbit start_updates mark say
  bash "$tmp/show-login.sh" > "$tmp/local-login"
  grep -Fxq "::link https://$address:4747/sign-in#$token_fixture" "$tmp/local-login"
  if grep -Fq 'oopc.cc' "$tmp/local-login"; then exit 1; fi
  console_origin=https://console.example.com console_host=console.example.com \
    bash "$tmp/show-login.sh" > "$tmp/custom-login"
  grep -Fxq "::link https://console.example.com/sign-in#$token_fixture" "$tmp/custom-login"
)

# A disposable release key signs the exact checksum bytes. Nothing is fetched.
mkdir "$tmp/bundle"
umask 077
openssl genpkey -algorithm Ed25519 -out "$tmp/key.pem" 2>/dev/null
ORBIT_RELEASE_KEY="$(openssl pkey -in "$tmp/key.pem" -pubout -outform DER | tail -c 32 | openssl base64 -A)"
export ORBIT_RELEASE_KEY
printf '%064d  orbit-server-1.0.0-linux-x86_64.tar.gz\n' 0 > "$tmp/bundle/checksum"
openssl pkeyutl -sign -inkey "$tmp/key.pem" -rawin -in "$tmp/bundle/checksum" | openssl base64 -A > "$tmp/bundle/sig"
printf '\n' >> "$tmp/bundle/sig"
sed '$d' install.sh > "$tmp/installer-functions.sh"
(
  . "$tmp/installer-functions.sh"
  fixtures="$tmp/bundle"
  mkdir "$tmp/download"
  tmp="$tmp/download"
  arch=x86_64
  url=https://release.test.invalid/orbit-server-linux-x86_64.tar.gz
  curl() {
    while [ "$#" -gt 2 ]; do shift; done
    case "$2" in
      *.sig.b64) cp "$fixtures/sig" "$2" ;;
      */checksum) cp "$fixtures/checksum" "$2" ;;
      *) return 1 ;;
    esac
  }
  ORBIT_VERSION=1.0.0
  signed_digest
  test "$want" = "$(printf '%064d' 0)"
  if (ORBIT_VERSION=1.0.1; signed_digest) 2>/dev/null; then exit 1; fi
  printf '%064d  orbit-server-1.0.0-linux-x86_64.tar.gz\n' 1 > "$fixtures/checksum"
  if (signed_digest) 2>/dev/null; then exit 1; fi
)
printf 'Orbit settings and signature tests passed\n'
