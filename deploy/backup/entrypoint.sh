#!/bin/sh
# Daily at BACKUP_HOUR_UTC. A failed run is retried after an hour; the BackupTooOld alert fires if none succeeds.
set -u
while :; do
  now=$(date -u +%s); next=$(( now / 86400 * 86400 + ${BACKUP_HOUR_UTC:-20} * 3600 )); [ "$next" -gt "$now" ] || next=$((next + 86400))
  sleep $((next - now)) & wait $!
  until backup.sh; do echo "backup failed, trying again in an hour" >&2; sleep 3600 & wait $!; done
done
