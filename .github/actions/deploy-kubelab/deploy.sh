#!/usr/bin/env bash
# Update image tags in Kubelab through a pull request. action.yaml sets the environment.
set -euo pipefail

fail() {
  echo "::error::$1"
  exit 1
}

# Tags on the line after each use of an image. Only manifests count, as Kubelab's tests hold sample ones.
deployed_tags() {
  { git grep -h -A1 -e "repository: ${1//./\\.}\$" -- '*.yaml' || true; } | sed -n 's/^ *tag: //p'
}

set_tag() {
  local pattern="repository: ${1//./\\.}\$"
  git grep -lz -e "$pattern" -- '*.yaml' | xargs -0 sed -i "\#$pattern#{n;s/tag: .*/tag: $2/;}"
}

[[ -n "$GH_TOKEN" ]] || fail "The token input is empty."
[[ -n "$VERSION" ]] || fail "The version input is empty."
[[ "$TIMEOUT_SECONDS" =~ ^[0-9]+$ ]] || fail "The timeout-seconds input isn't a whole number."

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
  --depth 1 --quiet "https://github.com/$KUBELAB_REPOSITORY.git" "$directory"
cd "$directory"

for entry in "${images[@]}"; do
  [[ -n "$(deployed_tags "${entry%%=*}")" ]] || fail "$KUBELAB_REPOSITORY has no tag for ${entry%%=*}."
done

deployed=$(deployed_tags "$IMAGE" | sort -V | tail -n 1)
if [[ "$(printf '%s\n' "$deployed" "$VERSION" | sort -V | tail -n 1)" == "$deployed" ]]; then
  echo "::notice::$KUBELAB_REPOSITORY already deploys $IMAGE:$deployed."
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

pr=$(gh api "repos/$KUBELAB_REPOSITORY/pulls" --method GET -f head="${KUBELAB_REPOSITORY%/*}:$BRANCH" --jq '.[0].number // empty')
if [[ -n "$pr" ]]; then
  gh api "repos/$KUBELAB_REPOSITORY/pulls/$pr" --method PATCH -f body="$BODY" -f title="$TITLE" --silent
else
  pr=$(gh api "repos/$KUBELAB_REPOSITORY/pulls" --method POST -f base=main -f body="$BODY" -f head="$BRANCH" -f title="$TITLE" --jq .number)
fi
printf '%s\n' changed=true "pr=$pr" >> "$GITHUB_OUTPUT"

if [[ "$AUTOMERGE" == true ]]; then
  # GitHub refuses auto-merge when the pull request can already merge; the wait below merges it.
  gh pr merge "$pr" --repo "$KUBELAB_REPOSITORY" --auto --squash || true
fi
if [[ "$WAIT" != true ]]; then
  exit 0
fi

deadline=$((SECONDS + TIMEOUT_SECONDS))
while true; do
  # A failed lookup is retried until the deadline.
  state=$(gh pr view "$pr" --repo "$KUBELAB_REPOSITORY" --json mergeStateStatus,state --jq '.state + " " + .mergeStateStatus') || true
  case "$state" in
    MERGED*) exit 0 ;;
    CLOSED*) fail "$KUBELAB_REPOSITORY#$pr was closed." ;;
    *CLEAN)
      if [[ "$AUTOMERGE" == true ]]; then
        gh pr merge "$pr" --repo "$KUBELAB_REPOSITORY" --squash || true
      fi
      ;;
  esac
  if ((SECONDS >= deadline)); then
    fail "$KUBELAB_REPOSITORY#$pr hasn't merged after $TIMEOUT_SECONDS seconds; check its Check run."
  fi
  sleep 3
done
