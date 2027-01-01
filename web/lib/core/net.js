// Outbound requests to addresses a customer typed in (webhooks). Private, loopback, link-local and cloud
// metadata addresses are refused, and the check runs on the address actually connected to (no DNS rebinding).
import { lookup as dnsLookup } from 'node:dns';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(a, n, 'ipv4');
// for IPv6 only global unicast (2000::/3) is allowed, minus the ranges that embed or tunnel IPv4
const global6 = new BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(a, n, 'ipv6');

export function isPublicAddress(ip) {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  if (v === 6) return global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
  return false;
}
const guardedLookup = (host, opts, cb) => dnsLookup(host, { ...opts, all: true }, (err, list) => {
  if (err) return cb(err);
  const ok = list.filter((x) => isPublicAddress(x.address));
  if (!ok.length || ok.length !== list.length) return cb(Object.assign(new Error('address not allowed'), { code: 'EBLOCKED' }));
  return opts.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
});

export function checkWebhookUrl(raw) {
  let u; try { u = new URL(raw); } catch { return 'Not a valid URL'; }
  if (u.protocol !== 'https:') return 'Webhook URLs must use https://';
  if (u.username || u.password) return 'Do not put credentials in the URL';
  if (u.port && u.port !== '443') return 'Only port 443 is allowed';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(local|internal|localhost)$/i.test(host)) return 'This address is not allowed';
  return null;
}

/** POST JSON to a customer URL. No redirects, bounded time and response size. Resolves to the status code. */
export function postPublic(url, body, headers = {}, { timeoutMs = 10000 } = {}) {
  const problem = checkWebhookUrl(url);
  if (problem) return Promise.reject(new Error(problem));
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'POST', lookup: guardedLookup, timeout: timeoutMs, signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'user-agent': 'Aquora-Webhook/1', ...headers } }, (res) => { const s = res.statusCode; res.destroy(); resolve(s); });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject); req.end(body);
  });
}
