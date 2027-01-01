import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { hmacHex, totp } from '../lib/core/crypto.js';
import { needsDb, platform } from './helpers.js';

const well = (o = {}) => ({ code: 'WELL-1', name: 'School well', lat: 12.97, lon: 77.59, source_type: 'well', ...o });

describe('tenant platform', needsDb, () => {
  let p, a, b;
  before(async () => { p = await platform(); a = await p.owner('asha@example.org', 'Asha Water', 'IN'); b = await p.owner('ben@example.org', 'Ben Water'); });
  after(() => p?.close());

  test('sign-up does not reveal existing accounts, and needs a confirmed address', async () => {
    const c = p.client(), body = { email: 'new@example.org', password: p.PASS, name: 'N', org_name: 'New Org', country: 'KE', accept_terms: true };
    const first = await c.post('/api/v1/auth/signup', body), again = await c.post('/api/v1/auth/signup', { ...body, email: 'asha@example.org' });
    assert.equal(first.status, 202); assert.equal(again.status, 202); assert.deepEqual(first.data, again.data);
    assert.equal((await c.post('/api/v1/auth/login', { email: 'new@example.org', password: p.PASS })).code, 'EMAIL_NOT_VERIFIED');
    assert.equal((await c.post('/api/v1/auth/signup', { ...body, email: 'x@example.org', password: 'short' })).status, 400);
    assert.equal((await c.post('/api/v1/auth/signup', { ...body, is_staff: true })).status, 400);   // no mass assignment
  });
  test('an Indian organisation starts on the BIS standard', async () => {
    assert.equal((await a.get('/api/v1/me')).data.organisation.standard, 'bis');
    assert.equal((await b.get('/api/v1/me')).data.organisation.standard, 'who');
  });
  test('wrong password and unknown address look the same; ten failures lock the account', async () => {
    const c = p.client(); await p.owner('lock@example.org', 'Lock Org');
    const w = await c.post('/api/v1/auth/login', { email: 'lock@example.org', password: 'wrong-wrong-wrong' }), u = await c.post('/api/v1/auth/login', { email: 'nobody@example.org', password: 'wrong-wrong-wrong' });
    assert.equal(w.status, 401); assert.deepEqual([w.status, w.body.error.message], [u.status, u.body.error.message]);
    for (let i = 0; i < 9; i++) await c.post('/api/v1/auth/login', { email: 'lock@example.org', password: 'wrong-wrong-wrong' });
    assert.equal((await c.post('/api/v1/auth/login', { email: 'lock@example.org', password: p.PASS })).status, 401);
  });
  test('password reset ends every session, and a link works once', async () => {
    const c = await p.owner('reset@example.org', 'Reset Org'), d = p.client();
    await d.post('/api/v1/auth/forgot', { email: 'reset@example.org' }); await p.drain();
    const token = p.link('reset@example.org', 'reset'), next = 'a different long passphrase';
    assert.equal((await d.post('/api/v1/auth/reset', { token, password: next })).status, 200);
    assert.equal((await d.post('/api/v1/auth/reset', { token, password: next })).code, 'INVALID_TOKEN');
    assert.equal((await c.get('/api/v1/me')).status, 401);
    assert.equal((await d.post('/api/v1/auth/login', { email: 'reset@example.org', password: next })).status, 200);
    assert.equal((await d.post('/api/v1/auth/logout')).status, 200);
    assert.equal((await d.get('/api/v1/me')).status, 401);
  });
  test('two-step sign-in: codes work once, recovery codes too', async () => {
    const c = await p.owner('mfa@example.org', 'MFA Org'), d = p.client(), creds = { email: 'mfa@example.org', password: p.PASS };
    const { secret } = (await c.post('/api/v1/me/mfa/setup', { password: p.PASS })).data, code = totp(secret, Math.floor(Date.now() / 30e3));
    const { recovery_codes } = (await c.post('/api/v1/me/mfa/enable', { code })).data;
    assert.equal((await d.post('/api/v1/auth/login', creds)).code, 'MFA_REQUIRED');
    assert.equal((await d.post('/api/v1/auth/login', { ...creds, code })).code, 'MFA_INVALID');   // already used
    assert.equal((await d.post('/api/v1/auth/login', { ...creds, code: recovery_codes[0] })).status, 200);
    assert.equal((await p.client().post('/api/v1/auth/login', { ...creds, code: recovery_codes[0] })).code, 'MFA_INVALID');
    const row = await p.db.one("SELECT mfa_secret FROM users WHERE email = 'mfa@example.org'"); assert.ok(!row.mfa_secret.includes(secret), 'the secret is stored encrypted');
  });
  test('cookies are HttpOnly and a cross-site write is refused', async () => {
    const r = await p.client().post('/api/v1/auth/login', { email: a.email, password: p.PASS });
    assert.match(r.setCookie, /HttpOnly/i); assert.match(r.setCookie, /SameSite=Lax/i);
    assert.equal((await a.post('/api/v1/sites', well(), { 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await a.post('/api/v1/sites', well(), { origin: 'https://evil.example' })).status, 403);
  });

  test('a site is assessed in the background and an untested well is never called safe', async () => {
    const r = await a.post('/api/v1/sites', well()); assert.equal(r.status, 201, r.text); a.site = r.data.id;
    assert.equal((await a.post('/api/v1/sites', well())).status, 409);
    await p.drain();
    const s = (await a.get(`/api/v1/sites/${a.site}`)).data;
    assert.ok(s.assessment, 'no assessment'); assert.notEqual(s.status.level, 'safe'); assert.equal(s.history.length, 1); assert.ok(s.guide);
  });
  test('no organisation can see or change another one', async () => {
    const other = { 'x-org-id': a.org };
    for (const [m, path, body] of [['get', `/api/v1/sites/${a.site}`], ['patch', `/api/v1/sites/${a.site}`, { name: 'Mine' }], ['del', `/api/v1/sites/${a.site}`], ['post', '/api/v1/readings', { site_id: a.site, readings: { ph: 7 } }]]) assert.equal((await b[m](path, body)).status, 404, `${m} ${path}`);
    assert.equal((await b.get('/api/v1/sites', other)).status, 403);
    assert.deepEqual((await b.get('/api/v1/sites')).data, []);
    assert.equal((await b.get(`/api/v1/readings?site_id=${a.site}`)).data.items.length, 0);
    await assert.rejects(p.db.query("INSERT INTO readings (org_id, site_id, taken_at, measured, level, status) VALUES ($1, $2, now(), '{\"ph\":7}', 'safe', 'verified')", [b.org, a.site]), /foreign key/);
  });
  test('roles: a tester adds pending tests, cannot review, and an analyst can', async () => {
    await p.setPlan(a.org, 'team');
    const join = async (email, role) => { assert.equal((await a.post('/api/v1/org/members/invite', { email, role })).status, 201); await p.drain(); const c = p.client(); assert.equal((await c.post('/api/v1/auth/invite/accept', { token: p.link(email, 'invite'), password: p.PASS, name: role })).status, 200); await c.post('/api/v1/auth/login', { email, password: p.PASS }); return c; };
    const t = await join('tester@example.org', 'tester'), an = await join('analyst@example.org', 'analyst'), v = await join('viewer@example.org', 'viewer');
    const add = (c, readings, extra = {}) => c.post('/api/v1/readings', { site_id: a.site, readings, ...extra });
    assert.equal((await add(v, { ph: 7 })).status, 403);
    const clean = await add(t, { ph: 7.2, turbidity_ntu: 0.5, ecoli_cfu_100ml: 0 }, { client_id: 'offline-0001' });
    assert.equal(clean.status, 201, clean.text); assert.equal(clean.data.status, 'pending');
    const dup = await add(t, { ph: 7.2 }, { client_id: 'offline-0001' }); assert.equal(dup.status, 200); assert.equal(dup.data.id, clean.data.id);
    await p.drain(); assert.notEqual((await a.get(`/api/v1/sites/${a.site}`)).data.status.level, 'safe', 'an unreviewed test must not turn a site green');
    assert.equal((await t.post(`/api/v1/readings/${clean.data.id}/review`, { status: 'verified' })).status, 403);
    assert.equal((await an.post(`/api/v1/readings/${clean.data.id}/review`, { status: 'verified' })).status, 200);
    await p.drain(); assert.equal((await a.get(`/api/v1/sites/${a.site}`)).data.status.level, 'safe');
    assert.equal((await an.get('/api/v1/org/api-keys')).status, 403);
    const members = (await a.get('/api/v1/org/members')).data.members, me = members.find((m) => m.role === 'owner');
    assert.equal((await a.patch(`/api/v1/org/members/${me.id}`, { role: 'viewer' })).status, 409, 'the last owner stays');
    a.tester = t;
  });
  test('germs raise one alert, notify each channel once, escalate for poison and resolve', async () => {
    const wh = await a.post('/api/v1/org/channels', { kind: 'webhook', target: 'https://hooks.example.com/aquora' }); assert.equal(wh.status, 201, wh.text); assert.match(wh.data.secret, /^whsec_/);
    assert.equal((await a.post('/api/v1/org/channels', { kind: 'sms', target: '+919876543210', lang: 'fr' })).status, 201);
    assert.equal((await a.post('/api/v1/org/channels', { kind: 'webhook', target: 'http://169.254.169.254/latest' })).status, 400);
    const add = (readings) => a.post('/api/v1/readings', { site_id: a.site, readings });
    await add({ ecoli_cfu_100ml: 3 }); await add({ ecoli_cfu_100ml: 4 }); await p.drain();
    let live = (await a.get('/api/v1/alerts?status=open')).data.items; assert.equal(live.length, 1); assert.equal(live[0].level, 'boil');
    assert.equal(p.hooks.length, 1); assert.equal(p.texts.length, 1); assert.match(p.texts[0].text, /BOUILLIR/);
    const h = p.hooks[0], [, t, sig] = /^t=(\d+),v1=(\w+)$/.exec(h.headers['x-aquora-signature']); assert.equal(sig, hmacHex(wh.data.secret, `${t}.${h.body}`));
    assert.equal((await a.tester.post(`/api/v1/alerts/${live[0].id}/acknowledge`)).status, 200);
    const pH = await add({ ph: 7.1 }); assert.equal(pH.status, 201); await p.drain();   // a pH check does not clear the germs
    assert.equal((await a.get('/api/v1/alerts?status=acknowledged')).data.items.length, 1);
    await add({ arsenic_mg_l: 0.2 }); await p.drain();
    live = (await a.get('/api/v1/alerts?status=open')).data.items; assert.equal(live[0].level, 'unsafe'); assert.equal(p.hooks.length, 2);
    assert.equal((await a.get(`/api/v1/sites/${a.site}`)).data.status.level, 'unsafe');
    await add({ ecoli_cfu_100ml: 0, arsenic_mg_l: 0.001, turbidity_ntu: 0.4, ph: 7.2 }); await p.drain();
    assert.equal((await a.get('/api/v1/alerts?status=resolved')).data.items.length, 1); assert.equal(JSON.parse(p.hooks.at(-1).body).type, 'alert.resolved');
  });
  test('a failing webhook is retried, then parked as dead', async () => {
    p.setHookStatus(500); await a.post('/api/v1/readings', { site_id: a.site, readings: { ecoli_cfu_100ml: 9 } });
    await p.drain({ force: true }); p.setHookStatus(200);
    const j = await p.db.one("SELECT * FROM jobs WHERE kind = 'notify' AND status = 'dead'"); assert.equal(j.attempts, 6); assert.match(j.last_error, /HTTP 500/);
  });

  test('API keys: scoped, metered, revocable, stored hashed, useless for team management', async () => {
    const k = (await a.post('/api/v1/org/api-keys', { name: 'read', scope: 'read' })).data, w = (await a.post('/api/v1/org/api-keys', { name: 'write', scope: 'write' })).data;
    const c = p.client(), h = (x) => ({ authorization: `Bearer ${x.key}` });
    assert.equal((await c.get('/api/v1/sites', h(k))).data.length, 1);
    assert.equal((await c.post('/api/v1/readings', { site_id: a.site, readings: { ph: 7 } }, h(k))).status, 403);
    assert.equal((await c.post('/api/v1/readings', { site_id: a.site, readings: { ph: 7 } }, h(w))).data.status, 'pending');
    assert.equal((await c.get('/api/v1/org/members', h(w))).status, 403);
    assert.equal(+(await p.db.one("SELECT count FROM usage_monthly WHERE org_id = $1 AND metric = 'api_calls'", [a.org])).count, 4);
    assert.equal((await p.db.one('SELECT key_hash FROM api_keys WHERE id = $1', [k.id])).key_hash.includes(k.key), false);
    await p.db.query("UPDATE usage_monthly SET count = 10000000 WHERE org_id = $1 AND metric = 'api_calls'", [a.org]);
    assert.equal((await c.get('/api/v1/sites', h(k))).status, 402);
    await a.del(`/api/v1/org/api-keys/${k.id}`); assert.equal((await c.get('/api/v1/sites', h(k))).status, 401);
  });
  test('plan limits hold when requests race', async () => {
    const { limits } = (await b.get('/api/v1/me')).data.organisation, n = limits.sites + 5;
    const r = await Promise.all(Array.from({ length: n }, (_, i) => b.post('/api/v1/sites', well({ code: `R-${i}` }))));
    assert.equal(r.filter((x) => x.status === 201).length, limits.sites); assert.equal(r.filter((x) => x.status === 402).length, 5);
    assert.equal((await b.get('/api/v1/reports/compliance?from=2026-01-01&to=2030-01-01')).status, 402);
  });
  test('compliance report counts verified tests only and defuses spreadsheet formulas', async () => {
    await a.patch(`/api/v1/sites/${a.site}`, { name: '=HYPERLINK("http://evil")' });
    const q = '/api/v1/reports/compliance?from=2020-01-01&to=2099-01-01';
    const r = (await a.get(q)).data; assert.equal(r.standard, 'bis'); assert.ok(r.summary.fail >= 1);
    const verified = await p.db.one("SELECT count(*)::int AS n FROM readings WHERE org_id = $1 AND status = 'verified'", [a.org]); assert.equal(r.summary.tests, verified.n);
    const csv = await a.get(`${q}&format=csv`); assert.match(csv.text, /"'=HYPERLINK/); assert.doesNotMatch(csv.text, /,=HYPERLINK/);
  });
  test('cursor paging visits every test exactly once', async () => {
    const seen = []; let cur = '';
    do { const r = (await a.get(`/api/v1/readings?limit=2${cur ? `&cursor=${cur}` : ''}`)).data; seen.push(...r.items.map((x) => x.id)); cur = r.next_cursor; } while (cur);
    assert.equal(new Set(seen).size, seen.length); assert.equal(seen.length, (await p.db.one('SELECT count(*)::int AS n FROM readings WHERE org_id = $1', [a.org])).n);
    assert.equal((await a.get('/api/v1/readings?cursor=nonsense')).status, 400);
  });
  test('errors have one shape and never leak internals', async () => {
    for (const r of [await a.post('/api/v1/sites', '{bad'), await a.post('/api/v1/sites', { code: "x'; DROP TABLE sites;--" }), await a.get('/api/v1/nope'), await a.get('/api/v1/sites/not-an-id')]) {
      assert.equal(r.body.success, false); assert.ok(r.body.error.code && r.body.error.request_id); assert.doesNotMatch(r.text, /at .*\.js|SELECT|node_modules/); assert.ok(r.status >= 400 && r.status < 500);
    }
    assert.equal((await a.post('/api/v1/check', { readings: { arsenic_mg_l: 0.05 } })).data.hazards.length > 0, true);
  });
  test('export, closing the organisation, and the clean-up that finally removes it', async () => {
    const c = await p.owner('close@example.org', 'Close Org'); await c.post('/api/v1/sites', well());
    assert.equal(JSON.parse((await c.get('/api/v1/org/export')).text).sites.length, 1);
    assert.equal((await c.post('/api/v1/me/delete', { password: p.PASS })).status, 409);
    assert.equal((await c.post('/api/v1/org/delete', { password: p.PASS, confirm_name: 'wrong' })).status, 400);
    assert.equal((await c.post('/api/v1/org/delete', { password: p.PASS, confirm_name: 'Close Org' })).status, 200);
    assert.equal((await c.get('/api/v1/sites')).status, 403);
    await p.db.query("UPDATE organizations SET deleted_at = now() - interval '31 days' WHERE id = $1", [c.org]); await p.app.locals.service.cleanup();
    assert.equal((await p.db.one('SELECT count(*)::int AS n FROM sites WHERE org_id = $1', [c.org])).n, 0);
    assert.equal((await c.post('/api/v1/me/delete', { password: p.PASS })).status, 200); assert.equal((await c.get('/api/v1/me')).status, 401);
  });
  test('public data is shared through the database; staff review unlocks a public test', async () => {
    await p.app.locals.pilot.refresh();
    const c = p.client(), r = await c.post('/api/field-readings', { site_id: 'DLA-WOU', readings: { ph: 7, ecoli_cfu_100ml: 0, turbidity_ntu: 0.3 }, note: 'call me 0700' }); assert.equal(r.status, 201, r.text);
    await p.drain(); assert.notEqual((await c.get('/api/sites/DLA-WOU')).body.level, 'safe');
    assert.equal((await a.post(`/api/field-readings/${r.body.id}/review`, { status: 'verified' })).status, 403);
    await p.db.query("UPDATE users SET is_staff = true WHERE email = 'asha@example.org'");
    assert.equal((await a.post(`/api/field-readings/${r.body.id}/review`, { status: 'verified' })).status, 200);
  });
  test('health, readiness and metrics', async () => {
    const c = p.client(); assert.equal((await c.get('/healthz')).status, 200);
    const r = await c.get('/readyz'); assert.equal(r.status, 200, r.text);
    const m = (await c.get('/metrics')).text; for (const x of ['aquora_jobs{status="dead"} 1', 'aquora_db_pool', 'aquora_http']) assert.ok(m.includes(x), x);
    assert.doesNotMatch(m, new RegExp(a.site));
  });
});
