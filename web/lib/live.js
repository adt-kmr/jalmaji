// JalMaji live intelligence engine: real public data in, one explainable verdict out, for any point on Earth.
//
//   SENSE    Open-Meteo (ERA5 reanalysis, GFS ensemble forecast), GloFAS river discharge, World Bank WDI,
//            WHO GHO cholera reports, WHO Disease Outbreak News, GDACS flood alerts
//   PREDICT  the JalMaji XGBoost chemistry model (lib/xgb.js) on this month's climate
//   VERIFY   community Field Kit tests, when a monitor has tested this water point recently
//   ACT      the Safety Score (lib/risk.js), a 16-day forecast band, plain-language advice
//
// Every source is optional: a source that fails is reported in `sources` and the score says it is less
// confident. Nothing here is invented: when a value is not available it is null, never a placeholder.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { countryAt, countryName, km, numericOf } from './geo.js';
import { safetyScore } from './risk.js';
import { wqi as wqiOf } from './assess.js';
import { loadModel, predict, nearestTrainingSite } from './xgb.js';

const UA = 'JalMaji/0.2 (open-source water-safety prototype; https://github.com/)';
const H = 3600e3, D = 24 * H;

// ------------------------------------------------------------------ fetching, caching, rate limiting
export function createFetcher({ fetchImpl = globalThis.fetch, timeoutMs = 20000, maxParallel = 4, cacheDir = null } = {}) {
  const cache = new Map();
  // long-lived answers (climatology, river history, country statistics) are also kept on disk, so a restart
  // does not re-download years of data and burn the free APIs' fair-use quota
  const diskPath = (key) => cacheDir && join(cacheDir, `${createHash('sha1').update(key).digest('hex')}.json`);
  const fromDisk = (key) => { try { const p = diskPath(key); return p && existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; } };
  const toDisk = (key, rec) => { try { if (!cacheDir) return; mkdirSync(cacheDir, { recursive: true }); writeFileSync(diskPath(key), JSON.stringify(rec)); } catch { /* cache is best-effort */ } };
  let active = 0;
  const queue = [];
  const slot = () => new Promise((res) => { if (active < maxParallel) { active++; res(); } else queue.push(res); });
  const release = () => { const n = queue.shift(); if (n) n(); else active--; };

  async function raw(url, opts, retry = 1) {
    try { return await once(url, opts); } catch (e) {
      if (retry > 0 && !/HTTP 4/.test(e.message)) { await new Promise((r) => setTimeout(r, 800)); return raw(url, opts, retry - 1); }
      throw e;
    }
  }
  async function once(url, opts) {
    await slot();
    try {
      const r = await fetchImpl(url, { headers: { 'user-agent': UA, accept: 'application/json', ...(opts.headers || {}) },
        method: opts.method || 'GET', body: opts.body, signal: AbortSignal.timeout(opts.timeoutMs || timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } finally { release(); }
  }

  /** Cached JSON fetch. A failed refresh serves the last good copy (marked stale) for up to 7 days. */
  return async function getJSON(url, { ttl = H, ...opts } = {}) {
    const key = opts.body ? `${url}#${opts.body}` : url, now = Date.now();
    let hit = cache.get(key);
    if (!hit && ttl >= D) { const d = fromDisk(key); if (d) { hit = { ok: true, at: d.at, value: d.value }; cache.set(key, hit); } }
    if (hit && hit.ok && now - hit.at < ttl) return hit.value;
    if (hit && hit.pending) return hit.pending;
    const pending = raw(url, opts).then(
      (value) => { const rec = { ok: true, at: Date.now(), value }; cache.set(key, rec); if (ttl >= D) toDisk(key, { at: rec.at, value }); return value; },
      (err) => {
        if (hit && hit.ok && now - hit.at < 7 * D) { cache.set(key, hit); return hit.value; }
        cache.delete(key); throw err;
      });
    cache.set(key, { ...(hit || {}), pending });
    return pending;
  };
}

// ------------------------------------------------------------------ helpers
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * D);
const sum = (a) => a.reduce((s, x) => s + (x ?? 0), 0);
const mean = (a) => { const v = a.filter((x) => x != null && Number.isFinite(x)); return v.length ? sum(v) / v.length : null; };
const quantile = (arr, q) => { const v = arr.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b); if (!v.length) return null; const i = (v.length - 1) * q, lo = Math.floor(i); return v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (i - lo); };
const round = (x, n = 1) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const doy = (s) => { const d = new Date(`${s}T00:00:00Z`); return Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / D); };
const ll = (lat, lon) => `latitude=${(+lat).toFixed(3)}&longitude=${(+lon).toFixed(3)}`;

// Fitted on 40 (site, month) pairs from the training set: TerraClimate value ~ ERA5 value.
// soil: TerraClimate bucket soil water (mm) ~ a * max(0, ERA5 0–100 cm volumetric moisture - b)^p (Spearman 0.76).
const CAL = { ppt: [0.757, 8.54], pet: [0.967, 0.41], tmax: [0.919, 3.48], tmin: [1.037, -1.74], ws: [0.727, 0.5], soil: { a: 5301.8, b: 0.12, p: 3 } };
