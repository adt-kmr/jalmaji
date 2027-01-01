#!/usr/bin/env bash
# release.sh <aquora-1.0.0.tar.gz>   build a version on this server and deploy it. No registry needed.
# Make the archive on your computer: git archive --format=tar.gz -o aquora-1.0.0.tar.gz production
set -euo pipefail
file=$(realpath "${1:?usage: release.sh <aquora-VERSION.tar.gz>}"); here=$(realpath "$(dirname "$0")")
version=$(basename "$file" .tar.gz); version=${version#aquora-}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "name the file like aquora-1.0.0.tar.gz"; exit 1; }
image=aquora-web:$version
if grep -qxF "$image" "$here/.release" 2>/dev/null; then echo "$version was deployed before: use a new number, or 'bash deploy.sh rollback' to go back"; exit 1; fi
src=$(mktemp -d); trap 'rm -rf "$src"' EXIT
tar -xzf "$file" -C "$src"
docker build -f "$src/web/Dockerfile" -t "$image" "$src"
# the archive has no .env, secrets/ or .release, so yours stay. Files are replaced, not rewritten: this script may be one of them.
tar -C "$src/deploy" -cf - . | tar -C "$here" --no-overwrite-dir -xf -
cd "$here"
bash deploy.sh "$image"
