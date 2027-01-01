# Deployment

One Linux server runs everything: Caddy (TLS), web, worker, PostgreSQL, daily backup, and optionally Prometheus and Grafana. [ADR 1](adr/README.md) explains why this and not a cluster.

> The steps were tested on a local copy of this stack. The launch scripts were also run on 1 January 2027 in an Ubuntu 24.04 container standing in for a new server, with a local mail server and backup store. They have **not** been run on a public server, so Let's Encrypt certificates and the GitHub release workflow are unproven.

## Server

- 2 vCPU, 4 GB memory, 40 GB disk, Ubuntu LTS, x86-64. For Indian customers choose a Mumbai, Bengaluru or Hyderabad region.
- Firewall: 22 (your address only), 80 and 443. Nothing else.
- Docker Engine with the compose plugin, automatic security updates, a `deploy` user in the `docker` group.
- A DNS A record for your domain pointing at the server.

## First deployment

**Use [LAUNCH.md](LAUNCH.md)**: scripts do the steps below for you and check them.

```bash
sudo install -d -o deploy /opt/aquora        # then copy the deploy/ folder into it
cd /opt/aquora
cp .env.example .env && chmod 600 .env       # fill it in; ENVIRONMENT_VARIABLES.md explains each line
install -d -m 755 secrets                    # monitoring only
grep ^METRICS_TOKEN= .env | cut -d= -f2 | tr -d '\n' > secrets/metrics_token
cp monitoring/alertmanager.example.yml secrets/alertmanager.yml   # fill in the mail account
bash deploy.sh ghcr.io/OWNER/REPO/web@sha256:...
docker compose --profile monitoring up -d    # set AQUORA_IMAGE to the same image first
```

Without a registry, `bash release.sh aquora-1.0.0.tar.gz` builds on the server and deploys.

Keep `APP_SECRET` and `BACKUP_PASSPHRASE` in a password manager as well. Without the first, two-step sign-in is lost after a restore. Without the second, the backups cannot be opened.

Then check from your computer: `node web/scripts/smoke.js https://your-domain`.

Make yourself staff after signing up and switching on two-step sign-in: `docker compose exec web node scripts/admin.js staff you@example.com on`.

## Updating

`bash deploy.sh <image>` backs up, migrates, starts the new version and waits until it is healthy. If it is not healthy within two minutes, the previous version comes back and the script exits with an error. Requests wait a few seconds at the proxy during the switch; in the drill none failed.

**By GitHub:** a tag `v1.2.3` runs all checks, publishes the image with an SBOM and provenance, waits for an approval, then runs the same script over SSH. It needs, in the repository settings: environment `production` with a required reviewer, variables `DEPLOY_HOST` and `PUBLIC_URL`, secrets `DEPLOY_SSH_KEY` and `DEPLOY_KNOWN_HOSTS`.

## Going back

`bash deploy.sh rollback` starts the previous version. The database is not rolled back: migrations only add things, so the older version still works. If data itself was damaged, use [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md).

## Database migrations

Add `web/lib/db/migrations/00N_name.sql`. Rules: never edit an applied file (its checksum is verified), only add nullable or defaulted columns, and remove a column two releases after the code stopped using it. Test with `npm run migrate` on a restored backup first.

## Payments and channels

| Provider | Where to point it |
|---|---|
| Razorpay webhook | `https://DOMAIN/api/v1/billing/razorpay/webhook`, all `subscription.*` events |
| Stripe webhook | `https://DOMAIN/api/v1/billing/stripe/webhook`, `customer.subscription.*`, `invoice.*` and `checkout.session.completed` |
| Africa's Talking voice | `https://DOMAIN/api/ivr/voice/<IVR_WEBHOOK_SECRET>` |

## Go-live checklist

- [ ] `smoke.js` passes from outside
- [ ] A backup reached the off-site store, and a restore from it worked
- [ ] Alertmanager delivered a test alert to a person
- [ ] Sign-up, password reset and an alert e-mail arrived in Gmail and Outlook (SPF, DKIM and DMARC set)
- [ ] Data licences, payment provider and legal pages settled
- [ ] Two people can reach the server and the password manager

## Growing

First a larger server. The measured limit is about 700 console requests per second on a developer laptop, far above what hundreds of customers need. Next, move PostgreSQL to a managed service (`DATABASE_URL`, `DATABASE_SSL=verify`) for point-in-time recovery. Then add web containers on further servers: they keep no state that matters, though rate limits are counted per process.
