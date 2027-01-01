-- Aquora platform schema. Every tenant row carries org_id, and composite foreign keys (org_id, site_id)
-- make it impossible to attach a row to another organisation's site even if application code is wrong.
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  country char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  standard text NOT NULL DEFAULT 'who' CHECK (standard IN ('who', 'bis')),
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'team', 'pro', 'enterprise')),
  plan_status text NOT NULL DEFAULT 'active' CHECK (plan_status IN ('active', 'past_due', 'canceled')),
  billing_provider text CHECK (billing_provider IN ('stripe', 'razorpay', 'invoice')),
  billing_customer_id text,
  billing_subscription_id text UNIQUE,
  current_period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (length(email) <= 254 AND email = lower(email)),
  password_hash text NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'fr')),
  email_verified_at timestamptz,
  mfa_secret text,
  mfa_enabled_at timestamptz,
  mfa_last_step bigint NOT NULL DEFAULT 0,
  recovery_hashes text[] NOT NULL DEFAULT '{}',
  failed_logins int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  is_staff boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TABLE memberships (
  org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'analyst', 'tester', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX memberships_user ON memberships (user_id);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TABLE email_tokens (
  token_hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('verify', 'reset', 'invite')),
  email text NOT NULL,
  org_id uuid REFERENCES organizations ON DELETE CASCADE,
  role text CHECK (role IN ('admin', 'analyst', 'tester', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  CHECK ((kind = 'invite') = (org_id IS NOT NULL AND role IS NOT NULL))
);
CREATE INDEX email_tokens_email ON email_tokens (email, kind);
CREATE INDEX email_tokens_org ON email_tokens (org_id) WHERE org_id IS NOT NULL;

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scope text NOT NULL CHECK (scope IN ('read', 'write')),
  created_by uuid REFERENCES users ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX api_keys_org ON api_keys (org_id);

CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,31}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon double precision NOT NULL CHECK (lon BETWEEN -180 AND 180),
  source_type text NOT NULL CHECK (source_type IN ('river', 'lake', 'reservoir', 'stream', 'canal', 'spring', 'well', 'borehole', 'tap', 'piped', 'tank')),
  settlement text CHECK (settlement IN ('urban', 'rural')),
  population_served int CHECK (population_served >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, code)
);

CREATE TABLE readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  taken_at timestamptz NOT NULL,
  measured jsonb NOT NULL CHECK (jsonb_typeof(measured) = 'object' AND measured <> '{}'),
  level text NOT NULL CHECK (level IN ('safe', 'caution', 'boil', 'unsafe', 'unknown')),
  wqi real,
  note text CHECK (length(note) <= 500),
  method text NOT NULL DEFAULT 'field' CHECK (method IN ('field', 'lab', 'sensor')),
  lab_ref text CHECK (length(lab_ref) <= 80),
  status text NOT NULL CHECK (status IN ('pending', 'verified', 'rejected')),
  created_by uuid REFERENCES users ON DELETE SET NULL,
  reviewed_by uuid REFERENCES users ON DELETE SET NULL,
  reviewed_at timestamptz,
  client_id text CHECK (length(client_id) <= 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, site_id) REFERENCES sites (org_id, id) ON DELETE CASCADE,
  UNIQUE (org_id, client_id)
);
CREATE INDEX readings_site ON readings (org_id, site_id, taken_at DESC);
CREATE INDEX readings_org ON readings (org_id, taken_at DESC, id);

CREATE TABLE assessments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  as_of timestamptz NOT NULL DEFAULT now(),
  score real NOT NULL CHECK (score BETWEEN 0 AND 100),
  level text NOT NULL CHECK (level IN ('safe', 'caution', 'boil', 'unsafe')),
  confidence text NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  model_version text,
  result jsonb NOT NULL,
  FOREIGN KEY (org_id, site_id) REFERENCES sites (org_id, id) ON DELETE CASCADE
);
CREATE INDEX assessments_latest ON assessments (org_id, site_id, as_of DESC);
CREATE INDEX assessments_age ON assessments (as_of);

CREATE TABLE alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  site_id uuid NOT NULL,
  level text NOT NULL CHECK (level IN ('boil', 'unsafe')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  reasons jsonb NOT NULL DEFAULT '[]',
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by uuid REFERENCES users ON DELETE SET NULL,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  FOREIGN KEY (org_id, site_id) REFERENCES sites (org_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX alerts_one_live ON alerts (org_id, site_id) WHERE status <> 'resolved';
CREATE INDEX alerts_org ON alerts (org_id, opened_at DESC);

CREATE TABLE channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('email', 'sms', 'webhook')),
  target text NOT NULL CHECK (length(target) <= 500),
  secret text,
  min_level text NOT NULL DEFAULT 'boil' CHECK (min_level IN ('boil', 'unsafe')),
  lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'fr')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, kind, target)
);

CREATE TABLE jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  dedupe_key text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'dead')),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX jobs_ready ON jobs (run_at, id) WHERE status = 'queued';
CREATE INDEX jobs_running ON jobs (locked_until) WHERE status = 'running';
CREATE INDEX jobs_finished ON jobs (finished_at) WHERE status IN ('done', 'dead');
CREATE UNIQUE INDEX jobs_dedupe ON jobs (dedupe_key) WHERE status = 'queued' AND dedupe_key IS NOT NULL;

CREATE TABLE usage_monthly (
  org_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  month date NOT NULL,
  metric text NOT NULL CHECK (metric IN ('api_calls', 'sms')),
  count bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, month, metric)
);

CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid,
  user_id uuid,
  api_key_id uuid,
  action text NOT NULL,
  target text,
  detail jsonb NOT NULL DEFAULT '{}',
  request_id text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_org ON audit_log (org_id, at DESC);
CREATE INDEX audit_age ON audit_log (at);

-- payment provider events already handled (they retry, and may arrive twice)
CREATE TABLE billing_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- the public service (community reports, Field Kit pilot tests, chat preferences, live snapshot)
CREATE TABLE public_records (
  id uuid PRIMARY KEY,
  store text NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX public_records_store ON public_records (store, created_at DESC);
CREATE UNIQUE INDEX public_records_client ON public_records (store, (data->>'client_id')) WHERE data ? 'client_id';
CREATE TABLE public_kv (
  store text NOT NULL,
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (store, key)
);
CREATE INDEX public_kv_age ON public_kv (store, updated_at);
