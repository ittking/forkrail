#!/usr/bin/env bash
# Deletes the test's project.
set -euo pipefail
[[ -f .orbit-project ]] || exit 0
$ORBIT_CLI rm --project "$(cat .orbit-project)" --yes >&2 || true
