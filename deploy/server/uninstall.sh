#!/usr/bin/env bash
# Take Orbit off this server, with its apps, their versions, settings and logs: what setup.sh
# and the services made, and nothing else. `orbit uninstall`, on the server, runs it after
# asking. Run again, it carries on with what's left.
set -uo pipefail
LIB=/usr/local/lib/orbit
DATA=/var/lib/orbit
ETC=/etc/orbit
RUN=/run/orbit
say() { echo "==> $*"; }
[ "$(id -u)" = 0 ] || { echo "orbit: run it as root: put sudo before it" >&2; exit 1; }

say "stopping the updater, apps and Orbit"
systemctl disable -q --now orbit-auto-update.timer 2>/dev/null
if ! systemctl stop orbit-auto-update.service 2>/dev/null &&
   systemctl is-active --quiet orbit-auto-update.service; then
  echo "orbit: the updater is still running; stop it before uninstalling" >&2
  exit 1
fi
systemctl disable -q --now orbit-geoip.timer 2>/dev/null
systemctl stop orbit-geoip.service 2>/dev/null
systemctl disable -q --now orbit-router.service orbit-server.service 2>/dev/null
# The boxes while the helper is there, which takes their network and disks down with them.
systemctl stop 'orbit-box-*.service' 2>/dev/null
systemctl disable -q --now orbit-helper.service 2>/dev/null
systemctl stop orbit-apps.slice orbit-builds.slice orbit-data.slice orbit-core.slice orbit.slice 2>/dev/null
rm -f /etc/systemd/system/orbit{-helper,-server,-router,-geoip}.service /etc/systemd/system/orbit-geoip.timer /etc/systemd/system/orbit-auto-update.{service,timer} /etc/systemd/system/orbit{,-core,-apps,-data,-builds}.slice
systemctl daemon-reload
systemctl reset-failed 'orbit*' 2>/dev/null

say "taking down the boxes' network"
# The helper normally removes its boxes. For leftovers, limit cleanup to links on Orbit's bridge.
while read -r iface; do
  [ -n "$iface" ] || continue
  ip link delete "$iface" 2>/dev/null
  [ ! -e "/run/netns/$iface" ] || ip netns delete "$iface"
done < <(ip -o link show master orbit0 2>/dev/null | awk -F': ' '{sub(/@.*/, "", $2); print $2}')
ip link delete orbit0 2>/dev/null
nft delete table inet orbit 2>/dev/null
# Remove only the three ACCEPT rules carrying the helper's exact ownership comment.
if command -v iptables > /dev/null; then
  while read -r chain direction iface; do
    iptables -w 5 -D "$chain" "$direction" "$iface" -m comment --comment orbit -j ACCEPT 2>/dev/null
  done < <(iptables -w 5 -S 2>/dev/null | awk '
    $1 == "-A" && (($2 == "INPUT" && $3 == "-i") || ($2 == "FORWARD" && ($3 == "-i" || $3 == "-o"))) &&
    $4 ~ /^[a-z]+[+]$/ && $5 == "-m" && $6 == "comment" && $7 == "--comment" &&
    ($8 == "orbit" || $8 == "\"orbit\"") && $9 == "-j" && $10 == "ACCEPT" && NF == 10 {print $2, $3, $4}
  ')
fi

# Deepest first. A folder something is still mounted in isn't deleted: that would empty the mount.
mounted() { awk -v run="$RUN/" -v data="$DATA/" 'index($5, run) == 1 || index($5, data) == 1 {print $5}' /proc/self/mountinfo | sort -r; }
mounted | while read -r mount; do umount "$mount" || umount -l "$mount"; done
if [ -n "$(mounted)" ]; then
  echo "orbit: still in use, so nothing was deleted: $(mounted | tr '\n' ' ')" >&2
  exit 1
fi

say "deleting its files"
if [ -e "$ETC/made-swap" ]; then
  swapoff /swapfile 2>/dev/null
  if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
    rm -f /swapfile
    sed -i '\#^/swapfile none swap sw 0 0$#d' /etc/fstab
  else
    echo "    the swap file stays: there's no memory left for what's in it" >&2
  fi
fi
rm -rf "$DATA" "$ETC" "$RUN" "$RUN-setup.lock" "$LIB" /usr/local/bin/orbit /usr/local/sbin/orbit-auto-update /var/lib/orbit-auto-update
# Only the users setup.sh made: their home is its folder.
for user in orbit-control orbit; do
  case "$(getent passwd "$user" | cut -d: -f6)" in "$DATA"*) userdel "$user" ;; esac
done
# And those that the server's Postgres and projects' disks had, which only the helper makes.
getent passwd orbit-postgres > /dev/null && userdel orbit-postgres
getent passwd | awk -F: '$1 ~ /^orbit-disk-[0-9]+$/ && $3 > 66000 && $3 < 70000 {print $1}' | while read -r user; do userdel "$user"; done
say "Orbit is off this server"
