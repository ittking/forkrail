#!/usr/bin/env bash
# Advance Latest only after the signed assets and the draft's complete inventory are verified.
set -euo pipefail
cd "$(dirname "$0")/../.."
export GH_REPO=ittking/orbit
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REPOSITORY:-} == "$GH_REPO" &&
   ${GITHUB_REF:-} == refs/heads/main ]]
out=${1:?expected signed artifact directory}
version=${2:?expected stable version}
sha=${GITHUB_SHA:?expected main commit}
tag=v$version
python3 deploy/release/artifacts.py verify "$out" "$version" "$sha"
bash deploy/release/gate.sh "$tag" "$sha"
api="repos/$GH_REPO"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Reusable packs have content-addressed names. An existing name must match; never clobber.
gh api --paginate --slurp "$api/releases?per_page=100" > "$work/releases"
tools_id=$(jq -er 'flatten | map(select(.tag_name == "tools" and (.draft | not))) |
  if length == 0 then "" elif length == 1 then .[0].id else error("ambiguous tools release") end' "$work/releases")
if [[ -z $tools_id ]]; then
  gh release create tools --target "$sha" --prerelease --latest=false --title 'Orbit tool packs'
  tools_id=$(gh api "$api/releases/tags/tools" --jq .id)
fi
gh api --paginate --slurp "$api/releases/$tools_id/assets?per_page=100" > "$work/tools"
for path in "$out"/tools/*; do
  name=${path##*/}
  existing=$(jq -er --arg name "$name" 'flatten | map(select(.name == $name)) |
    if length == 0 then "" elif length == 1 and .[0].state == "uploaded"
    then .[0].digest // error("missing tool digest") else error("invalid tool asset") end' "$work/tools")
  if [[ -z $existing ]]; then
    gh release upload tools "$path"
  else
    [[ $existing == "sha256:$(sha256sum "$path" | cut -d' ' -f1)" ]]
  fi
done
gh api --paginate --slurp "$api/releases/$tools_id/assets?per_page=100" > "$work/tools"
python3 deploy/release/remote.py assets "$work/tools" "$out/tools" subset

bash deploy/release/gate.sh "$tag" "$sha"
mapfile -t files < <(find "$out" -maxdepth 1 -type f -print | LC_ALL=C sort)
gh release create "$tag" --verify-tag --draft --generate-notes \
  --title "Orbit $version · Linux x86_64" "${files[@]}"
# A draft is not necessarily addressable through releases/tags/{tag}.
gh api --paginate --slurp "$api/releases?per_page=100" > "$work/releases"
id=$(jq -er --arg tag "$tag" 'flatten | map(select(.tag_name == $tag and .draft)) |
  if length == 1 then .[0].id else error("expected exactly one draft") end' "$work/releases")
gh api --paginate --slurp "$api/releases/$id/assets?per_page=100" > "$work/assets"
python3 deploy/release/remote.py assets "$work/assets" "$out" exact
bash deploy/release/gate.sh "$tag" "$sha" "$id"
gh api --method PATCH "$api/releases/$id" -F draft=false -f make_latest=true --silent
