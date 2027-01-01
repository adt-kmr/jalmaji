# Backup and disaster recovery

| | Value |
|---|---|
| Frequency | Daily at `BACKUP_HOUR_UTC` (20:00 UTC = 01:30 in India), and before every deployment |
| Most data you can lose (RPO) | 24 hours. For less, use managed PostgreSQL with point-in-time recovery |
| Time to be back (RTO) | Target 2 hours on a new server. The database restore itself took seconds with test data; time it with yours |
| Kept | 14 days on the server (`BACKUP_KEEP_DAYS`). Set the off-site retention at the storage provider |
| Encryption | AES-256, key from `BACKUP_PASSPHRASE` |
| Verification | Every backup is restored into a scratch database, compared, encrypted and opened again before it counts. The `BackupTooOld` alert fires otherwise |

**Without `OFFSITE_REMOTE` the backups die with the server.** The script warns each time. Use a bucket at another provider, with versioning, and a key that cannot delete.

Everything of value is in PostgreSQL. The `web-data` volume is a cache. Settings are in `deploy/.env`, which belongs in your password manager. Model files are in git.

## Restore: damaged or deleted data

Never over the live database: the script refuses.

```bash
cd /opt/aquora
export AQUORA_IMAGE=$(sed -n 1p .release)
docker compose exec backup sh -c 'ls -lh /backups'
docker compose exec backup restore.sh aquora-20270101T200000Z.dump.enc aquora_restored
# look at it; copy single rows back with psql, or switch completely:
docker compose stop web worker
docker compose exec db psql -U aquora -d postgres -c 'ALTER DATABASE aquora RENAME TO aquora_damaged' -c 'ALTER DATABASE aquora_restored RENAME TO aquora'
docker compose start web worker
```

If the rename reports open connections, stop `backup` for a moment too. Keep `aquora_damaged` until you are sure.

## Restore: server lost

1. New server as in [DEPLOYMENT.md](DEPLOYMENT.md), with the **same** `.env`.
2. `docker compose up -d db backup`, then copy the newest file and its `.sha256` in: `docker compose exec backup rclone copy "$OFFSITE_REMOTE" /backups --max-age 48h`.
3. `restore.sh <file> aquora_restored`, rename as above.
4. `bash deploy.sh <image>`, move the DNS record, run `smoke.js`.
5. Tell customers which hours are missing. Payment events that arrived meanwhile are sent again by the providers; compare subscriptions once by hand.

## Drill

Every three months, restore the newest off-site file on another machine and write down the time. A backup and restore (including wrong passphrase and refusal to overwrite the live database) was run on 1 January 2027 on a local copy of the stack, and CI repeats it on each change.
