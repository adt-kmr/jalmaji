import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, loadConfig } from '../lib/core/config.js';
import { checkTotp, createBox, hashPassword, totp, verifyPassword } from '../lib/core/crypto.js';
import { bulkhead, rateLimiter } from '../lib/core/http.js';
import { checkWebhookUrl, isPublicAddress, postPublic } from '../lib/core/net.js';
import { createFetcher, createEngine, latestTest, standingChemistry } from '../lib/live.js';
import { createStore } from '../lib/store.js';
import { chemicalHazards, verdict } from '../lib/assess.js';
import { safetyScore } from '../lib/risk.js';
import { checkCompliance } from '../lib/saas/standards.js';
import { effectivePlan } from '../lib/saas/plans.js';
import { createSms } from '../lib/saas/notify.js';
import { loadModel } from '../lib/xgb.js';
import { gate } from '../scripts/model.js';
import { createApp } from '../app.js';
import { fakeFetch, TODAY } from './fake-sources.js';

const PROD = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db/x', APP_SECRET: 'x'.repeat(40), PUBLIC_URL: 'https://a.example', METRICS_TOKEN: 'm'.repeat(20), COMMERCIAL_USE: 'true', OPEN_METEO_API_KEY: 'k', SMTP_URL: 'smtps://mail', OPERATOR_NAME: 'Op', OPERATOR_ADDRESS: 'Street 1', OPERATOR_EMAIL: 'op@example.org' };
test('configuration: safe defaults, and production refuses to start half-configured', () => {
  assert.equal(loadConfig({}).PORT, 3000);
  const c = loadConfig(PROD); assert.equal(c.simulationAccess, 'staff'); assert.equal(c.whoAllowed, false); assert.equal(c.chemistryAllowed, false);
  for (const k of ['DATABASE_URL', 'APP_SECRET', 'METRICS_TOKEN', 'COMMERCIAL_USE', 'OPEN_METEO_API_KEY', 'SMTP_URL', 'OPERATOR_NAME']) assert.throws(() => loadConfig({ ...PROD, [k]: '' }), (e) => e instanceof ConfigError && e.message.includes(k), k);
  for (const bad of [{ PORT: '0' }, { DB_POOL_MAX: '-1' }, { REQUEST_TIMEOUT_MS: '-5' }, { PUBLIC_URL: 'ftp://x' }, { NODE_ENV: 'prod' }, { SMS_PROVIDER: 'twilio' }, { STRIPE_SECRET_KEY: 'x' }]) assert.throws(() => loadConfig(bad), ConfigError, JSON.stringify(bad));
  assert.throws(() => loadConfig({ ...PROD, APP_SECRET: 'short-secret' }), (e) => !e.message.includes('short-secret'));   // values are never printed
});
test('passwords, sealed secrets and one-time codes', async () => {
  const h = await hashPassword('pass phrase one'); assert.ok(await verifyPassword('pass phrase one', h)); assert.ok(!(await verifyPassword('pass phrase two', h))); assert.ok(!(await verifyPassword('x', null)));
  const b = createBox('k'.repeat(32)), s = b.seal('secret'); assert.equal(b.open(s), 'secret'); assert.notEqual(s, b.seal('secret')); assert.throws(() => createBox('j'.repeat(32)).open(s));
  const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; assert.equal(totp(seed, 1), '287082');   // RFC 6238 test vector
  assert.equal(checkTotp(seed, '287082', 59000), 1); assert.equal(checkTotp(seed, '287082', 300000), null);
});
test('webhooks cannot reach private networks', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '172.20.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['8.8.8.8', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
  for (const u of ['http://a.example/', 'https://localhost/', 'https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://u:p@a.example/', 'https://a.example:8443/', 'https://metadata.google.internal/', 'file:///etc/passwd']) assert.ok(checkWebhookUrl(u), u);
  assert.equal(checkWebhookUrl('https://hooks.example.com/x'), null);
  await assert.rejects(postPublic('https://10.0.0.1/', '{}'));
});
test('rate limiter forgets old callers and bulkhead fails fast', async () => {
  const lim = rateLimiter({ max: 2, maxKeys: 3 }), hit = (ip) => { let e; lim({ ip }, { set() {} }, (x) => { e = x; }); return e?.status; };
  assert.deepEqual([hit('a'), hit('a'), hit('a')], [undefined, undefined, 429]); for (const x of ['b', 'c', 'd']) hit(x); assert.equal(hit('a'), undefined);
  const run = bulkhead(1, 1, () => new Error('full')); let free; const first = run(() => new Promise((r) => { free = r; })), second = run(async () => 2);
  await assert.rejects(run(async () => 3), /full/); free(1); assert.deepEqual(await Promise.all([first, second]), [1, 2]);
});
test('a damaged data file is kept aside, not overwritten', () => {
  const d = mkdtempSync(join(tmpdir(), 'aq-')); writeFileSync(join(d, 'x.json'), '[{"id":'); createStore(d, 'x'); assert.ok(readdirSync(d).some((f) => f.startsWith('x.json.corrupt-')));
});
test('safety rules: untested is never safe, poison is unsafe, a partial test does not hide germs', () => {
  assert.notEqual(safetyScore({ wqi: 100, rain7d: 1, rainNorm7d: 1, sanitation: 1, outbreakCases14d: 0 }).level, 'safe');
  assert.ok(chemicalHazards({ arsenic_mg_l: 0.05 }).length); assert.equal(verdict({ arsenic_mg_l: 0.05, ecoli_cfu_100ml: 0 }).level, 'unsafe'); assert.equal(verdict({ fluoride_mg_l: 4, ecoli_cfu_100ml: 0 }).level, 'unsafe');
  const at = (d) => new Date(TODAY - d * 86400e3).toISOString();
  const t = latestTest([{ created_at: at(1), readings: { ph: 7 } }, { created_at: at(3), readings: { ecoli_cfu_100ml: 9, ph: 6 } }], TODAY); assert.deepEqual(t.readings, { ph: 7, ecoli_cfu_100ml: 9 });
});
test('a poison found months ago still counts, until a newer test clears it', async () => {
  const at = (d) => new Date(TODAY - d * 86400e3).toISOString(), old = { created_at: at(100), readings: { arsenic_mg_l: 0.08 } }, clean = { created_at: at(1), readings: { ecoli_cfu_100ml: 0, ph: 7, turbidity_ntu: 0.3 } };
  const e = createEngine({ model: null, now: () => TODAY, getJSON: createFetcher({ retries: 0, fetchImpl: fakeFetch({ outbreak: false }) }) });
  const a = await e.assess(4.05, 9.7, { fieldTests: [clean, old], sourceType: 'well' });
  assert.equal(a.score.level, 'unsafe'); assert.ok(a.score.score <= 20); assert.match(a.score.drivers[0].en, /arsenic 0\.08/);
  assert.deepEqual(standingChemistry([{ created_at: at(2), readings: { arsenic_mg_l: 0 } }, old], TODAY), { arsenic_mg_l: 0 });
});
test('compliance: BIS and WHO limits, and missing germs test means incomplete', () => {
  assert.equal(checkCompliance({ ecoli_cfu_100ml: 1 }, 'who').status, 'fail'); assert.equal(checkCompliance({ ph: 7 }, 'bis').status, 'incomplete');
  assert.equal(checkCompliance({ ecoli_cfu_100ml: 0, lead_mg_l: 0.02 }, 'bis').status, 'fail');
});
test('a plan ends after its grace period', () => {
  const o = (d, s = 'active') => ({ plan: 'pro', plan_status: s, current_period_end: new Date(Date.now() + d * 86400e3) });
  assert.equal(effectivePlan(o(5)), 'pro'); assert.equal(effectivePlan(o(-3)), 'pro'); assert.equal(effectivePlan(o(-8)), 'free');
});
test('SMS adapters report refusal instead of pretending', async () => {
  const at = createSms({ SMS_PROVIDER: 'africastalking', AT_API_KEY: 'k', AT_USERNAME: 'u' }, async () => ({ ok: true, text: async () => JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 403 }] } }) })); await assert.rejects(at.send('+254700000000', 'x'), /refused/);
  const tw = createSms({ SMS_PROVIDER: 'twilio' }, async () => ({ ok: false, status: 500, text: async () => '' })); await assert.rejects(tw.send('+1', 'x'), /500/);
  assert.equal(createSms({ SMS_PROVIDER: 'none' }).enabled, false);
});
test('model gate: worse, unproven or undocumented candidates are refused', () => {
  const m = (a, b, c) => ({ commercial_rights: 'owned', metrics: { alkalinity_mg_l: { rmse: a }, conductivity_us_cm: { rmse: b }, phosphorus_ug_l: { rmse: c } } }), base = m(66, 305, 51);
  assert.deepEqual(gate(base, m(60, 300, 50), 1), []); assert.ok(gate(base, m(60, 330, 50), 1).length); assert.ok(gate(base, base, 1).length); assert.ok(gate(base, m(60, 300, 50), 99).length); assert.ok(gate(base, { ...m(60, 300, 50), commercial_rights: '' }, 1).length);
});
test('a damaged model file does not stop the service', async () => {
  const cfg = loadConfig({ NODE_ENV: 'test' }), dir = mkdtempSync(join(tmpdir(), 'aq-')), bad = join(dir, 'm.json'); writeFileSync(bad, '{"targets":');
  const app = createApp({ config: cfg, dataDir: dir, autoStart: false, llm: null, telegramToken: '', loadModel: () => loadModel(bad) }), s = app.listen(0); await new Promise((r) => s.once('listening', r));
  const m = await (await fetch(`http://127.0.0.1:${s.address().port}/metrics`)).text(); assert.match(m, /aquora_model_loaded 0/); s.closeAllConnections(); s.close();
});
test('the customer key goes to Open-Meteo only, never into errors or other hosts', async () => {
  const urls = [], get = createFetcher({ openMeteoKey: 'SECRETKEY', retries: 0, fetchImpl: async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({}) }; } });
  await get('https://api.open-meteo.com/v1/forecast?latitude=1'); await get('https://www.gdacs.org/x?y=1');
  assert.match(urls[0], /customer-api\.open-meteo\.com.*apikey=SECRETKEY/); assert.doesNotMatch(urls[1], /SECRETKEY/);
  const down = createFetcher({ openMeteoKey: 'SECRETKEY', retries: 0, fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) }); await assert.rejects(down('https://api.open-meteo.com/v1/x?a=1'), (e) => !e.message.includes('SECRETKEY'));
});
test('all sources down: the answer says low confidence and never "safe"', async () => {
  const e = createEngine({ model: null, now: () => TODAY, getJSON: createFetcher({ retries: 0, fetchImpl: async () => { throw new Error('offline'); } }) });
  const a = await e.assess(12.9, 77.5, {}).catch((x) => x);
  if (!(a instanceof Error)) { assert.notEqual(a.score.level, 'safe'); assert.equal(a.score.confidence, 'low'); assert.ok(a.sources.every((s) => !s.ok)); }
});
test('without a licence no WHO source is called', async () => {
  const calls = [], e = createEngine({ model: null, who: false, now: () => TODAY, getJSON: createFetcher({ retries: 0, fetchImpl: fakeFetch({ calls }) }) });
  await e.assess(4.05, 9.7, {}); assert.ok(calls.length); assert.ok(!calls.some((h) => /who\.int/.test(h)), calls.join());
});
