#!/usr/bin/env bash
# check.sh            before the first deployment: settings, DNS, ports, mail login, off-site store
# check.sh --mail you@example.com    also sends a test e-mail there
set -uo pipefail
cd "$(dirname "$0")" || exit 1
bad=0; ok() { echo "ok    $1"; }; fail() { echo "FAIL  $1"; bad=1; }
val() { sed -n "s/^$1=//p" .env | head -1 | sed "s/^'\(.*\)'$/\1/; s/[[:space:]]*#.*//"; }
[ -f .env ] || { echo "run configure.sh first"; exit 1; }
to=''; if [ "${1:-}" = --mail ]; then to=${2:?usage: check.sh --mail you@example.com}; fi

if [ "$(stat -c %a .env)" = 600 ]; then ok ".env is private"; else fail ".env can be read by others: chmod 600 .env"; fi
if AQUORA_IMAGE=x docker compose --env-file .env config -q; then ok "compose file and required settings"; else fail "compose settings"; fi

domain=$(val SITE_DOMAIN); mine=$(curl -4fsS --max-time 10 https://checkip.amazonaws.com)
dns=$(getent ahostsv4 "$domain" | awk '{print $1}' | sort -u | tr '\n' ' '); dns=${dns% }
if [ -n "$mine" ] && [ "$dns" = "$mine" ]; then ok "$domain points to this server ($mine)"; else fail "$domain gives '${dns:-nothing}', this server is '${mine:-unknown}'. At Cloudflare the record must be 'DNS only' (grey cloud)"; fi
v6=$(getent ahostsv6 "$domain" | awk '{print $1}' | grep -v '^::ffff:' | sort -u | head -1)
[ -z "$v6" ] || echo "note  $domain also has an IPv6 address ($v6): remove that record unless it is this server"

# a throw-away container, so that it uses the same network path as the app. The URL goes in by environment, not on the command line.
url=$(val SMTP_URL) from=$(val MAIL_FROM); export url from to
if out=$(docker run --rm -i -e url -e from -e to --entrypoint node "$(docker images aquora-web --format '{{.Repository}}:{{.Tag}}' | head -1 | grep . || echo node:24-alpine)" - 2>&1 <<'JS'
const tls = require('node:tls');
const u = new URL(process.env.url), d = decodeURIComponent, { from, to } = process.env, b = (s) => Buffer.from(s).toString('base64');
const s = tls.connect({ host: u.hostname, port: +u.port || 465, servername: u.hostname });
const end = (m, c) => { console.log(m); process.exit(c); };
s.setTimeout(15000, () => end('no answer: this port may be blocked by the server company, try 2465', 1));
s.on('error', (e) => end(e.code || e.message, 1));
let buf = '', wait; s.on('data', (x) => { buf += x; const m = /^(\d{3}) .*\r\n$/m.exec(buf); if (m && wait) { const r = buf; buf = ''; wait([+m[1], r.trim()]); } });
const say = (line, want) => new Promise((ok) => { wait = ok; if (line !== null) s.write(line + '\r\n'); }).then(([c, r]) => { if (c !== want) end(r, 1); });
(async () => {
  const addr = /<(.+)>/.exec(from)?.[1] || from;
  await say(null, 220); await say('EHLO aquora', 250); await say('AUTH PLAIN ' + b(`\0${d(u.username)}\0${d(u.password)}`), 235);
  if (to) {
    await say(`MAIL FROM:<${addr}>`, 250); await say(`RCPT TO:<${to}>`, 250); await say('DATA', 354);
    await say([`From: ${from}`, `To: ${to}`, 'Subject: Aquora test e-mail', `Date: ${new Date().toUTCString()}`, `Message-ID: <${Date.now()}@${addr.split('@')[1]}>`, '', 'Your Aquora server can send e-mail.', '.'].join('\r\n'), 250);
  }
  end(to ? `sent to ${to}` : 'signed in', 0);
})();
JS
); then ok "mail server: ${out##*$'\n'}"; else fail "mail server: ${out##*$'\n'}"; fi

if [ -z "$(val OFFSITE_REMOTE)" ]; then fail "no off-site backup: backups would be lost together with this server"
elif out=$(AQUORA_IMAGE=x docker compose --env-file .env build -q backup 2>&1 && AQUORA_IMAGE=x docker compose --env-file .env run --rm --no-deps -T backup timeout 60 sh -c '
    f=check-$(date +%s).txt; echo test > /tmp/$f && rclone copy --retries 1 --low-level-retries 2 --contimeout 10s /tmp/$f "$OFFSITE_REMOTE/" && rclone cat --retries 1 --low-level-retries 2 "$OFFSITE_REMOTE/$f" | grep -qx test' 2>&1); then ok "off-site store: wrote a file and read it back"
else fail "off-site store: $(case $out in *403*|*Forbidden*|*AccessDenied*) echo "access refused: wrong key, secret or bucket";; *) echo "${out:+$(echo "$out" | tail -1 | cut -c1-300) }(silence for a minute means a wrong endpoint)";; esac)"; fi
exit $bad
