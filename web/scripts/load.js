// Load, spike and soak numbers for a server with test data (never the live service):
//   node scripts/load.js <base-url> <email> <password> [seconds]
// Budgets: docs/TESTING.md. Exit code 1 when one is missed.
import autocannon from 'autocannon';
const [base, email, password, secs = '10'] = process.argv.slice(2); if (!password) { console.error('usage: load.js <base-url> <email> <password> [seconds]'); process.exit(2); }
const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
if (!login.ok) throw new Error(`login: ${login.status}`);
const cookie = login.headers.getSetCookie()[0].split(';')[0], sites = (await (await fetch(`${base}/api/v1/sites`, { headers: { cookie } })).json()).data;
const RUNS = [ // name, path, connections, p99 budget ms
  ['console: water points', '/api/v1/sites', 20, 250], ['console: one water point', `/api/v1/sites/${sites[0].id}`, 20, 250], ['console: tests', '/api/v1/readings?limit=50', 20, 250],
  ['public: summary', '/api/summary', 50, 250], ['public: landing page', '/', 50, 250], ['spike: water points, 200 connections', '/api/v1/sites', 200, 2500]];
let bad = 0;
for (const [name, path, connections, p99] of RUNS) {
  const r = await autocannon({ url: base + path, connections, duration: +secs, headers: { cookie } }), failed = r.errors + r.timeouts + r.non2xx, ok = !failed && r.latency.p99 <= p99; if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'MISS'}  ${name.padEnd(38)} ${String(Math.round(r.requests.average)).padStart(6)} req/s   p50 ${r.latency.p50} ms   p97.5 ${r.latency.p97_5} ms   p99 ${r.latency.p99} ms (budget ${p99})   failed ${failed}`);
}
process.exitCode = bad ? 1 : 0;
