# Runbook and troubleshooting

All commands run in `/opt/aquora` after `export AQUORA_IMAGE=$(sed -n 1p .release)`.

```bash
docker compose ps                                    # what runs, what is healthy
docker compose logs --since 30m web worker | grep '"level":"error"'
docker compose exec web node scripts/admin.js        # list of operator commands
docker compose restart worker                        # safe at any time: jobs resume
docker compose stop worker                           # stops all alerts and e-mail: tell someone
```

## Alerts

| Alert | Check | Do |
|---|---|---|
| ServiceDown | `ps`, last logs | Exit code 78: a setting is wrong, the log names it. Exit code 1: database unreachable or migration missing. After a deployment: `deploy.sh rollback` |
| HighErrorRate | Errors by route in Grafana | Right after a deployment: roll back. Otherwise read the log for the route |
| SlowRequests | Database p95, CPU | `log_min_duration_statement` prints slow queries in the `db` log |
| DatabaseErrors | `docker compose logs db`, `df -h` | Full disk: enlarge it. Too many connections: lower `DB_POOL_MAX` |
| JobBacklog | Is the worker healthy? `admin.js jobs queued` | Restart the worker. Customers' alerts are late: say so if over an hour |
| DeadJobs | `admin.js jobs dead` | Fix the cause shown, then `admin.js retry <id>`. Dead `email` or `notify` jobs mean somebody was not warned |
| NotificationsFailing | Provider status page, credit, credentials | Tell affected customers by another way. Then `retry all` |
| BackupTooOld | `docker compose logs backup` | Run `docker compose exec backup backup.sh` and read the error |
| SourceFailing | Which host | Usually wait. HTTP 429 or 403 from Open-Meteo: check the plan's quota. Results say how many sources answered |
| PilotDataOld | Worker logs, `pilot-refresh` jobs | Same causes as SourceFailing |
| ModelNotLoaded | Web log at start-up | The file does not match its checksum: deploy the image again. Assessments continue without chemistry |
| ModelInputDrift | [MLOPS.md](MLOPS.md) | Expected outside southern Africa: the model already weighs less there |
| LoginAttack | Addresses in the Caddy log | Accounts lock after 10 failures for 15 minutes. Block the network in the firewall if it goes on |
| MemoryHigh | Grafana memory | Restart the service, then look for what grew |

## Common questions from customers

| Problem | Cause |
|---|---|
| "No confirmation e-mail" | Spam folder, or `admin.js jobs dead`. Signing up again sends a new link |
| "I lost my phone" (two-step sign-in) | A recovery code. Without one, verify the person's identity by a call, then clear `mfa_secret` and `mfa_enabled_at` in `users` and note it in the ticket |
| "It says boil although our test was good" | Heavy rain, an old test, or a test still waiting for review. The reasons are on the water point's page |
| "It stays unsafe" | A measured poison counts for a year, until a newer test of the **same** parameter is within the limit |
| "Our test does not count" | Tests by the *tester* role wait for an analyst's review |

## Regular work

| When | What |
|---|---|
| Daily | Open alerts, `admin.js jobs dead`, `admin.js review-queue` |
| Weekly | Dependabot updates; merge when CI is green |
| Monthly | Open-Meteo usage against the plan, disk space, `admin.js model-performance` |
| Every 3 months | Restore drill, list of staff and API keys, server access |
