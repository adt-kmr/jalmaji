#!/bin/sh
# One backup: dump, restore it into a scratch database, compare, and only then encrypt, keep and report success.
set -eu
umask 077
dir=/backups; stamp=$(date -u +%Y%m%dT%H%M%SZ); work=$(mktemp -d "$dir/.work.XXXXXX"); scratch="aquora_verify_$$"
cleanup() { dropdb --if-exists --force "$scratch" 2>/dev/null || true; rm -rf "$work"; }
trap cleanup EXIT INT TERM

pg_dump -Fc -Z 6 -f "$work/db.dump"
createdb "$scratch"
pg_restore --exit-on-error --no-owner -d "$scratch" "$work/db.dump"
# rows can be added between dump and count, so the copy may lag slightly, but a table may not come back empty or short
for t in organizations users memberships sites readings audit_log; do
  live=$(psql -Atqc "SELECT count(*) FROM $t"); copy=$(psql -d "$scratch" -Atqc "SELECT count(*) FROM $t")
  if [ $((copy * 100)) -lt $((live * 95)) ]; then echo "backup verification failed: $t has $copy of $live rows" >&2; exit 1; fi
done
migrations=$(psql -d "$scratch" -Atqc "SELECT count(*) FROM schema_migrations"); [ "$migrations" -gt 0 ]

out="$dir/aquora-$stamp.dump.enc"
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -in "$work/db.dump" -out "$work/enc"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$work/enc" | cmp - "$work/db.dump"   # it can be opened again
mv "$work/enc" "$out"; (cd "$dir" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
offsite=false
if [ -n "${OFFSITE_REMOTE:-}" ]; then rclone copy --retries 3 --timeout 2m "$out" "$OFFSITE_REMOTE/" && rclone copy --retries 3 "$out.sha256" "$OFFSITE_REMOTE/"; offsite=true; else echo "warning: OFFSITE_REMOTE is not set, this backup exists only on this server" >&2; fi
find "$dir" -maxdepth 1 -name 'aquora-*.dump.enc*' -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
psql -qc "INSERT INTO public_kv (store, key, value, updated_at) VALUES ('ops', 'last-backup', jsonb_build_object('file', '$(basename "$out")', 'offsite', $offsite), now()) ON CONFLICT (store, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()"
echo "backup ok: $(basename "$out") ($(wc -c < "$out") bytes, offsite=$offsite)"
