# Database

PostgreSQL 16. Schema: `web/lib/db/migrations/`. Applied files and checksums: `schema_migrations`.

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : in
  users ||--o{ sessions : opens
  organizations ||--o{ sites : owns
  sites ||--o{ readings : "tested by"
  sites ||--o{ assessments : "assessed as"
  sites ||--o{ alerts : raises
  organizations ||--o{ channels : notifies
  organizations ||--o{ api_keys : issues
  organizations ||--o{ usage_monthly : uses
```

| Table | Notes |
|---|---|
| `sites`, `readings`, `assessments`, `alerts` | Foreign key `(org_id, site_id)`: a row cannot belong to another organisation's site |
| `readings` | `client_id` unique per organisation: a phone that sends twice stores once. `status` pending, verified, rejected |
| `alerts` | A partial unique index allows one unresolved alert per site |
| `sessions`, `api_keys`, `email_tokens` | Only SHA-256 hashes |
| `jobs` | Queue: claimed with `SKIP LOCKED`, lease, back-off, `dead` after the last attempt. `dedupe_key` prevents doubles |
| `billing_events` | Each provider event is handled once |
| `audit_log` | Who did what. No foreign keys, so it survives deletions |
| `public_records`, `public_kv` | The public pilot: field tests, reports, chat settings, snapshot |

**Money and measurements.** No amounts are stored: the providers are the source. `measured` is JSON checked against a fixed list of parameters and ranges.

**Deleting.** An organisation is hidden at once and removed after 30 days by the daily `cleanup` job, together with expired sessions, tokens, old assessments and logs.

**Limits.** Pool of 10 per process, 10 s per query, 5 s to connect. Lists use keyset cursors. Indexes follow the queries: per site and per organisation, newest first.
