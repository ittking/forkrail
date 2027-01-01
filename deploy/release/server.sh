#!/usr/bin/env bash
# Build the initial Orbit release on Ubuntu 24.04 x86_64.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $(uname -s)-$(uname -m) == Linux-x86_64 ]]
[[ $(. /etc/os-release; echo "$ID-$VERSION_ID") == ubuntu-24.04 ]]
out=${1:-"$PWD/dist"}
unset ORBIT_RELEASE_KEY
for tool in gcc readelf zstd zip unzip; do command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }; done
python3 - <<'CHECK'
import sys, tempfile
sys.path.insert(0, "deploy/server")
import tools
tools.layers.machine("x86_64")
with tempfile.TemporaryDirectory() as work:
    tools.build_spawn(work + "/make-spawn.so")
CHECK
CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 \
  cargo zigbuild --target x86_64-unknown-linux-gnu.2.34 --locked --release -j 3 --bins -p orbit-cli -p orbit-router -p orbit-server \
  -p orbit-helper -p orbit-builder -p orbit-runtime
# The builder and runtime execute inside the AL2023 root, including the dashboard.
for bin in orbit orbit-{router,helper,server,runtime,builder}; do
  src="target/x86_64-unknown-linux-gnu/release/$bin"
  newest=$(readelf --version-info "$src" | grep -oE 'GLIBC_[0-9.]+' | sort -V | tail -1)
  [[ $(printf '%s\n' "$newest" GLIBC_2.34 | sort -V | tail -1) == GLIBC_2.34 ]] || { echo "$bin needs $newest"; exit 1; }
  install -m755 "$src" "target/release/$bin"
done
if [[ ${1:-} == --compile-only ]]; then exit 0; fi
bash deploy/release/linux-x64.sh "$(python3 deploy/release/artifacts.py version)" "$out"
