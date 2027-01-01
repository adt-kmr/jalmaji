# Environment variables

The web app and worker read them once at start-up (`web/lib/core/config.js`). A wrong or missing value stops the process with exit code 78 and a list of every problem. An empty value means "not set". "Prod" = required when `NODE_ENV` is `production` or `staging`. Template: `deploy/.env.example`.

| Variable | Allowed | Default | Notes |
|---|---|---|---|
| `NODE_ENV` | development, test, staging, production | development | |
| `PROCESS_ROLE` | all, web, worker | all | Set by compose |
| `PORT` | 1–65535 | 3000 | |
| `LOG_LEVEL` | debug, info, warn, error, fatal, silent | info | |
| `PUBLIC_URL` | URL | http://localhost:3000 | Prod: https. Used in e-mail links and the cross-site check |
| `TRUST_PROXY_HOPS` | 0–5 | 0 | Proxies in front. Too high lets clients fake their address |
| `REQUEST_TIMEOUT_MS` | 5000–300000 | 90000 | |
| `SHUTDOWN_TIMEOUT_MS` | 1000–120000 | 15000 | |
| `DATABASE_URL` | postgres://… | | **Prod**. Without it, only the public demo runs |
| `DATABASE_SSL` | disable, require, verify | disable | `verify` for a managed database |
| `DB_POOL_MAX` | 1–100 | 10 | Per process; PostgreSQL allows 60 in total |
| `DB_STATEMENT_TIMEOUT_MS` | 100–120000 | 10000 | |
| `DB_CONNECT_TIMEOUT_MS` | 100–60000 | 5000 | |
| `APP_SECRET` | 32+ characters | | **Prod**. Encrypts two-step secrets. Never lose it |
| `SESSION_DAYS` | 1–90 | 14 | |
| `SIGNUPS_ENABLED` | true, false | true | |
| `METRICS_TOKEN` | 16+ characters | | **Prod** |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `OPERATOR_EMAIL` | text, e-mail | | **Prod**. Shown on the legal pages |
| `COMMERCIAL_USE` | true, false | | **Prod**, no default on purpose |
| `OPEN_METEO_API_KEY` | text | | Required when `COMMERCIAL_USE=true` |
| `WHO_DATA_LICENSED` | true, false | false | |
| `CHEMISTRY_MODEL_RIGHTS_CONFIRMED` | true, false | false | |
| `OVERPASS_URLS` | 1–5 URLs, commas | two public servers | Map of water points |
| `SIMULATION_ACCESS` | public, staff, off | staff in prod, else public | Ops and Command consoles |
| `SMTP_URL` | smtp(s)://… | | **Prod** |
| `MAIL_FROM` | text | Aquora <no-reply@localhost> | |
| `SMS_PROVIDER` | none, twilio, msg91, africastalking | none | |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | text | | With twilio |
| `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` | text | | With msg91. DLT template with one variable, `message` |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID` | text | | With africastalking; sender optional |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_TEAM`, `STRIPE_PRICE_PRO` | text | | All or none; needs `COMMERCIAL_USE=true` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_TEAM`, `RAZORPAY_PLAN_PRO` | text | | Same |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_URL` | text, https | | Without a URL the bot polls |
| `IVR_WEBHOOK_SECRET` | 16+ characters | | Opens the phone-line address |
| `VOICE_AGENT_TOKEN` | 16+ characters | | Same value in the voice agent |
| `LLM_URL`, `LLM_MODEL`, `LLM_API`, `LLM_KEY` | URL or `off`, text | local Ollama | The production template says `off` |
| `LLM_TIMEOUT_MS` | 1000–120000 | 25000 | |
| `ML_API_URL`, `ML_API_KEY` | URL, 32+ characters | | Optional Python API |
| `DATA_DIR`, `PILOT_SITES` | path | | Cache folder; pilot list |
| `RETENTION_ASSESSMENT_DAYS` | 30–3650 | 730 | |
| `RETENTION_AUDIT_DAYS` | 90–3650 | 730 | |

**Only for `deploy/`:** `SITE_DOMAIN`, `ACME_EMAIL`, `POSTGRES_PASSWORD` (hex), `BACKUP_PASSPHRASE`, `BACKUP_KEEP_DAYS` (14), `BACKUP_HOUR_UTC` (20), `OFFSITE_REMOTE` and the other `OFFSITE_*`, `GRAFANA_PASSWORD`.

**Python API:** `AQUORA_ENV`, `ML_API_KEY`, `MODEL_SHA256` (required in production to load a model), `DEMO_DATA`. **Voice agent:** `voice/.env.example`.
