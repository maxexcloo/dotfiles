#!/usr/bin/env bash
# Update image tags in Kubelab through a pull request. action.yaml sets the environment.
set -euo pipefail

kubelab=maxexcloo/kubelab

fail() {
  echo "::error::$1"
  exit 1
}

# Prints the file, line and value of each tag set beside an image's repository. Only manifests count, as Kubelab's
# tests hold sample ones. yq only finds the tags, as saving a file with it would reformat the rest.
image_tags() {
  local files
  files=$(git grep -lF -e "$1" -- '*.yaml') || return 0
  xargs -d '\n' env image="$1" yq --no-doc '
    .. | select(kind == "map" and .repository == strenv(image)) | .tag | select(. != null) |
    filename + " " + (line | tostring) + " " + tostring' <<<"$files"
}

set_tag() {
  local file line
  while read -r file line _; do
    # Keep any quotes and trailing comment.
    sed -i -E "$line s/(\btag: *[\"']?)[^\"' ,}]+/\1$2/" "$file"
  done < <(image_tags "$1")
}

[[ -n "$GH_TOKEN" ]] || fail "The token input is empty."
[[ -n "$VERSION" ]] || fail "The version input is empty."

images=("$IMAGE=$VERSION")
while read -r line; do
  if [[ -n "$line" ]]; then
    images+=("$line")
  fi
done <<< "$EXTRA_IMAGES"
for entry in "${images[@]}"; do
  [[ "$entry" =~ ^[A-Za-z0-9./:_-]+=[A-Za-z0-9_][A-Za-z0-9.:@_-]*$ ]] || fail "'$entry' isn't a repository=tag pair."
done

name=${GITHUB_REPOSITORY#*/}
BODY=${BODY:-Deploy $IMAGE:$VERSION from $GITHUB_REPOSITORY@${GITHUB_SHA:0:7}.}
BRANCH=${BRANCH:-$name-release}
TITLE=${TITLE:-Deploy $name $VERSION}

directory=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/kubelab.XXXXXX")
trap 'rm -rf "$directory"' EXIT
# Keep the credentials in this clone's configuration rather than the runner's.
git clone --config credential.helper= --config credential.helper='!gh auth git-credential' \
  --depth 1 --quiet "https://github.com/$kubelab.git" "$directory"
cd "$directory"

for entry in "${images[@]}"; do
  [[ -n "$(image_tags "${entry%%=*}")" ]] || fail "$kubelab has no tag for ${entry%%=*}."
done

deployed=$(image_tags "$IMAGE" | cut -d " " -f 3 | sort -V | tail -n 1)
if [[ "$(printf '%s\n' "$deployed" "$VERSION" | sort -V | tail -n 1)" == "$deployed" ]]; then
  echo "::notice::$kubelab already deploys $IMAGE:$deployed."
  printf '%s\n' changed=false pr= >> "$GITHUB_OUTPUT"
  exit 0
fi

for entry in "${images[@]}"; do
  set_tag "${entry%%=*}" "${entry#*=}"
done

git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git config user.name "github-actions[bot]"
git switch --create "$BRANCH" --quiet
git commit --all --message "$TITLE" --quiet
git push --force --quiet origin "$BRANCH"

pr=$(gh api "repos/$kubelab/pulls" --method GET -f head="${kubelab%/*}:$BRANCH" --jq '.[0].number // empty')
if [[ -n "$pr" ]]; then
  gh api "repos/$kubelab/pulls/$pr" --method PATCH -f body="$BODY" -f title="$TITLE" --silent
else
  pr=$(gh api "repos/$kubelab/pulls" --method POST -f base=main -f body="$BODY" -f head="$BRANCH" -f title="$TITLE" --jq .number)
fi
printf '%s\n' changed=true "pr=$pr" >> "$GITHUB_OUTPUT"

# GitHub refuses auto-merge when the pull request can already merge; the wait below merges it.
gh pr merge "$pr" --repo "$kubelab" --auto --squash || true
if [[ "$WAIT" != true ]]; then
  exit 0
fi

# Wait about 10 minutes, retrying failed lookups.
for ((attempt = 0; attempt < 120; attempt++)); do
  state=$(gh pr view "$pr" --repo "$kubelab" --json mergeStateStatus,state --jq '.state + " " + .mergeStateStatus') || true
  case "$state" in
    MERGED*) exit 0 ;;
    CLOSED*) fail "$kubelab#$pr was closed." ;;
    *CLEAN) gh pr merge "$pr" --repo "$kubelab" --squash || true ;;
  esac
  sleep 5
done
fail "$kubelab#$pr hasn't merged after 10 minutes; check its Check run."
