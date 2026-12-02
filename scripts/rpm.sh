#!/usr/bin/env bash
# Build the claude-claus rpm with qrpm, without node_modules in it.
#
#   scripts/rpm.sh [qrpm options]      (npm run rpm -- [qrpm options]; e.g. -v to see rpmbuild)
#
# qrpm packs the whole directory it runs in into the rpm's source tarball. In the repository
# that would take node_modules (over a gigabyte) along, which the package does not need: it
# installs only the built files of dist/. So this builds dist/ here, copies the files that
# packaging/qrpm.yml lists (and qrpm.yml itself) into an empty staging directory, runs qrpm
# there and puts the rpm in the repository.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"
command -v qrpm >/dev/null || { echo "rpm.sh: qrpm not found: gem install qrpm (needs ruby, rubygems, rpm-build)" >&2; exit 1; }

# dist/: the bundle; it also checks qrpm.yml's version and file list against it
[ -d node_modules ] || npm ci --no-audit --no-fund
npm run dist

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp packaging/qrpm.yml "$STAGE/qrpm.yml"
# The files qrpm.yml installs: its list items (plain or "file:") that are files of the repository
n=0
while IFS= read -r f; do
  [ -f "$f" ] || continue
  mkdir -p "$STAGE/$(dirname "$f")"
  cp -p "$f" "$STAGE/$f"
  n=$((n + 1))
done < <(sed -n -E 's/^[[:space:]]*-[[:space:]]+(file:[[:space:]]*)?([^[:space:]:/][^[:space:]]*)[[:space:]]*$/\2/p' packaging/qrpm.yml)
echo "rpm.sh: $n files staged in $STAGE ($(du -sh "$STAGE" | cut -f1))"

# The staging directory is no git repository, so qrpm has no uncommitted changes to refuse
(cd "$STAGE" && qrpm "$@")
mv "$STAGE"/*.rpm "$REPO/"
ls -la "$REPO"/*.rpm
