#!/bin/sh
# Installs orbit on this server, or brings it up to the newest release: checks the server first,
# and changes nothing until the checks pass.
#
#   curl -fsSL https://orbit.oopc.cc/server | sudo sh
#   curl -fsSL https://orbit.oopc.cc/server | sudo ORBIT_APPS_DOMAIN=apps.example.com sh
#
# orbit.oopc.cc/server redirects to this script in the newest release. `orbit install
# root@SERVER`, on a computer of one's own, runs the same script on the server over SSH.
#
#   ORBIT_APPS_DOMAIN  application base domain, also written as ORBIT_BASE_DOMAIN
#   ORBIT_PUBLIC_ORIGIN, ORBIT_CONSOLE_ORIGIN  optional HTTPS origins, configure both or neither
#   ORBIT_CHECK=1      only the checks
#   ORBIT_SERVER_RELEASE  a trusted local release, in place of the download
#   ORBIT_VERSION, ORBIT_RELEASE_URL  a release by number, or by its file's address
#   ORBIT_SHA256       a trusted digest, e.g. already verified by orbit upgrade
#   ORBIT_MARKS=1      lines for a program that shows this to somebody (`::step download`), beside
#                         the ones for people: crates/cli/src/server_setup.rs reads them, setup.sh's too
#
# Plain POSIX sh, ASCII only. Everything is in main, called on the last line: sh runs a piped script
# as it arrives, so a download cut short must run nothing at all. A Mac's sh must be able to read it too, to
# say that it's a Mac: it takes an apostrophe inside "${x:+...}" for a quote.
set -eu

failed=0
ok() { printf '[ok  ] %s\n' "$*"; }
note() { printf '[note] %s\n' "$1"; [ $# -lt 2 ] || printf '       %s\n' "$2"; }
bad() { printf '[FAIL] %s\n' "$1"; [ $# -lt 2 ] || printf '       %s\n' "$2"; failed=1; }
die() { printf 'orbit: %s\n' "$*" >&2; exit 1; }
mark() { [ -z "${ORBIT_MARKS:-}" ] || printf '::%s\n' "$*"; }

# Whether version $1 is $2 or newer.
since() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n 1)" = "$2" ]; }

# Who listens on port $1, but for orbit itself: a program's name, or nothing.
holds() {
  ss -Hltnp "sport = :$1" 2>/dev/null | sed -n 's/.*users:((\"\([^\"]*\)\".*/\1/p' | grep -v '^orbit-router$' | sort -u | head -n 1
}

# What kind of machine this is: whether it can hold orbit, and whether visitors can count on it.
machine() {
  inside="$(systemd-detect-virt --container 2>/dev/null || true)"
  ! grep -qi microsoft /proc/version 2>/dev/null || inside=wsl
  case "$inside" in
    "" | none) ;;
    wsl) bad "Machine: Linux inside Windows (WSL)" "It stops when Windows does, and visitors can't reach it. Use a server, or a virtual machine that stays on."; return ;;
    *) bad "Machine: a container ($inside)" "Orbit puts each app in a locked box of its own, which a container can't hold. Use a whole server: a VPS of the KVM kind, or a virtual machine."; return ;;
  esac
  if [ "$(systemd-detect-virt --vm 2>/dev/null || true)" != none ]; then
    ok "Machine: a virtual server"
    return
  fi
  laptop=
  case "$(cat /sys/class/dmi/id/chassis_type 2>/dev/null)" in 8 | 9 | 10 | 11 | 14 | 30 | 31 | 32) laptop=1 ;; esac
  for battery in /sys/class/power_supply/BAT*; do [ ! -e "$battery" ] || laptop=1; done
  from="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)"
  if [ -n "$laptop" ]; then
    note "Machine: a laptop" "Orbit runs on it, but your apps are online only while it's open and connected, and visitors from the internet don't get past a home's router by themselves. Good for trying it out; for real visitors, use a server."
  elif printf '%s\n' "$from" | grep -Eq '^(10|127)\.|^169\.254\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^192\.168\.|^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.'; then
    note "Machine: a computer on a home's or an office's network ($from)" "Your apps are online while it's on. People on the same network reach them as they are; visitors from the internet only once your router passes the ports below on to this computer."
  else
    ok "Machine: a server"
  fi
}

checks() {
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) arch=x86_64; ok "Processor: Intel or AMD, 64 bits" ;;
    *) arch=; bad "Processor: orbit has no build for $(uname -s) $(uname -m)" ;;
  esac

  name="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-this system}")"
  id="$(. /etc/os-release 2>/dev/null; echo "${ID:-}")"
  number="$(. /etc/os-release 2>/dev/null; echo "${VERSION_ID:-0}")"
  systemd="$(systemctl --version 2>/dev/null | sed -n '1s/^systemd \([0-9]*\).*/\1/p')"
  if { [ "$id" = ubuntu ] && since "$number" 24.04; } || { [ "$id" = debian ] && since "$number" 12; }; then
    ok "System: $name"
  elif [ "${systemd:-0}" -ge 252 ]; then
    note "System: $name" "It's tested on Ubuntu 24.04 and Debian 12, and newer ones. Others with systemd 252 or newer may work."
  else
    bad "System: $name" "Use Ubuntu 24.04 or newer, or Debian 12 or newer."
  fi
  [ -d /run/systemd/system ] || bad "Services: this system wasn't started by systemd" "A container can't hold orbit: use a server or a virtual machine."
  machine
  [ "$(stat -fc %T /sys/fs/cgroup 2>/dev/null)" = cgroup2fs ] || bad "Limits: the kernel's control groups are version 1" "Start the server with systemd.unified_cgroup_hierarchy=1, or use a newer system."

  # What the kernel keeps for itself is missing here: a 1 GB server has about 960 MB.
  mb=$(($(sed -n 's/^MemTotal: *\([0-9]*\) kB/\1/p' /proc/meminfo) / 1024))
  if [ "$mb" -ge 1700 ]; then
    ok "Memory: $mb MB"
  elif [ "$mb" -ge 900 ]; then
    note "Memory: $mb MB" "Enough for a few small apps. Building a large one here may need 2 GB."
  else
    bad "Memory: $mb MB" "It needs 1 GB."
  fi

  here=
  [ ! -f /etc/orbit/server.env ] || here=1

  free=$(($(df -Pk /var/lib | awk 'NR == 2 {print $4}') / 1024))
  if [ -n "$here" ]; then
    # The download, its files, what apps run on, and the release to go back to: under 2 GB.
    if [ "$free" -ge 2048 ]; then ok "Disk: $((free / 1024)) GB free"; else bad "Disk: $free MB free" "It needs 2 GB free in /var/lib for a new release."; fi
  elif [ "$free" -ge 10240 ]; then
    ok "Disk: $((free / 1024)) GB free"
  elif [ "$free" -ge 5120 ]; then
    note "Disk: $((free / 1024)) GB free" "Enough to start with. Builds and old versions like 10 GB."
  else
    bad "Disk: $((free / 1024)) GB free" "It needs 5 GB free in /var/lib."
  fi

  taken=
  for port in 80 443 4747 4748; do
    by="$(holds "$port")"
    [ -z "$by" ] || taken="${taken:+$taken, }$port ($by)"
  done
  if [ -n "$taken" ]; then
    bad "Ports: in use: $taken" "Orbit answers visitors on 80 and 443 itself, and its dashboard is on 4747, its file storage on 4748. Stop what has them, or use another server."
  elif [ -n "$here" ]; then
    ok "Ports: 80, 443, 4747 and 4748 are orbit's or free"
  else
    ok "Ports: 80, 443, 4747 and 4748 are free"
  fi

  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active' && ! ufw status | grep -q '^4747.*ALLOW'; then
    note "Firewall: ufw is on, and visitors don't get past it yet" "Let them in: ufw allow 80,443,4747,4748/tcp (without a domain also 5001:5999,20000:29999/tcp)"
  fi

  for user in orbit orbit-control; do
    case "$(getent passwd "$user" | cut -d: -f6)" in
      "" | /var/lib/orbit*) ;;
      *) bad "Users: there's a user named $user already" "Orbit's own parts run under that name. Rename that user, or use another server." ;;
    esac
  done

  if [ -n "$here" ]; then
    runs="$(/usr/local/bin/orbit --version 2>/dev/null | cut -d' ' -f2 || true)"
    mark here "${runs:-?}" "$(sed -n 's/^ORBIT_BASE_DOMAIN=//p' /etc/orbit/server.env | head -n 1)"
    # By its number: a release without one here is the newest.
    if [ -n "$runs" ] && [ -n "${ORBIT_VERSION:-}" ] && ! since "$ORBIT_VERSION" "$runs"; then
      bad "Orbit: $runs is on this server, newer than the $ORBIT_VERSION you'd put there" "Update the orbit command on your computer first."
    else
      ok "Orbit: on this server already, so it's brought up to this release; apps and settings stay"
    fi
  fi
}

# Ed25519 public key from deploy/release/release-key.pub. Update both pins together.
RELEASE_PUBLIC_KEY=RD8JptDnQp/GMqd+V0Nuurz2fG5fVeqwVhi/zam/9+M=
signed_digest() {
  command -v openssl >/dev/null || die "needs openssl to verify Orbit releases"
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$url.sha256" -o "$tmp/checksum" || die "couldn't download the release checksum"
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$url.sha256.sig" -o "$tmp/checksum.sig.b64" || die "couldn't download the release signature"
  base64 -d < "$tmp/checksum.sig.b64" > "$tmp/checksum.sig" || die "invalid release signature encoding"
  # ASN.1 SubjectPublicKeyInfo for the raw Ed25519 public key.
  { printf '\060\052\060\005\006\003\053\145\160\003\041\000'
    printf '%s' "${ORBIT_RELEASE_KEY:-$RELEASE_PUBLIC_KEY}" | base64 -d
  } > "$tmp/release-key.der" || die "invalid Orbit release public key"
  openssl pkeyutl -verify -pubin -keyform DER -inkey "$tmp/release-key.der" \
    -rawin -in "$tmp/checksum" -sigfile "$tmp/checksum.sig" >/dev/null 2>&1 || die "release signature verification failed"
  named="$(awk 'NF == 2 {print $2}' "$tmp/checksum")"
  want="$(awk 'NF == 2 {print $1}' "$tmp/checksum")"
  printf '%s\n' "$named" | grep -Eq "^orbit-server-[0-9]+\.[0-9]+\.[0-9]+-linux-$arch\.tar\.gz$" ||
    die "the signed checksum names a different release or architecture"
  if [ -n "${ORBIT_VERSION:-}" ] && [ "$named" != "orbit-server-$ORBIT_VERSION-linux-$arch.tar.gz" ]; then
    die "the signed checksum names a different version"
  fi
}

fetch() {
  url="${ORBIT_RELEASE_URL:-https://github.com/ittking/orbit/releases/${ORBIT_VERSION:+download/v}${ORBIT_VERSION:-latest/download}/orbit-server-linux-$arch.tar.gz}"
  want="${ORBIT_SHA256:-}"
  [ -n "$want" ] || signed_digest
  printf '%s\n' "$want" | grep -Eq '^[a-f0-9]{64}$' || die "invalid release SHA-256"
  mark step download
  echo "Downloading Orbit (about 260 MB)..."
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$url" -o "$tmp/release.tar.gz" || die "couldn't download ${url%%\?*}"
  [ "$(sha256sum "$tmp/release.tar.gz" | cut -d' ' -f1)" = "$want" ] || die "the download doesn't match its SHA-256; nothing was installed"
}

main() {
  # Before anything that asks for a password there.
  case "$(uname -s)" in
    Linux) ;;
    Darwin) die "this is a Mac, and orbit needs Linux. \`orbit install\`, run here, sets up a server of yours over SSH, or your AWS account" ;;
    *) die "this is $(uname -s), and orbit needs Linux: run this on your server" ;;
  esac
  [ "$(id -u)" = 0 ] || die "run it as root: put sudo before sh"
  if [ -n "${ORBIT_VERSION:-}" ]; then
    printf '%s\n' "$ORBIT_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "ORBIT_VERSION must be a stable X.Y.Z version"
  fi
  checks
  [ "$failed" = 0 ] || die "nothing was changed: fix what's marked FAIL, and run it again"
  [ -z "${ORBIT_CHECK:-}" ] || exit 0

  # On the disk: /tmp may be memory.
  tmp="$(mktemp -d /var/tmp/orbit-install.XXXXXX)"
  trap 'rm -rf "$tmp"' EXIT
  if [ -n "${ORBIT_SERVER_RELEASE:-}" ]; then
    release="$ORBIT_SERVER_RELEASE"
    [ -z "${ORBIT_SHA256:-}" ] || [ "$(sha256sum "$release" | cut -d' ' -f1)" = "$ORBIT_SHA256" ] || die "$release isn't the file it should be; nothing was installed"
  else
    command -v curl >/dev/null || die "needs curl: apt-get install curl"
    fetch
    release="$tmp/release.tar.gz"
  fi
  mark step files
  mkdir "$tmp/files"
  tar -xzf "$release" -C "$tmp/files" --no-same-owner --warning=no-unknown-keyword
  bash "$tmp/files/setup.sh" "$tmp/files"
}

main "$@"
