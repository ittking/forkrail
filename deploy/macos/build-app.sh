#!/usr/bin/env bash
# Orbit.app, the installer in a window of its own (deploy/macos/Orbit/main.swift), with the
# orbit CLI for Apple silicon and Intel inside it, and Orbit.dmg to download it in.
#
#   deploy/macos/build-app.sh OUT
#
# Writes OUT/Orbit.app and OUT/Orbit.dmg. With ORBIT_SIGN_IDENTITY (a "Developer ID
# Application" identity; `security find-identity -v -p codesigning`) the CLI, the app and the .dmg
# are signed with it, hardened runtime and a secure timestamp; with ORBIT_NOTARY_PROFILE too (a
# notarytool keychain profile), Apple notarizes the .dmg and its ticket is stapled to it, so it
# opens on any Mac, even offline. Without them the app is signed only for this Mac (ad hoc): enough
# to try it here.
#
# ORBIT_CLI, if set, is a universal orbit CLI to put in the app instead of building one.
# Needs swiftc (Xcode or its Command Line Tools), cargo with the aarch64-apple-darwin and
# x86_64-apple-darwin targets, lipo and hdiutil.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$ROOT/deploy/macos"

log() { echo "==> $*" >&2; }
die() { echo "$*" >&2; exit 1; }

[ $# -eq 1 ] || die "usage: $0 OUT"
[ "$(uname -s)" = Darwin ] || die "the Mac app is built on a Mac"
mkdir -p "$1"
OUT="$(cd "$1" && pwd)"
SIGN="${ORBIT_SIGN_IDENTITY:-}"
NOTARY="${ORBIT_NOTARY_PROFILE:-}"
for tool in swiftc lipo hdiutil codesign; do command -v "$tool" >/dev/null || die "needs $tool"; done
version="$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/crates/cli/Cargo.toml" | head -1)"
export COPYFILE_DISABLE=1
# As publish.sh: no paths of this machine's in the binaries.
export RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }--remap-path-prefix=$HOME=~"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# The CLI is orbit-cli in here, never "orbit": a Mac's disk takes that and "Orbit" (the
# app's own program, below) for one name.

if [ -n "${ORBIT_CLI:-}" ]; then
  cp "$ORBIT_CLI" "$work/orbit-cli"
else
  for target in aarch64-apple-darwin x86_64-apple-darwin; do
    log "building the CLI for $target"
    (cd "$ROOT" && cargo build --release --target "$target" -p orbit-cli >&2)
  done
  lipo -create -output "$work/orbit-cli" "$ROOT/target/aarch64-apple-darwin/release/orbit" "$ROOT/target/x86_64-apple-darwin/release/orbit"
fi

log "building the app"
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -target "$arch-apple-macos12" -framework AppKit -framework WebKit \
    -o "$work/Orbit-$arch" "$HERE/Orbit/main.swift"
done
lipo -create -output "$work/Orbit" "$work/Orbit-arm64" "$work/Orbit-x86_64"

app="$OUT/Orbit.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Helpers" "$app/Contents/Resources"
cp "$work/Orbit" "$app/Contents/MacOS/Orbit"
cp "$work/orbit-cli" "$app/Contents/Helpers/orbit"
cp "$HERE/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns"
sed "s/VERSION/$version/g" "$HERE/Info.plist" > "$app/Contents/Info.plist"
printf 'APPL????' > "$app/Contents/PkgInfo"
for file in LICENSE NOTICE; do cp "$ROOT/$file" "$app/Contents/Resources/$file"; done

# Inside out: the CLI, then the app around it.
if [ -n "$SIGN" ]; then
  log "signing as $SIGN"
  codesign --force --options runtime --timestamp --identifier com.orbit.cli --sign "$SIGN" "$app/Contents/Helpers/orbit"
  codesign --force --options runtime --timestamp --sign "$SIGN" "$app"
else
  log "no ORBIT_SIGN_IDENTITY: signing for this Mac only"
  codesign --force --identifier com.orbit.cli --sign - "$app/Contents/Helpers/orbit"
  codesign --force --sign - "$app"
fi
codesign --verify --deep --strict --verbose=2 "$app"
helper="$("$app/Contents/Helpers/orbit" --version 2>/dev/null || true)"
[ "$helper" = "orbit $version" ] || die "Contents/Helpers/orbit isn't the orbit $version CLI (it says: ${helper:-nothing})"

log "making Orbit.dmg"
stage="$work/dmg"
mkdir -p "$stage"
cp -R "$app" "$stage/"
ln -s /Applications "$stage/Applications"
dmg="$OUT/Orbit.dmg"
rm -f "$dmg"
hdiutil create -quiet -volname "Orbit" -srcfolder "$stage" -fs HFS+ -format UDZO -ov "$dmg"
if [ -n "$SIGN" ]; then
  codesign --force --timestamp --sign "$SIGN" "$dmg"
  if [ -n "$NOTARY" ]; then
    log "notarizing Orbit.dmg (Apple usually answers within a few minutes)"
    xcrun notarytool submit "$dmg" --keychain-profile "$NOTARY" --wait --output-format json > "$work/notary.json"
    status="$(sed -n 's/.*"status" *: *"\([^"]*\)".*/\1/p' "$work/notary.json")"
    if [ "$status" != Accepted ]; then
      id="$(sed -n 's/.*"id" *: *"\([^"]*\)".*/\1/p' "$work/notary.json")"
      die "notarization: ${status:-no answer}. Why: xcrun notarytool log ${id:-<id>} --keychain-profile $NOTARY"
    fi
    xcrun stapler staple "$dmg"
    log "notarized and stapled"
  else
    log "no ORBIT_NOTARY_PROFILE: signed, not notarized"
  fi
fi
(cd "$OUT" && shasum -a 256 Orbit.dmg > Orbit.dmg.sha256)
log "Orbit $version: $app and $dmg ($(du -h "$dmg" | cut -f1))"
