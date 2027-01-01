#!/bin/sh
# The public key marker is filled by artifacts.py when packaging the release.
set -eu

main() {
  [ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || {
    echo "Orbit 1.0 currently supports Linux x86_64 only." >&2; exit 1;
  }
  command -v openssl >/dev/null || { echo "Orbit needs OpenSSL 3." >&2; exit 1; }
  public='@ORBIT_RELEASE_PUBLIC_KEY@'
  [ "${#public}" = 44 ] || { echo "Use the published Orbit installer." >&2; exit 1; }
  asset=orbit-x86_64-unknown-linux-gnu.tar.gz
  url="https://github.com/ittking/orbit/releases/latest/download/$asset"
  bin="${ORBIT_BIN:-$HOME/.local/bin}"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  curl --proto "=https" --proto-redir "=https" -fsSL --retry 3 "$url.sha256" -o "$tmp/sum"
  curl --proto "=https" --proto-redir "=https" -fsSL --retry 3 "$url.sha256.sig" -o "$tmp/sig64"
  {
    printf '\060\052\060\005\006\003\053\145\160\003\041\000'
    printf '%s' "$public" | openssl base64 -d -A
  } > "$tmp/public.der"
  tr -d '\r\n' < "$tmp/sig64" | openssl base64 -d -A > "$tmp/sig"
  openssl pkeyutl -verify -rawin -pubin -keyform DER -inkey "$tmp/public.der" \
    -in "$tmp/sum" -sigfile "$tmp/sig" >/dev/null
  [ "$(wc -l < "$tmp/sum" | tr -d ' ')" = 1 ]
  grep -Ex '[0-9a-f]{64}  orbit-x86_64-unknown-linux-gnu[.]tar[.]gz' "$tmp/sum" >/dev/null
  curl --proto "=https" --proto-redir "=https" -fsSL --retry 3 "$url" -o "$tmp/$asset"
  (cd "$tmp" && sha256sum --strict -c sum)
  tar -xzf "$tmp/$asset" -C "$tmp" orbit
  mkdir -p "$bin"
  install -m755 "$tmp/orbit" "$bin/orbit"
  echo "Installed Orbit in $bin."
  case ":$PATH:" in *":$bin:"*) ;; *) echo "Add $bin to PATH." ;; esac
}

main "$@"
