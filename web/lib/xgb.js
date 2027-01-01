// Evaluates the exported Aquora XGBoost water-chemistry model in plain JavaScript.
// Same trees, same float32 comparisons as xgboost, so predictions match the Python package
// (test/xgb.test.js checks this against rows scored in Python by scripts/export_model_js.py).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const f32 = Math.fround;
let cached;

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'model');
/** The model registry (lib/model/registry.json) names the active version and the checksum of every artifact. */
export const registry = () => JSON.parse(readFileSync(join(DIR, 'registry.json'), 'utf8'));

export function loadModel(path = null) {
  let version = 'custom';
  if (!path) {
    const reg = registry(), entry = reg.versions[process.env.MODEL_VERSION || reg.active];
    if (!entry) throw new Error(`model version ${process.env.MODEL_VERSION || reg.active} is not in the registry`);
    path = join(DIR, entry.file); version = entry.version;
  }
  if (cached && cached.path === path) return cached.model;
  const text = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  if (version !== 'custom') {   // a truncated or swapped artifact must not serve predictions
    const sum = createHash('sha256').update(text).digest('hex');
    if (sum !== registry().versions[version].sha256) throw new Error(`model ${version}: checksum mismatch, the artifact is corrupted or was changed without registering it`);
  }
  const m = JSON.parse(text);
  m.version = version;
  for (const t of Object.values(m.targets)) for (const tree of t.trees) for (const n of tree) if (n.length > 1) n[1] = f32(n[1]);
  cached = { path, model: m };
  return m;
}

function leaf(tree, x) {
  let i = 0;
  for (;;) {
    const n = tree[i];
    if (n.length === 1) return n[0];
    const v = x[n[0]];
    i = v == null || Number.isNaN(v) ? n[4] : f32(v) < n[1] ? n[2] : n[3];
  }
}

/** Derived indices, exactly as aquora/features.py computes them (NaN where inputs are missing). */
export function derive(raw) {
  const g = (k) => (raw[k] == null ? NaN : +raw[k]);
  const E = 1e-10, nd = (a, b) => (a - b) / (a + b + E);
  const [b, gr, r, nir, sw] = ['blue', 'green', 'red', 'nir08', 'swir16'].map(g);
  const [pet, ppt, q, soil, tmax, tmin] = ['pet', 'ppt', 'q', 'soil', 'tmax', 'tmin'].map(g);
  const ndvi = Number.isFinite(raw.NDVI) ? raw.NDVI : nd(nir, r);
  const d = { NDMI: nd(nir, sw), MNDWI: nd(gr, sw), NDTI: nd(r, gr), NDSSI: nd(b, nir), Chlorophyll_Proxy: nir / (gr + E),
    Red_Blue_Ratio: r / (b + E), NDVI: ndvi, Water_Balance: (ppt + 1) / (pet + 1), Water_Deficit: ppt - pet, Temp_Range: tmax - tmin,
    Runoff_Ratio: (q + 0.1) / (ppt + 1), Soil_Wash: soil * ppt, Rain_vs_Vegetation: ppt * (1 - ndvi) };
  // an index supplied directly (e.g. from a satellite product) wins over one recomputed from bands
  for (const k of Object.keys(d)) if (Number.isFinite(raw[k])) d[k] = raw[k];
  return { ...raw, ...d };
}

/**
 * Predict chemistry for one feature row (raw inputs; derived indices are added here).
 * Missing inputs take the training median, as in WaterQualityModel._prep. Returns the prediction and
 * a credibility report: which inputs were live, which were imputed, which lay outside the training range.
 */
export function predict(rawInputs, model = loadModel()) {
  const row = derive(rawInputs);
  const imputed = [], outside = [];
  const x = model.features.map((f) => {
    const v = row[f];
    if (v == null || !Number.isFinite(v)) { imputed.push(f); return model.medians[f]; }
    const [lo, hi] = model.ranges[f];
    if (v < lo || v > hi) outside.push(f);
    return v;
  });
  const out = {};
  for (const [k, t] of Object.entries(model.targets)) {
    let s = t.base_score;
    for (const tree of t.trees) s += leaf(tree, x);
    out[k] = Math.max(0, Math.expm1(s));
    if (!Number.isFinite(out[k])) throw Object.assign(new Error(`model produced an invalid ${k}`), { code: 'MODEL_INVALID_OUTPUT' });
  }
  const imp = model.importance;
  const weight = (fs) => fs.reduce((a, f) => a + (imp[f] || 0), 0);
  // share of the model's attention that rests on live, in-range inputs
  const support = Math.max(0, 1 - weight(imputed) - 0.6 * weight(outside.filter((f) => !imputed.includes(f))));
  return { prediction: out, credibility: { support: Math.round(support * 100) / 100, imputed, outside } };
}

/** Nearest training sampling site (km) — how far this place is from anything the model learned from. */
export function nearestTrainingSite(lat, lon, model = loadModel()) {
  const R = 6371, rad = Math.PI / 180;
  let best = { km: Infinity };
  for (const [a, b, n] of model.train_sites) {
    const d = 2 * R * Math.asin(Math.sqrt(Math.sin(((a - lat) * rad) / 2) ** 2 + Math.cos(lat * rad) * Math.cos(a * rad) * Math.sin(((b - lon) * rad) / 2) ** 2));
    if (d < best.km) best = { km: Math.round(d), lat: a, lon: b, samples: n };
  }
  return best;
}
