#!/usr/bin/env bash
# Positive API results only. An empty, successfully listed Orbit history is a first release.
set -euo pipefail
cd "$(dirname "$0")/../.."
tag=${1:?expected stable tag}
sha=${2:?expected main commit}
draft=${3:-}
api=repos/ittking/orbit
version=$(python3 deploy/release/artifacts.py version)
[[ $tag == "v$version" && $sha =~ ^[0-9a-f]{40}$ ]]
[[ $(gh api "$api" --jq 'select(.private == false) | .full_name') == ittking/orbit ]]
[[ $(gh api "$api/commits/main" --jq .sha) == "$sha" ]]
object=$(gh api "$api/git/ref/tags/$tag" --jq .object)
for _ in {1..8}; do
  type=$(jq -er .type <<< "$object")
  oid=$(jq -er .sha <<< "$object")
  [[ $oid =~ ^[0-9a-f]{40}$ ]]
  if [[ $type == commit ]]; then break; fi
  [[ $type == tag ]]
  object=$(gh api "$api/git/tags/$oid" --jq .object)
done
[[ $type == commit && $oid == "$sha" ]]
gh api --paginate --slurp "$api/releases?per_page=100" |
  python3 deploy/release/remote.py history "$tag" "$draft"
