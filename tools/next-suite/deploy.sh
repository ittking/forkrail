#!/usr/bin/env bash
# Next.js's test harness runs this in the folder of a test's app (docs: Testing Adapters): deploys it as
# a preview, and answers its address. Everything else goes to stderr and to .orbit-build.log.
set -euo pipefail
project=nx-$(basename "$PWD" | sha256sum | cut -c1-10)
echo "$project" >.orbit-project

# What the test set for its app is what wasn't there when the run began.
while IFS= read -r -d '' pair; do
    name=${pair%%=*}
    case $name in
    # The harness's own, jest's and bash's.
    NEXT_TEST_* | NEXT_PRIVATE_TEST_* | JEST_* | NODE_ENV | TEST_FILE_PATH | RUST_MIN_STACK | TS_NODE* | BASH_* | SHLVL | OLDPWD | PWD | _ | ORBIT_*) continue ;;
    esac
    [[ $name =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    grep -qxF "$name" "$ORBIT_NEXT_BASE" && continue
    echo "env $name" >&2
    printf %s "${pair#*=}" | $ORBIT_CLI env add "$project" "$name" >&2
done < <(env -0)

# What every app needs at this install, as NAME=value a line: NODE_TLS_REJECT_UNAUTHORIZED=0 where its
# certificate is a test's, since apps ask their own address too.
while IFS= read -r pair; do
    [[ $pair == *=* ]] || continue
    printf %s "${pair#*=}" | $ORBIT_CLI env add "$project" "${pair%%=*}" >&2
done <<<"${ORBIT_NEXT_APP_ENV:-}"

# The adapter's results are what nextjs.org compares, so its tests' apps are told so, as on Vercel.
printf 1 | $ORBIT_CLI env add "$project" NEXT_ENABLE_ADAPTER >&2

status=0
$ORBIT_CLI deploy . --project "$project" --logs >.orbit-url 2>.orbit-build.log || status=$?
if ((status)); then
    tail -60 .orbit-build.log >&2
    exit "$status"
fi
grep -E '^https://' .orbit-url | tail -1
