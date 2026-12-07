import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subIndex, validateReading, verdict, wqi } from '../lib/assess.js';

test('sub-indices follow WHO-style limits', () => {
  assert.equal(subIndex('ph', 7.2), 100);
  assert.equal(subIndex('ph', 5.5), 50);
  assert.equal(subIndex('turbidity_ntu', 1), 100);
  assert.equal(subIndex('turbidity_ntu', 25), 0);
  assert.equal(subIndex('ecoli_cfu_100ml', 0), 100);
  assert.equal(subIndex('ecoli_cfu_100ml', 150), 0);
  assert.equal(subIndex('not_a_param', 1), null);
});

test('WQI of clean water is excellent; empty input is unknown', () => {
  const w = wqi({ ph: 7.1, turbidity_ntu: 0.8, ecoli_cfu_100ml: 0, free_chlorine_mg_l: 0.5 });
  assert.equal(w.score, 100);
  assert.equal(w.band, 'excellent');
  assert.equal(w.limiting, null);
  assert.equal(wqi({}).band, 'unknown');
});

test('any E. coli caps the WQI at 45', () => {
  const w = wqi({ ph: 7.1, turbidity_ntu: 0.5, ecoli_cfu_100ml: 3 });
  assert.ok(w.score <= 45);
  assert.equal(w.limiting, 'ecoli_cfu_100ml');
});

test('verdict: no microbiology test never shows safe', () => {
  assert.equal(verdict({ ph: 7, turbidity_ntu: 0.5 }).level, 'caution');
  assert.equal(verdict({ ph: 7, turbidity_ntu: 0.5, ecoli_cfu_100ml: 0 }).level, 'safe');
});

test('verdict: E. coli forces boil, >=100 forces unsafe', () => {
  assert.equal(verdict({ ph: 7, turbidity_ntu: 0.5, ecoli_cfu_100ml: 2 }).level, 'boil');
  assert.equal(verdict({ ph: 7, turbidity_ntu: 0.5, ecoli_cfu_100ml: 250 }).level, 'unsafe');
  assert.equal(verdict({}).level, 'unknown');
});

test('validateReading checks site, ranges and location', () => {
  assert.equal(validateReading(null).ok, false);
  assert.equal(validateReading({ site_id: 'nope', readings: { ph: 7 } }).ok, false);
  assert.equal(validateReading({ site_id: 'DLA-WOU', readings: {} }).error, 'Enter at least one measurement');
  assert.match(validateReading({ site_id: 'DLA-WOU', readings: { ph: 15 } }).error, /out of range: ph/);
  const v = validateReading({ site_id: 'dla-wou', readings: { ph: '7.2', turbidity_ntu: '' }, lat: 4.05123, lon: 9.70456, note: 'x'.repeat(900) });
  assert.equal(v.ok, true);
  assert.deepEqual(v.value.readings, { ph: 7.2 });
  assert.equal(v.value.site_id, 'DLA-WOU');
  assert.deepEqual(v.value.location, { lat: 4.0512, lon: 9.7046 });
  assert.equal(v.value.note.length, 500);
});
