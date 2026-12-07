import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCommand, fleetOf, HUBS } from '../lib/command.js';
import { createFetcher } from '../lib/live.js';
import { fakeFetch, TODAY } from './fake-sources.js';

const site = (id, name, lat, lon, extra = {}) => ({ id, name, city: name, lat, lon, source_type: 'river', population_served: 50000,
  score: { score: 52, level: 'boil', components: { microbial: 0.7 } }, forecast: [],
  live: { inputs: { rain7d: 30, rainNorm7d: 10, sanitation: 0.4, outbreakSignal: 0.2, anomaly: false, sourceType: 'river' }, signals: { field_test: null },
    chemistry: { conductivity_us_cm: 180, alkalinity_mg_l: 60, phosphorus_ug_l: 40, wqi: { score: 90 }, credibility: { support: 0.4 } } }, ...extra });
const pilotOf = (sites) => ({ sites, summary: () => ({ as_of: '2026-12-07T08:00:00Z' }) });
const getJSON = (calm = true) => createFetcher({ fetchImpl: fakeFetch({ calm }) });

test('every hub has a sampler, and drone ids are unique', () => {
  const f = fleetOf(HUBS);
  assert.equal(new Set(f.map((d) => d.id)).size, f.length);
  for (const h of HUBS) assert.ok(f.some((d) => d.hub === h.id && d.type === 'sampler'), h.id);
});

test('planner: near site flies, far site needs a forward pad, a person can open it', async () => {
  const cmd = createCommand({ pilot: pilotOf([site('GAR-BEN', 'Benue', 9.3, 13.4), site('BLA-LCH', 'Blangoua', 12.77, 14.56)]), getJSON: getJSON(), now: () => TODAY });
  const p = await cmd.plan();
  const gar = p.missions.find((m) => m.site_id === 'GAR-BEN'), bla = p.missions.find((m) => m.site_id === 'BLA-LCH');
  assert.equal(gar.status, 'go');
  assert.equal(gar.hub, 'GAR');
  assert.ok(gar.drones.scout, 'low model support on a river after heavy rain: a scout goes first');
  assert.equal(bla.status, 'out_of_range');
  assert.equal(p.proposals[0].pad, 'KOU');
  assert.ok(p.log.some((l) => l.agent === 'watch') && p.log.some((l) => l.agent === 'planner'));
  assert.ok(p.log.every((l) => l.en && l.fr), 'every agent message is bilingual');
  const p2 = await cmd.plan({ pads: ['KOU'] });
  const bla2 = p2.missions.find((m) => m.site_id === 'BLA-LCH');
  assert.equal(bla2.status, 'go');
  assert.equal(bla2.hub, 'KOU');
  assert.equal(bla2.link, 'relay', 'beyond 40 km of radio range a relay holds the link');
});

test('planner: gusts above the limit keep drones on the ground', async () => {
  const cmd = createCommand({ pilot: pilotOf([site('GAR-BEN', 'Benue', 9.3, 13.4)]), getJSON: getJSON(false), now: () => TODAY });
  const p = await cmd.plan();
  assert.equal(p.missions[0].status, 'hold');
  assert.match(p.missions[0].hold.en, /gusts 15/);
});

test('analyst: a simulated dip is labelled, repeatable, and re-scores with the same rules', async () => {
  const cmd = createCommand({ pilot: pilotOf([site('GAR-BEN', 'Benue', 9.3, 13.4)]), getJSON: getJSON(), now: () => TODAY });
  const a = await cmd.sample('GAR-BEN', 'GAR-W1'), b = await cmd.sample('GAR-BEN', 'GAR-W1');
  assert.equal(a.simulated, true);
  assert.deepEqual(a.readings, b.readings, 'same site, same day: same reading');
  for (const k of ['ph', 'turbidity_ntu', 'conductivity_us_cm', 'water_temp_c', 'dissolved_oxygen_mg_l', 'ecoli_cfu_100ml']) assert.ok(Number.isFinite(a.readings[k]), k);
  assert.ok(['safe', 'caution', 'boil', 'unsafe'].includes(a.after.level));
  if (a.readings.ecoli_cfu_100ml > 0) assert.ok(['boil', 'unsafe'].includes(a.after.level), 'E. coli found: never safe');
  assert.equal(a.agreement.parameter, 'conductivity_us_cm');
  assert.equal(a.response.needs_approval, ['boil', 'unsafe'].includes(a.after.level));
  await assert.rejects(cmd.sample('NOPE'), /Unknown site/);
});
