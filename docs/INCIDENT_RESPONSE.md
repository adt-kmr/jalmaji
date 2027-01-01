# Incident response

| Level | Example | Start within |
|---|---|---|
| 1 | Water shown as safe when it is not; data of one customer visible to another; service down; alerts not sent | 30 minutes, any time |
| 2 | One channel or one feature broken; slow | 4 working hours |
| 3 | Cosmetic, a single source missing | Next working day |

1. **One person leads** and writes a timeline. Name them before launch.
2. **Limit the harm first**, find the cause later: `deploy.sh rollback`, stop a channel, or stop `web`.
3. **Wrong safety verdict:** contact affected customers directly, by phone if needed. Do not wait for the analysis. `assessments.result` keeps what was shown, the reasons and the model version.
4. **Possible data breach:** keep the logs and a database copy before changing anything. Then rotate what was exposed (table below), work out whose data from `audit_log`, and call your lawyer. Indian, EU and other laws set short reporting deadlines; have the exact ones for your markets confirmed before launch.
5. **Tell customers** what happened, what it means for them and what they should do, even before you know everything.
6. **Within a week**, write down cause, what helped and what changes, including the test that would have caught it.

| Exposed | Do | Effect |
|---|---|---|
| `APP_SECRET` | New value, then clear `mfa_secret` and `mfa_enabled_at` for all users | Everyone sets up two-step sign-in again |
| Sessions | `DELETE FROM sessions` | Everyone signs in again |
| Customer API key | Settings > API keys, revoke | Immediate |
| `POSTGRES_PASSWORD` | `ALTER USER aquora PASSWORD`, then `.env`, then restart | Short outage |
| Payment, mail or SMS keys | Replace at the provider, then `.env` and `deploy.sh` with the same image | Short |
| `BACKUP_PASSPHRASE` | New value; delete or re-encrypt the old files | Old backups need the old passphrase |
