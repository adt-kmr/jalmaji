# Launch, step by step

From nothing to a running service with your own domain, e-mail and off-site backup. Do the steps in order. Replace `app.example.com` and `203.0.113.10` with your domain and server address. Background: [DEPLOYMENT.md](DEPLOYMENT.md).

Never paste passwords or keys into a chat, an e-mail or git. `configure.sh` asks for them on the server.

| You need | Suggestion | Cost (check before you buy) |
|---|---|---|
| Server | Amazon Lightsail, Mumbai, Ubuntu 24.04, 4 GB | [about $24 a month](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-bundles.html), list price, region and tax may change it |
| Domain and DNS | Any registrar, DNS at Cloudflare | Domain yearly, DNS free |
| Sending e-mail | Resend | [Free for 100 a day and one domain](https://resend.com/pricing) |
| Off-site backup | Cloudflare R2 | [First 10 GB free](https://developers.cloudflare.com/r2/pricing/) |
| Weather data | Open-Meteo Professional | [Their price page](https://open-meteo.com/en/pricing); 99 a month in older posts |

Other companies work too. DigitalOcean [blocks the usual mail ports](https://docs.digitalocean.com/support/why-is-smtp-blocked/); there, use port 2465 with Resend.

## 0. Name

Have a lawyer check that the name is free in each country where you sell, before you print, advertise or buy an expensive domain.

If `aquora.in` or `aquora.com` is taken, a longer one such as `aquorawater` or `getaquora` does the job.

## 1. Server

1. On your computer, make a key if you have none (`Test-Path ~\.ssh\id_ed25519.pub` says whether you do). Choose a passphrase.
   ```powershell
   ssh-keygen -t ed25519
   ```
2. In Lightsail: **Create instance**, region Mumbai, Linux, **OS only**, Ubuntu 24.04. Under SSH key, upload `id_ed25519.pub` (the `.pub` file, never the other one). Choose the 4 GB plan with a public IPv4 address.
3. **Networking**: create a static IP and attach it. In the IPv4 firewall, add HTTPS (TCP 443) next to SSH and HTTP.
4. Switch on two-step sign-in for the AWS account and set a billing alarm.

Check: `ssh ubuntu@203.0.113.10` opens a prompt. `exit` leaves.

## 2. Domain

1. Buy the domain and put its DNS at Cloudflare.
2. Add an **A** record: name `app`, the static IP, proxy status **DNS only** (grey cloud). With the orange cloud the certificate and the visitor addresses would be wrong.
3. Under **Email Routing**, forward `hello@` and `privacy@` to your own mailbox. The legal pages publish one of them, so somebody must read it.

Check: `Resolve-DnsName app.example.com` shows your static IP.

## 3. E-mail

1. At Resend, add your domain and copy the DNS records it shows into Cloudflare (they are SPF and DKIM). Wait for **Verified**.
2. Add a **TXT** record, name `_dmarc`, value `v=DMARC1; p=none;`. After a month without problems change `none` to `quarantine`.
3. Create an API key with **sending access** for this domain only. Put it in your password manager.

## 4. Backup store

1. In Cloudflare R2, create a private bucket, for example `aquora-backup`.
2. Add a [bucket lock rule](https://developers.cloudflare.com/r2/buckets/bucket-locks/) of 30 days for the whole bucket. Then not even a stolen key can delete or change recent backups. Add a lifecycle rule that deletes files after 90 days.
3. Create an R2 API token with **Object Read & Write** for this bucket only. Save the access key ID, the secret and the endpoint address.

## 5. Weather licence

The free Open-Meteo service is for [non-commercial use](https://open-meteo.com/en/terms). A start-up's pilot is hard to call non-commercial even when it is free, so buy the Professional plan, or ask Open-Meteo and keep their written answer. With commercial use on, the WHO data and the chemistry model stay off until you have confirmed the rights.

## 6. Prepare the server

In PowerShell, in the project folder:

```powershell
git archive --format=tar.gz -o aquora-1.0.0.tar.gz production
```
```powershell
scp aquora-1.0.0.tar.gz deploy/server-setup.sh ubuntu@203.0.113.10:
```
```powershell
ssh ubuntu@203.0.113.10 "sudo bash server-setup.sh && sudo install -o deploy -g deploy aquora-1.0.0.tar.gz /home/deploy/"
```

It installs Docker, a firewall, security updates and the user `deploy`. Passwords stop working for SSH; your key stays.

## 7. Configure and check

Sign in with `ssh deploy@203.0.113.10`, then on the server:

```bash
cd /opt/aquora && tar -xzf ~/aquora-1.0.0.tar.gz --strip-components=1 deploy
bash configure.sh
bash check.sh --mail you@example.com
```

`configure.sh` asks for the values from steps 2 to 5 and makes all other secrets. **Save `APP_SECRET` and `BACKUP_PASSPHRASE` in your password manager now.** Without the second one, no backup can ever be opened.

`check.sh` tests DNS, mail and the backup store. Go on when every line says `ok`, and look whether the test e-mail is in the inbox, not in spam.

## 8. Start

```bash
bash release.sh ~/aquora-1.0.0.tar.gz
export AQUORA_IMAGE=$(sed -n 1p .release)
docker compose --profile monitoring up -d
docker compose exec backup backup.sh
```

The last line must end with `offsite=true`. Then, on your computer:

```powershell
node web/scripts/smoke.js https://app.example.com
```

## 9. Prove it

- [ ] Sign up, confirm by e-mail, switch on two-step sign-in. Then on the server: `docker compose exec web node scripts/admin.js staff you@example.com on`
- [ ] Reset your password once, and check Gmail and Outlook
- [ ] Add a water point and a bad test; the alert e-mail arrives
- [ ] Test alarm: `docker compose exec alertmanager amtool alert add Test severity=page --alertmanager.url=http://127.0.0.1:9093`; an e-mail arrives
- [ ] Restore drill from the off-site copy ([DISASTER_RECOVERY.md](DISASTER_RECOVERY.md))
- [ ] An outside monitor calls `https://app.example.com/api/health`: alarms on the server cannot tell you that the server itself is gone
- [ ] A lawyer has read the terms and privacy pages, a laboratory has checked the limits

Then invite one pilot customer. Before you take money, settle the data licences, the payment provider and the legal pages.

## Later versions

Make `aquora-1.0.1.tar.gz` the same way, copy it with `scp` to `deploy@203.0.113.10:`, and run `bash release.sh ~/aquora-1.0.1.tar.gz`. It backs up first and returns to the old version by itself if the new one is not healthy. `bash deploy.sh rollback` goes back by hand.
