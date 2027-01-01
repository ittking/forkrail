#!/usr/bin/env bash
# Builds Orbit.dmg signed and notarized (build-app.sh) and adds it to the published release of
# this checkout's version, as Orbit.dmg with its .sha256: for a release published before the
# Mac app (publish.sh adds it to new ones). Its link for the newest release is
# https://orbit.oopc.cc/download/mac, a redirect to
# https://github.com/ittking/orbit/releases/latest/download/Orbit.dmg.
#
#   ORBIT_NOTARY_PROFILE=<profile> deploy/macos/publish-app.sh
#
# ORBIT_SIGN_IDENTITY defaults to this Mac's first "Developer ID Application" identity.
# REPO defaults to ittking/orbit. Needs gh, signed in, allowed to upload to its releases.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REPO="${REPO:-ittking/orbit}"

die() { echo "$*" >&2; exit 1; }

: "${ORBIT_NOTARY_PROFILE:?set ORBIT_NOTARY_PROFILE to a notarytool keychain profile}"
if [ -z "${ORBIT_SIGN_IDENTITY:-}" ]; then
  ORBIT_SIGN_IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)"
  [ -n "$ORBIT_SIGN_IDENTITY" ] || die "this Mac has no Developer ID Application identity"
fi
export ORBIT_SIGN_IDENTITY ORBIT_NOTARY_PROFILE
command -v gh >/dev/null || die "needs gh"
version="$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/crates/cli/Cargo.toml" | head -1)"
gh release view "v$version" --repo "$REPO" >/dev/null || die "$REPO has no release v$version"

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
"$ROOT/deploy/macos/build-app.sh" "$out"
gh release upload "v$version" --repo "$REPO" --clobber "$out/Orbit.dmg" "$out/Orbit.dmg.sha256"
echo "==> done: Orbit.dmg is in v$version: https://github.com/$REPO/releases/latest/download/Orbit.dmg" >&2
