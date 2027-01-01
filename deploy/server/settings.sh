#!/usr/bin/env bash
# The server's settings and keys, as each service has them in /etc/orbit. `setup.sh` runs it as a
# part of itself, with what it's given; and `orbit server restore` by itself, for the domain that
# a backup's server had. What isn't given stays as it is.
set -euo pipefail
ETC=/etc/orbit
DATA=/var/lib/orbit
declare -F die >/dev/null || die() { echo "orbit: $*" >&2; exit 1; }

# A key pair for each part, made here once. Only root can read them: systemd hands each service
# its own.
value() { if [ -f "$1" ]; then sed -n "s/^$2=//p" "$1" | head -1; fi; }
before="$(value "$ETC/server.env" ORBIT_BASE_DOMAIN)"
saved_apps="$(value "$ETC/server.env" ORBIT_APPS_DOMAIN)"
if [[ -n ${ORBIT_APPS_DOMAIN:-} && -n ${ORBIT_BASE_DOMAIN:-} && $ORBIT_APPS_DOMAIN != "$ORBIT_BASE_DOMAIN" ]]; then
  die "ORBIT_BASE_DOMAIN must equal ORBIT_APPS_DOMAIN"
fi
domain="${ORBIT_APPS_DOMAIN:-${ORBIT_BASE_DOMAIN:-${saved_apps:-${before:-orbit.internal}}}}"
[ "$domain" != none ] || domain=orbit.internal
host_label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
host_pattern="$host_label(\.$host_label)+"
dns_name() { [[ ${#1} -le 253 && $1 =~ ^$host_pattern$ && ! ${1##*.} =~ ^[0-9]+$ ]]; }
public_dns_name() { dns_name "$1" && [[ $1 != *.test && $1 != *.internal ]]; }
dns_name "$domain" || die "ORBIT_APPS_DOMAIN must be a DNS name or none"

# Match ServerDomains::configured: two explicit origins enable platform routing.
# An explicitly empty value clears a saved origin, so both can be cleared together.
public_origin="${ORBIT_PUBLIC_ORIGIN-$(value "$ETC/server.env" ORBIT_PUBLIC_ORIGIN)}"
console_origin="${ORBIT_CONSOLE_ORIGIN-$(value "$ETC/server.env" ORBIT_CONSOLE_ORIGIN)}"
public_host=
console_host=
origin_host() {
  local host="${1#https://}"
  [[ $host != "$1" ]] || return 1
  host="${host%/}"
  public_dns_name "$host" || return 1
  printf '%s\n' "$host"
}
overlaps() { [[ $1 == "$2" || $1 == *."$2" || $2 == *."$1" ]]; }
if [[ -n $public_origin || -n $console_origin ]]; then
  [[ -n $public_origin && -n $console_origin ]] || die "set both ORBIT_PUBLIC_ORIGIN and ORBIT_CONSOLE_ORIGIN"
  public_dns_name "$domain" || die "set ORBIT_APPS_DOMAIN to a public DNS name when configuring origins"
  public_host="$(origin_host "$public_origin")" || die "ORBIT_PUBLIC_ORIGIN must be an HTTPS origin with a DNS name and no port or path"
  console_host="$(origin_host "$console_origin")" || die "ORBIT_CONSOLE_ORIGIN must be an HTTPS origin with a DNS name and no port or path"
  if [[ $public_host == "$console_host" ]] || overlaps "$public_host" "$domain" || overlaps "$console_host" "$domain"; then
    die "the public and console hosts must be distinct and outside the applications domain"
  fi
  public_origin="https://$public_host"
  console_origin="https://$console_host"
fi
export ORBIT_APPS_DOMAIN="$domain" ORBIT_BASE_DOMAIN="$domain"
export ORBIT_PUBLIC_ORIGIN="$public_origin" ORBIT_CONSOLE_ORIGIN="$console_origin"
platform_env() {
  printf '%s\n' "ORBIT_APPS_DOMAIN=$domain" "ORBIT_BASE_DOMAIN=$domain" \
    "ORBIT_PUBLIC_ORIGIN=$public_origin" "ORBIT_CONSOLE_ORIGIN=$console_origin"
}
# Where the server is on the internet: the address it sends from, or behind a NAT the one that's
# seen outside. A given one is kept; a found one is looked for again, since a server may move.
public() { [[ ! "$1" =~ ^(0|10|127)\.|^169\.254\.|^172\.(1[6-9]|2[0-9]|3[01])\.|^192\.168\.|^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|^198\.1[89]\. ]]; }
tools="${ORBIT_TOOLS_FROM:-$(value "$ETC/server.env" ORBIT_TOOLS_FROM)}"
given="${ORBIT_ADDRESS:-$(value "$ETC/server.env" ORBIT_ADDRESS_GIVEN)}"
inside="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
address="${given:-$inside}"
if [ -z "$given" ] && [ -n "$inside" ] && ! public "$inside"; then
  outside="$(curl -4 -fsS -m 5 https://1.1.1.1/cdn-cgi/trace 2>/dev/null | sed -n 's/^ip=//p')" || true
  address="${outside:-$inside}"
fi
[[ "$address" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || die "this server's address on the internet isn't known: set ORBIT_ADDRESS"
staging="${ORBIT_ACME_STAGING:-$(value "$ETC/router.env" ORBIT_ACME_STAGING)}"
umask 077
if [ ! -s "$ETC/keys.env" ]; then
  for part in CONTROL ROUTER DASHBOARD; do
    echo "ORBIT_${part}_KEY_ID=ORB$(openssl rand -hex 8 | tr a-f A-F)"
    echo "ORBIT_${part}_KEY=$(openssl rand -hex 32)"
  done > "$ETC/keys.env.new"
  mv "$ETC/keys.env.new" "$ETC/keys.env"
fi
# What the router's rows in the log store are signed with; servers from before it get one too.
grep -q '^ORBIT_LOGS_KEY=' "$ETC/keys.env" || echo "ORBIT_LOGS_KEY=$(openssl rand -hex 32)" >> "$ETC/keys.env"
key() { value "$ETC/keys.env" "ORBIT_$1"; }
STORE=http://198.18.0.1:9003
name="$(hostname -s 2>/dev/null | tr -cd 'a-zA-Z0-9.-')"
# Named as Amazon's are, for the region in them; the store above is what's asked.
QUEUES=https://sqs.us-east-1.amazonaws.com/000000000000
part_env() {
  echo "AWS_REGION=us-east-1"
  echo "AWS_ENDPOINT_URL=$STORE"
  echo "AWS_ACCESS_KEY_ID=$(key "$1_KEY_ID")"
  echo "AWS_SECRET_ACCESS_KEY=$(key "$1_KEY")"
}
{
  cat "$ETC/keys.env"
  platform_env
  echo "ORBIT_ADDRESS=$address"
  echo "ORBIT_ROUTER_ID=${name:-server}"
  [ -z "$given" ] || echo "ORBIT_ADDRESS_GIVEN=$given"
  [ -z "$tools" ] || echo "ORBIT_TOOLS_FROM=$tools"
} > "$ETC/server.env.new" && mv "$ETC/server.env.new" "$ETC/server.env"
{
  part_env ROUTER
  platform_env
  cat <<R
ORBIT_DASHBOARD_KEY_ID=$(key DASHBOARD_KEY_ID)
ORBIT_DASHBOARD_KEY=$(key DASHBOARD_KEY)
ORBIT_STATE_REGION=us-east-1
ORBIT_HOME_REGION=us-east-1
ORBIT_ROUTES=s3://orbit-artifacts-000000000000/state/routes.json
ORBIT_EVENTS_QUEUE=$QUEUES/orbit-events
ORBIT_SPEND_QUEUE=$QUEUES/orbit-spend
ORBIT_SCHEDULE_QUEUE=$QUEUES/orbit-schedules
ORBIT_QUEUE_URL=$QUEUES/orbit-queue
ORBIT_QUEUE_BUCKET=orbit-queue-000000000000-us-east-1
ORBIT_QUEUE_TABLE=orbit-queue
ORBIT_QUEUE_SCHEDULER_ROLE=arn:aws:iam::000000000000:role/orbit-queue-scheduler
ORBIT_WORKFLOW_TABLE=orbit-workflows
ORBIT_ADDRESS=$address
ORBIT_PUBLIC_ADDRESSES=$address
ORBIT_LISTEN=198.18.0.1:9005
ORBIT_TLS_LISTEN=0.0.0.0:443
ORBIT_REDIRECT_LISTEN=0.0.0.0:80
ORBIT_LISTEN_IPV6=1
ORBIT_OWN_LISTEN=198.18.0.1:9007
ORBIT_TLS_CERTS=s3://orbit-artifacts-000000000000/state/certs
ORBIT_ACME=1
ORBIT_ACME_STAGING=${staging:-0}
ORBIT_ROUTER_ID=${name:-server}
ORBIT_CLICKHOUSE_URL=http://198.18.0.1:9004
ORBIT_CLICKHOUSE_PASSWORD=$(key LOGS_KEY)
ORBIT_LOG_ROWS=1
ORBIT_LOG_SPILL_DIR=$DATA/spill
ORBIT_LOG_SPILL_MB=256
R
  # With a domain, the server answers for the one name that proves it's its own. (127.0.0.53, in
  # the way of 0.0.0.0, is the system's resolver.)
  [ "$domain" = orbit.internal ] || [ -z "$inside" ] || echo "ORBIT_DNS_LISTEN=$inside:53"
} > "$ETC/router.env.new" && mv "$ETC/router.env.new" "$ETC/router.env"
# For `orbit` on the server itself, as root.
{ part_env CONTROL; platform_env; echo "ORBIT_AWS=1"; echo "ORBIT_SERVER=1"; } > "$ETC/cli.env.new" && mv "$ETC/cli.env.new" "$ETC/cli.env"
umask 022
