#!/bin/bash
# EC2 user data for the orbit test router (Amazon Linux 2023, arm64).
# test-env.sh fills in @BUCKET@, @FUNCTION@, @REGION@ and @STATE_REGION@ before launch.
set -euo pipefail

useradd --system --shell /sbin/nologin orbit || true
mkdir -p /opt/orbit /etc/orbit

cat > /etc/orbit/router.env <<'EOF'
AWS_REGION=@REGION@
ORBIT_STATE_REGION=@STATE_REGION@
ORBIT_HOME_REGION=@STATE_REGION@
ORBIT_ROUTES=s3://@BUCKET@/state/routes.json
ORBIT_FUNCTION=@FUNCTION@
RUST_LOG=info
# The tester's port from the tester's machine too (the router's own default is 127.0.0.1); the
# security group opens it to the tester's IP only.
ORBIT_LISTEN=0.0.0.0:8080
EOF

# Workers outside a VPC dial the router's public IP: its Elastic IP once test-env.sh has attached one.
cat > /opt/orbit/start.sh <<'EOF'
#!/bin/bash
set -euo pipefail
imds=http://169.254.169.254/latest
token=$(curl -sf -X PUT "$imds/api/token" -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
ip=$(curl -sf -H "X-aws-ec2-metadata-token: $token" "$imds/meta-data/public-ipv4")
export ORBIT_TUNNEL_ADDR="$ip:7443"
exec /opt/orbit/orbit-router
EOF
chmod 755 /opt/orbit/start.sh

# Kept the same as router_unit in test-env.sh, which writes it again on push and domain. A template:
# restarts start @blue or @green beside the other (ROUTER_RESTART in test-env.sh).
cat > /etc/systemd/system/orbit-router@.service <<'EOF'
[Unit]
Description=orbit router (%i)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
# Ready once every listener is up, HTTPS included; only then does a restart stop the old router.
Type=notify
NotifyAccess=main
TimeoutStartSec=180
# Stopping closes the listeners at once, then lets requests in flight finish (up to 30 s).
TimeoutStopSec=45
User=orbit
# Two routers at once each take one of the tunnel ports; the log goes to hourly files.
Environment=ORBIT_TUNNEL_LISTEN=0.0.0.0:7443,0.0.0.0:7444
Environment=ORBIT_LOG_DIR=/var/log/orbit
# Buffers of a megabyte or more (batches of app logs for ClickHouse) go back to the system when
# freed: without this glibc keeps them, and a backlog took the router from 140 to 560 MB.
Environment=MALLOC_MMAP_THRESHOLD_=1048576
LogsDirectory=orbit
# Large tables of bulk redirects, kept on disk and mapped rather than held in memory (statics.rs),
# the verified crawlers' published ranges (bots.rs), pages (cache/disk.rs), and each deployment's
# busiest hours, for keep-warm's auto across restarts (keepwarm.rs).
StateDirectory=orbit/redirects orbit/bots orbit/pages orbit/keepwarm orbit/edge-config
EnvironmentFile=/etc/orbit/router.env
# The binary push staged goes in place; without one (after a reboot, say), the latest build comes from S3.
ExecStartPre=+/bin/sh -c 'if [ -f /opt/orbit/orbit-router.new ]; then mv -f /opt/orbit/orbit-router.new /opt/orbit/orbit-router; else /usr/bin/aws s3 --region @STATE_REGION@ cp --quiet s3://@BUCKET@/orbit-router /opt/orbit/orbit-router; fi; chmod 755 /opt/orbit/orbit-router'
ExecStart=/opt/orbit/start.sh
# Ports 80 and 443, as the orbit user.
AmbientCapabilities=CAP_NET_BIND_SERVICE
# The last process the kernel kills when memory runs out, after tools run on the instance.
OOMScoreAdjust=-900
Restart=always
RestartSec=2
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

# Connections queued on a router that stops are handed to the one beside it, not reset.
echo 'net.ipv4.tcp_migrate_req = 1' > /etc/sysctl.d/90-orbit.conf
sysctl -q -p /etc/sysctl.d/90-orbit.conf

# TCP for users far away; test-env.sh puts deploy/aws/tcp-tuning.sh here.
@TCP_TUNING@

systemctl daemon-reload
systemctl enable --now orbit-router@blue
