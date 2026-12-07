import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app.js';
import { createEngine, createFetcher } from '../lib/live.js';
import { fakeFetch, TODAY } from './fake-sources.js';

const dir = mkdtempSync(join(tmpdir(), 'jalmaji-'));
const sitesPath = join(dir, 'pilot_sites.json');
writeFileSync(sitesPath, JSON.stringify({ country: 'Cameroon', sites: [{ id: 'DLA-WOU', name: 'Wouri', city: 'Douala', region: 'Littoral', basin: 'Wouri', lat: 4.05, lon: 9.7,
  source_type: 'river', allocation_scenario: [{ name: 'Households & health centres', priority: 2, demand: 40 }] }] }));
const engine = createEngine({ getJSON: createFetcher({ fetchImpl: fakeFetch() }), now: () => TODAY });

let server, base;
before(async () => {
  const app = createApp({ sitesPath, engine, dataDir: join(dir, 'runtime'), mlUrl: '', autoStart: false, llm: null, telegramToken: '' });
  await app.locals.pilot.refresh();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  server.app = app;
});
after(async () => {
  await server.app.locals.flush();
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

const get = (p) => fetch(base + p);
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health, summary and sites', async () => {
  const h = await (await get('/api/health')).json();
  assert.equal(h.ok, true);
  assert.equal(h.sites, 1);
  const sites = await (await get('/api/sites')).json();
  assert.deepEqual(Object.keys(sites[0]).includes('score'), true);
  assert.ok(['safe', 'caution', 'boil', 'unsafe'].includes(sites[0].level));
  assert.equal(sites[0].population_served, 2446945);
  assert.equal((await get('/api/sites/dla-wou')).status, 200);
  assert.equal((await get('/api/sites/XXX-YYY')).status, 404);
});

test('alerts are localised', async () => {
  const fr = await (await get('/api/alerts?lang=fr')).json();
  const en = await (await get('/api/alerts')).json();
  assert.equal(fr.length, 1);   // the fake GDACS flood is within 150 km, so the site is flagged
  assert.match(fr[0].advice, /eau/);
  assert.notEqual(fr[0].advice, en[0].advice);
});

test('field reading is validated, assessed and stored', async () => {
  assert.equal((await post('/api/field-readings', { site_id: 'ABC-DEF', readings: { ph: 7 } })).status, 400);
  assert.equal((await post('/api/field-readings', { site_id: 'DLA-WOU', readings: { ph: 99 } })).status, 400);
  const r = await post('/api/field-readings', { site_id: 'DLA-WOU', readings: { ph: 7, ecoli_cfu_100ml: 5 } });
  assert.equal(r.status, 201);
  const row = await r.json();
  assert.equal(row.assessment.level, 'boil');
  await new Promise((r) => setTimeout(r, 50));   // the live score is re-computed in the background
  const site = await (await get('/api/sites/DLA-WOU')).json();
  assert.equal(site.community_readings.length, 1);
  assert.equal(site.live.signals.field_test.used, true);
  assert.equal(site.score.level, 'boil');   // E. coli found: never better than "boil", whatever the satellites say
});

test('community reports accept known kinds only', async () => {
  assert.equal((await post('/api/community-reports', { site_id: 'DLA-WOU', kind: 'aliens' })).status, 400);
  assert.equal((await post('/api/community-reports', { site_id: 'DLA-WOU', kind: 'smell', note: 'eggs' })).status, 201);
  const list = await (await get('/api/community-reports')).json();
  assert.equal(list[0].kind, 'smell');
});

test('bad JSON, unknown API routes and unconfigured ML proxy', async () => {
  assert.equal((await post('/api/community-reports', '{bad')).status, 400);
  assert.equal((await get('/api/nope')).status, 404);
  assert.equal((await get('/api/ml/health')).status, 503);
});

test('pages are served with security headers', async () => {
  for (const p of ['/', '/dashboard', '/field', '/alerts', '/lab', '/privacy', '/lib/assess.js', '/i18n-fr.js']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('front-end libraries and fonts are self-hosted', async () => {
  for (const [p, type] of [['/vendor/three/three.module.js', /javascript/], ['/vendor/anime.js', /javascript/],
    ['/vendor/fonts/fraunces/index.css', /css/], ['/vendor/fonts/dm-sans/index.css', /css/],
    ['/hero3d.js', /javascript/], ['/scenes.js', /javascript/], ['/landing.css', /css/]]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), type, p);
  }
  assert.equal((await get('/vendor/three/nope.js')).status, 404);
});

test('live endpoints: any point on Earth, place search, water points, world layers', async () => {
  const p = await (await get('/api/live/point?lat=4.05&lon=9.7')).json();
  assert.equal(p.country.iso3, 'CMR');
  assert.equal(p.forecast.length > 10, true);
  assert.equal(p.sources.every((s) => s.ok), true);
  assert.equal((await get('/api/live/point?lat=200&lon=0')).status, 400);
  assert.equal((await get('/api/live/search?q=D')).status, 400);
  assert.equal((await (await get('/api/live/search?q=Douala')).json())[0].country_code, 'CM');
  assert.equal((await (await get('/api/live/waterpoints?lat=4.05&lon=9.7')).json())[0].kind, 'drinking_water');
  const w = await (await get('/api/live/world')).json();
  assert.equal(w.water_basic.CMR.value, 45.5);
  assert.ok(w.train_sites.length > 100);
});

test('phone line: language, keypad code, verdict, SMS and a real report', async () => {
  const say = async (session, digits, extra = {}) => (await post('/api/ivr', { session, digits, ...extra })).json();
  let r = await say();
  assert.match(r.say.join(' '), /press 1/i);
  r = await say(r.session, '2');                       // Français
  assert.equal(r.lang, 'fr');
  r = await say(r.session, '352968#');                 // D-L-A W-O-U on a phone keypad
  assert.match(r.say[0], /Verdict du jour/);
  const s = r.session;
  r = await say(s, '3');                               // report a problem here
  r = await say(s, '1');                               // bad smell
  assert.equal(r.end, true);
  assert.equal(r.report.kind, 'smell');
  const list = await (await get('/api/community-reports')).json();
  assert.ok(list.some((x) => x.site_id === 'DLA-WOU' && /téléphone/.test(x.note)));
  // SMS path, English, from the caller's location
  r = await say(); r = await say(r.session, '1'); r = await say(r.session, '0', { lat: 4.05, lon: 9.7 });
  assert.match(r.say[0], /Today's verdict/);
  r = await say(r.session, '2');
  assert.match(r.sms, /^JalMaji /);
  // the same flow as Africa's Talking voice XML
  const x = await (await fetch(`${base}/api/ivr/voice`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'sessionId=AT1&isActive=1' })).text();
  assert.match(x, /<GetDigits[^>]*numDigits="1"><Say>Welcome to JalMaji/);
  const y = await (await fetch(`${base}/api/ivr/voice`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'sessionId=AT1&dtmfDigits=1' })).text();
  assert.match(y, /finishOnKey="#"/);
});

test('command: plan and a simulated dip, never stored as a field test', async () => {
  const before = (await (await get('/api/field-readings?site=DLA-WOU')).json()).length;
  const p = await (await get('/api/command/plan')).json();
  assert.equal(p.simulated, true);
  assert.equal(p.missions[0].site_id, 'DLA-WOU');
  assert.equal(p.missions[0].status, 'go');
  const r = await post('/api/command/sample', { site_id: 'DLA-WOU', drone_id: p.missions[0].drones.sampler });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).simulated, true);
  assert.equal((await post('/api/command/sample', { site_id: 'XXX-YYY' })).status, 404);
  assert.equal((await (await get('/api/field-readings?site=DLA-WOU')).json()).length, before);
  const t = await (await get('/api/command/terrain')).json();
  assert.equal(t.elevation.length, t.rows * t.cols);
  assert.equal((await get('/command')).status, 200);
});
