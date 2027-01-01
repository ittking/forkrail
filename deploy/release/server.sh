#!/usr/bin/env bash
# Build the initial Orbit release on Ubuntu 24.04 x86_64.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $(uname -s)-$(uname -m) == Linux-x86_64 ]]
[[ $(. /etc/os-release; echo "$ID-$VERSION_ID") == ubuntu-24.04 ]]
out=${1:-"$PWD/dist"}
unset ORBIT_RELEASE_KEY
CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 \
  cargo build --locked --release -j 3 --bins -p orbit-cli -p orbit-router -p orbit-server \
  -p orbit-helper -p orbit-builder -p orbit-runtime
bash deploy/release/linux-x64.sh "$(python3 deploy/release/artifacts.py version)" "$out"
