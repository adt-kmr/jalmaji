# Testing

```bash
docker compose up -d db
export TEST_DATABASE_URL=postgres://aquora:aquora@127.0.0.1:5432/aquora   # each run creates and drops its own database
(cd web && npm ci && npm run lint && npm test && npm run model:verify)
pytest -q && ruff check aquora api scripts tests
(cd voice && npm ci && npm run typecheck && npm test)
```

| Suite | Covers |
|---|---|
| `platform`, `billing` | Tenant isolation, roles, accounts, two-step sign-in, readings, alerts, limits, reports, signed payment events |
| `core`, `resilience` | Configuration, crypto, webhooks to internal addresses, poisons, queue retries, dead jobs, worker crash, database loss |
| `app`, `live`, `assess`, `xgb`, `ops`, `command`, `public` | The original product, unchanged behaviour |
| `tests/` (Python) | Package and model API |
| `scripts/smoke.js URL` | Read-only check of any deployment |
| `scripts/e2e.js URL MAILPIT` | A customer's whole journey, never on the live service |
| `scripts/load.js URL EMAIL PASSWORD` | Budgets below |

## Results, 1 January 2027

Web 87 of 87, Python 34 of 34, voice 4 of 4. The production stack ran locally: smoke, journey, backup, restore, upgrade, failed release with automatic return, rollback.

**Load**, through TLS on a developer laptop shared with other containers; 76 water points, 20,000 tests, 4,500 assessments. Your server will differ: run it there and adjust.

| Request | Connections | Requests/s | p50 | p99 | Budget p99 |
|---|---|---|---|---|---|
| Water points | 20 | 711 | 26 ms | 42 ms | 250 ms |
| One water point | 20 | 778 | 25 ms | 38 ms | 250 ms |
| 50 tests | 20 | 284 | 68 ms | 105 ms | 250 ms |
| Public summary | 50 | 4,539 | 9 ms | 38 ms | 250 ms |
| Landing page | 50 | 2,308 | 19 ms | 70 ms | 250 ms |
| Spike | 200 | 706 | 262 ms | 864 ms | 2,500 ms |
| Stress | 400 | 556 | 613 ms | 2,018 ms | no errors |

A 60-second mixed run made 41,306 requests without an error, and memory stayed at 125 MB. That is too short to prove there is no slow leak: watch the memory graph in the first weeks, or run `load.js` with a long duration on staging.

**Failure drills.** Restarting web under load: 4,817 requests, none failed, longest wait 6.9 s. Database stopped: public pages stay up, the console answers 503 with a clear message, and it recovers by itself within a second of the database returning.
