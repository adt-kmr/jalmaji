#!/bin/sh
# restore.sh <file.dump.enc> <new-database-name>
# Restores into a NEW database, never over the live one. docs/DISASTER_RECOVERY.md explains the switch.
set -eu
umask 077
file=${1:?usage: restore.sh <file.dump.enc> <new-database-name>}; target=${2:?usage: restore.sh <file.dump.enc> <new-database-name>}
case "$target" in *[!a-z0-9_]*) echo "use only a-z, 0-9 and _ in the name" >&2; exit 2;; esac
[ "$target" != "${PGDATABASE:-aquora}" ] || { echo "refusing to restore over the live database" >&2; exit 2; }
[ -f "$file" ] || file="/backups/$file"
(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
work=$(mktemp); trap 'rm -f "$work"' EXIT INT TERM
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" -out "$work"
createdb "$target"
pg_restore --exit-on-error --no-owner --single-transaction -d "$target" "$work"
psql -d "$target" -c "SELECT (SELECT count(*) FROM organizations) AS organisations, (SELECT count(*) FROM sites) AS sites, (SELECT count(*) FROM readings) AS readings, (SELECT max(created_at) FROM readings) AS newest_reading"
echo "restored into $target"
