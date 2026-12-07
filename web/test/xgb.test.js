import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModel, predict, nearestTrainingSite } from '../lib/xgb.js';

const check = JSON.parse(readFileSync(new URL('../lib/model/water_quality.check.json', import.meta.url), 'utf8'));

test('JS tree evaluation matches the Python XGBoost model', () => {
  const m = loadModel();
  for (const { x, y } of check) {
    const raw = Object.fromEntries(['blue', 'nir08', 'swir16', 'pet', 'ppt', 'q', 'soil', 'tmax', 'tmin', 'ws'].map((k) => [k, x[k]]));
    // pass the exported derived columns too, so this checks the trees, not feature engineering
    const { prediction } = predict({ ...raw, ...x }, m);
    for (const k of Object.keys(y)) assert.ok(Math.abs(prediction[k] - y[k]) <= 1e-3 * Math.max(1, y[k]), `${k}: ${prediction[k]} vs ${y[k]}`);
  }
});

test('credibility drops when inputs are missing or outside the training range', () => {
  const full = predict({ pet: 120, ppt: 30, q: 1.4, soil: 3, tmax: 26, tmin: 11, ws: 2.5, blue: 0.04, nir08: 0.19, swir16: 0.18 });
  const sparse = predict({ ppt: 600, tmax: 31, tmin: 23 });
  assert.ok(full.credibility.support > sparse.credibility.support);
  assert.ok(sparse.credibility.outside.includes('ppt'));
  assert.ok(sparse.credibility.imputed.includes('blue'));
  assert.ok(nearestTrainingSite(-26.2, 28.0).km < 300);
  assert.ok(nearestTrainingSite(4.05, 9.7).km > 3000);
});
