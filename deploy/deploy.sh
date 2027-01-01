#!/usr/bin/env bash
# deploy.sh <image>      deploy a version, for example ghcr.io/you/aquora-web@sha256:...
# deploy.sh rollback     go back to the version before
# Order: checks, pull, backup, migrate, start, health. If health fails, the previous image comes back by itself.
# Migrations only ever add (docs/DATABASE_DESIGN.md), so the previous version keeps working on the new schema.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "deploy/.env is missing (copy .env.example)"; exit 1; }
[ "$(stat -c %a .env)" = 600 ] || { echo "run: chmod 600 deploy/.env"; exit 1; }
state=.release; touch "$state"
current=$(sed -n 1p "$state"); previous=$(sed -n 2p "$state")
want=${1:?usage: deploy.sh <image> | rollback}
if [ "$want" = rollback ]; then [ -n "$previous" ] || { echo "no previous version recorded"; exit 1; }; want=$previous; fi
dc() { AQUORA_IMAGE="$1" docker compose --env-file .env "${@:2}"; }

healthy() {
  for _ in $(seq 1 40); do
    ok=0; for s in web worker; do id=$(dc "$1" ps -q "$s"); [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$id")" = healthy ] && ok=$((ok + 1)); done
    [ "$ok" = 2 ] && return 0; sleep 3
  done
  return 1
}

docker image inspect "$want" >/dev/null 2>&1 || docker pull "$want"
dc "$want" config -q
[ "$1" = rollback ] || dc "$want" build -q backup
dc "$want" up -d db backup
if [ -n "$current" ] && [ "${1}" != rollback ]; then echo "backing up first"; dc "$want" exec -T backup backup.sh; fi
dc "$want" run --rm migrate
dc "$want" up -d --remove-orphans caddy web worker
# a mounted file that was replaced is only seen by a new container
dc "$want" exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - Caddyfile || dc "$want" up -d --no-deps --force-recreate caddy
if healthy "$want"; then
  [ "$want" = "$current" ] || printf '%s\n%s\n' "$want" "$current" > "$state"
  echo "deployed $want"
else
  echo "the new version is not healthy; its last log lines:"; dc "$want" logs --tail 40 web worker
  if [ -n "$current" ] && [ "$current" != "$want" ]; then echo "going back to $current"; dc "$current" up -d web worker; healthy "$current" && echo "previous version is running again"; fi
  exit 1
fi
