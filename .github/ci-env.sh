#!/usr/bin/env bash
# Throwaway settings for the CI stack: every secret is new and dies with the runner.
set -euo pipefail
cd "$(dirname "$0")/../deploy"
r() { openssl rand -hex 32; }
cat > .env <<E
SITE_DOMAIN=localhost
ACME_EMAIL=ci@example.org
PUBLIC_URL=https://localhost
POSTGRES_PASSWORD=$(r)
APP_SECRET=$(r)
METRICS_TOKEN=$(r)
BACKUP_PASSPHRASE=$(r)
SMTP_URL=smtp://mail:1025
OPERATOR_NAME=CI
OPERATOR_ADDRESS=CI
OPERATOR_EMAIL=ci@example.org
COMMERCIAL_USE=false
E
chmod 600 .env
cat > compose.override.yml <<'E'
services:
  mail: { image: "axllent/mailpit:v1.27", networks: [inside, outside], ports: ["127.0.0.1:8025:8025"] }
E
AQUORA_IMAGE=aquora-web:ci docker compose up -d mail
