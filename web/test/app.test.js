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
  const app = createApp({ sitesPath, engine, dataDir: join(dir, 'runtime'), mlUrl: '', autoStart: false });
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

