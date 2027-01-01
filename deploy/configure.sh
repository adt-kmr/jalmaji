#!/usr/bin/env bash
# Asks for your settings and writes .env, making the random secrets itself. Never overwrites an existing .env.
# shellcheck disable=SC2154  # ask() assigns them by name
set -euo pipefail
cd "$(dirname "$0")"
[ ! -e .env ] || { echo ".env exists already. Change single lines with: nano $(pwd)/.env"; exit 1; }
umask 077

# ask <variable> <question> <pattern> [secret]; an answer that does not fit is asked again
ask() {
  local v
  while :; do
    if [ "${4:-}" = secret ]; then read -rsp "$2: " v || exit 1; echo; else read -rp "$2: " v || exit 1; fi
    v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
    [[ $v == *[\'\"\\\$]* ]] && { echo "  quotes, \\ and \$ are not possible here"; continue; }
    [[ $v =~ $3 ]] && break
    echo "  that does not look right, please try again"
  done
  printf -v "$1" %s "$v"
}
# percent-encode, so that any password is safe inside SMTP_URL
enc() { local s=$1 o="" c i; for ((i = 0; i < ${#s}; i++)); do c=${s:i:1}; case $c in [a-zA-Z0-9._~-]) o+=$c;; *) printf -v c '%%%02X' "'$c"; o+=$c;; esac; done; printf %s "$o"; }
mail='^[^@[:space:]<>]+@[^@[:space:]<>]+\.[^@[:space:]<>]+$'; any='^.+$'

echo "-- Address"
ask domain "Domain of the service, like app.example.com" '^([a-z0-9-]+\.)+[a-z]{2,}$'
ask oncall "Your e-mail, for certificate and alarm messages" "$mail"
echo "-- Shown on the terms and privacy pages"
ask name "Name of the person or company that runs the service" "$any"
ask address "Postal address, in one line" "$any"
ask contact "Public contact e-mail" "$mail"
echo "-- Sending e-mail"
ask host "SMTP host (Resend: smtp.resend.com)" '^[a-zA-Z0-9.-]+$'
ask port "SMTP port with TLS from the start (usually 465; Resend also 2465)" '^[0-9]{2,5}$'
ask user "SMTP user (Resend: resend)" "$any"
ask pass "SMTP password or API key (not shown)" "$any" secret
ask from "Sender address, like no-reply@example.com" "$mail"
echo "-- Off-site backup (S3-compatible; leave the bucket empty to do it later)"
ask bucket "Bucket name" '^[a-z0-9.-]*$'
endpoint='' region='' key='' skey=''
if [ -n "$bucket" ]; then
  ask endpoint "Endpoint (Cloudflare R2: https://ACCOUNT_ID.r2.cloudflarestorage.com)" '^https://[^/[:space:]]+$'
  ask region "Region (Cloudflare R2: auto)" '^[a-z0-9-]+$'
  ask key "Access key ID" "$any"
  ask skey "Secret access key (not shown)" "$any" secret
fi
echo "-- Licence: a business, even before its first sale, should answer yes"
ask commercial "Commercial use? yes or no" '^(yes|no)$'
meteo=''; use=false
if [ "$commercial" = yes ]; then use=true; ask meteo "Open-Meteo API key (not shown)" "$any" secret; fi

metrics=$(openssl rand -hex 24)
declare -A set=(
  [SITE_DOMAIN]=$domain [PUBLIC_URL]="https://$domain" [ACME_EMAIL]=$oncall
  [POSTGRES_PASSWORD]=$(openssl rand -hex 24) [APP_SECRET]=$(openssl rand -hex 32) [METRICS_TOKEN]=$metrics
  [BACKUP_PASSPHRASE]=$(openssl rand -hex 32) [GRAFANA_PASSWORD]=$(openssl rand -hex 16)
  [SMTP_URL]="smtps://$(enc "$user"):$(enc "$pass")@$host:$port" [MAIL_FROM]="Aquora <$from>"
  [OPERATOR_NAME]=$name [OPERATOR_ADDRESS]=$address [OPERATOR_EMAIL]=$contact
  [COMMERCIAL_USE]=$use [OPEN_METEO_API_KEY]=$meteo
  [OFFSITE_REMOTE]=${bucket:+offsite:$bucket/aquora} [OFFSITE_ENDPOINT]=$endpoint [OFFSITE_REGION]=$region
  [OFFSITE_ACCESS_KEY_ID]=$key [OFFSITE_SECRET_ACCESS_KEY]=$skey
)
while IFS= read -r line; do
  k=${line%%=*}
  if [[ $line =~ ^[A-Z_]+= ]] && [ -n "${set[$k]+x}" ]; then
    if [ -n "${set[$k]}" ]; then printf "%s='%s'\n" "$k" "${set[$k]}"; else printf '%s=\n' "$k"; fi
  else printf '%s\n' "$line"; fi
done < .env.example > .env.new

# Monitoring runs as other users, so these two must be readable; /opt/aquora itself is closed to others.
install -d -m 755 secrets
printf %s "$metrics" > secrets/metrics_token
mport=587; case $port in 2465) mport=2587;; esac   # Alertmanager uses STARTTLS
cat > secrets/alertmanager.yml <<Y
route: { receiver: team, group_by: [alertname], group_wait: 30s, repeat_interval: 12h, routes: [{ matchers: ['severity="page"'], receiver: team, repeat_interval: 1h }] }
receivers:
  - name: team
    email_configs: [{ to: '$oncall', from: '$from', smarthost: '$host:$mport', auth_username: '$user', auth_password: '$pass', send_resolved: true }]
Y
chmod 644 secrets/metrics_token secrets/alertmanager.yml
mv .env.new .env
echo
echo "Written: $(pwd)/.env"
echo "Now save the lines APP_SECRET and BACKUP_PASSPHRASE in a password manager. Show them with:"
echo "  grep -E '^(APP_SECRET|BACKUP_PASSPHRASE)=' $(pwd)/.env"
