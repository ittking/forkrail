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
  cargo build --locked --release -j 3 --bins -p orbit-cli -p orbit-router -p orbit-server \
  -p orbit-helper -p orbit-builder -p orbit-runtime
if [[ ${1:-} == --compile-only ]]; then exit 0; fi
bash deploy/release/linux-x64.sh "$(python3 deploy/release/artifacts.py version)" "$out"
