#!/usr/bin/env bash
# Docs check: a PR that changes code described in docs/ must update the matching docs, or say why not.
#
#   bash scripts/check-docs-updated.sh [BASE_REF]      (default BASE_REF: origin/main)
#
# Compares BASE_REF...HEAD (plus uncommitted changes, when run locally) against scripts/doc-map.txt.
# For every changed, non-test file that matches a map line, at least one of that line's docs must also
# have changed. An entry ending in "/" (e.g. "flows/") accepts any doc under that folder.
#
# Escape hatch: if the PR body (env PR_BODY, set by CI) has a line starting "Docs: not needed",
# the check passes and only lists what it would have asked for.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

base="${1:-origin/main}"
map="scripts/doc-map.txt"

changed="$( { git diff --name-only "$base"...HEAD; git diff --name-only HEAD 2>/dev/null || true; } | sort -u )"
if [ -z "$changed" ]; then
  echo "Docs check: no changed files against $base."
  exit 0
fi

changed_docs="$(printf '%s\n' "$changed" | grep -E '^docs/' || true)"
# Test files never need docs.
code="$(printf '%s\n' "$changed" | grep -vE '^docs/|/(test|androidTest|__tests__)/|\.test\.(ts|tsx|js)$' || true)"

# doc_changed <entry>: did this doc (or, for "dir/", anything under docs/dir/) change?
doc_changed() {
  local entry="docs/$1"
  if [[ "$entry" == */ ]]; then
    printf '%s\n' "$changed_docs" | grep -qF -- "$entry"
  else
    printf '%s\n' "$changed_docs" | grep -qxF -- "$entry"
  fi
}

missing=0
report=""
while IFS= read -r line; do
  case "$line" in ''|'#'*) continue ;; esac
  regex="${line%%->*}"; regex="$(printf '%s' "$regex" | sed -E 's/^[[:space:]]+|[[:space:]]+$//g')"
  docs="${line#*->}"
  [ "$regex" = "$line" ] && { echo "::error file=$map::Bad line (no '->'): $line"; exit 2; }

  hits="$(printf '%s\n' "$code" | grep -E -- "$regex" || true)"
  [ -z "$hits" ] && continue

  ok=0
  for d in $docs; do
    if doc_changed "$d"; then ok=1; break; fi
  done
  if [ "$ok" -eq 0 ]; then
    missing=1
    while IFS= read -r f; do
      report+="  $f"$'\n'"      → update one of: $(echo $docs | sed 's#\([^ ]*\)#docs/\1#g')"$'\n'
    done <<< "$hits"
  fi
done < "$map"

if [ "$missing" -eq 0 ]; then
  echo "Docs check: OK. Every mapped change has a matching doc update (or touches no mapped code)."
  exit 0
fi

if printf '%s\n' "${PR_BODY:-}" | tr -d '\r' | grep -qiE '^[[:space:]>*-]*docs:[[:space:]]*not needed'; then
  echo "Docs check: skipped by 'Docs: not needed' in the PR body. These changes would otherwise need docs:"
  printf '%s' "$report"
  exit 0
fi

echo "::error::Docs check failed: these changes are described in docs/, but no matching doc was updated."
printf '%s' "$report"
cat <<'EOF'

Fix it by either:
  - updating the listed doc(s) in this PR (see docs/README.md), or
  - adding a line to the PR description that starts with "Docs: not needed", plus the reason,
    e.g. "Docs: not needed (refactor, no behaviour change)".
The map of code paths to docs is scripts/doc-map.txt.
EOF
exit 1
