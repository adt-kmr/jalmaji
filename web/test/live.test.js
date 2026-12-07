import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createFetcher } from '../lib/live.js';
import { safetyScore } from '../lib/risk.js';
import { fakeFetch, TODAY } from './fake-sources.js';

const engine = (o) => createEngine({ getJSON: createFetcher({ fetchImpl: fakeFetch(o) }), now: () => TODAY });

test('the JS Safety Score matches the Python rules', () => {
  assert.equal(safetyScore({ ecoli: 150 }).level, 'unsafe');
  assert.equal(safetyScore({ wqi: 95, ecoli: 3 }).level, 'boil');
  assert.equal(safetyScore({ wqi: 95, ecoli: 0, rain7d: 10, rainNorm7d: 20, sanitation: 0.9, outbreakCases14d: 0, anomaly: false }).level, 'safe');
  assert.equal(safetyScore({ wqi: 95, ecoli: 0, rain7d: 10, rainNorm7d: 20, sanitation: 0.9, outbreakCases14d: 0, anomaly: false }).confidence, 'high');
});

test('a WHO water-borne outbreak report for the country lowers the score and is named as a driver', async () => {
  const withNews = await engine({ outbreak: true }).assess(4.05, 9.7);
  const without = await engine({ outbreak: false }).assess(4.05, 9.7);
  assert.ok(withNews.score.score < without.score.score);
  assert.equal(withNews.signals.outbreak_news[0].title, 'Cholera - Cameroon');
  assert.ok(withNews.score.drivers.some((d) => d.factor === 'outbreak' && /WHO/.test(d.en)));
});

test('heavy rain in the forecast widens the band and lowers the outlook', async () => {
  const wet = await engine({ rain: 30 }).assess(4.05, 9.7), dry = await engine({ rain: 0 }).assess(4.05, 9.7);
  const last = (r) => r.forecast.at(-1);
  assert.ok(last(wet).p10 < last(dry).p10);
  assert.ok(last(wet).p10 <= last(wet).p50 && last(wet).p50 <= last(wet).p90);
  assert.equal(wet.history.length, 52);
  assert.ok(wet.chemistry.credibility.nearest_training_km > 3000);
});

test('a failing source is reported, not hidden, and the rest still answers', async () => {
  const broken = createEngine({ now: () => TODAY, getJSON: createFetcher({ fetchImpl: async (url, init) => {
    if (url.includes('flood-api')) throw new Error('network down');
    return fakeFetch()(url, init);
  } }) });
  const r = await broken.assess(4.05, 9.7);
  assert.equal(r.signals.river, null);
  assert.ok(r.sources.some((s) => s.id === 'glofas_hist' && !s.ok));
  assert.ok(r.score.score > 0);
});
