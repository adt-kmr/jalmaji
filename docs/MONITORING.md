# Monitoring

**Logs.** One JSON line per event on stdout: `level, time, service, env, role, request_id, msg`. `docker compose logs web | grep <request_id>` finds a customer's failed request from the id in the error message. Passwords, tokens, cookies and phone-line secrets are not logged. Docker keeps 5 × 20 MB per service.

**Health.** `/healthz`: the process answers. `/readyz`: it can do its work, including the database. Caddy uses the first, so public pages survive a database outage. Docker and `deploy.sh` use the second. Neither is reachable from the internet.

**Metrics.** `/metrics` on web and worker, with the bearer token `METRICS_TOKEN`. Dashboard: `ssh -L 3001:127.0.0.1:3001 server`, then http://localhost:3001, user `admin`.

| Metric | Meaning |
|---|---|
| `aquora_http_request_seconds` | Requests by route, method and status |
| `aquora_db_query_seconds`, `aquora_db_pool` | Database time, errors, connections |
| `aquora_jobs`, `aquora_jobs_oldest_seconds`, `aquora_jobs_total` | Queue state, delay, outcomes |
| `aquora_notifications_total` | Alerts sent or failed, by channel |
| `aquora_source_request_seconds`, `aquora_source_cache_total` | Public data sources and cache |
| `aquora_assessments_total` | Verdicts by level |
| `aquora_model_*` | Model loaded, input support, inputs outside the training range |
| `aquora_auth_events_total` | Sign-ins, failures, lockouts |
| `aquora_backup_age_seconds`, `aquora_pilot_snapshot_age_seconds` | Freshness |

**Alerts.** `deploy/monitoring/rules.yml` has 14. Severity `page` means act now, `ticket` means this week. [RUNBOOK.md](RUNBOOK.md) says what to do for each. Alertmanager runs on the same server, so it cannot report that the server is gone: add an outside uptime check on `https://DOMAIN/` as well.

**Tracing.** Not built. With one process and one database, the request id joins the logs well enough.
