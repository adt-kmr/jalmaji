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
const lin = (k, x) => (x == null ? null : Math.max(k === 'tmin' || k === 'tmax' ? -60 : 0, CAL[k][0] * x + CAL[k][1]));

const WATERBORNE = /cholera|diarrh|typhoid|hepatitis e\b|shigell|dysentery|acute watery/i;

export function createEngine({ getJSON = createFetcher(), now = () => new Date(), model = loadModel() } = {}) {
  const tick = () => { const t = now(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())); };

  // ---------------------------------------------------------------- SENSE: point sources
  async function climateArchive(lat, lon) {   // ERA5 daily, last ~13 months (archive lags ~5 days)
    const end = addDays(tick(), -6), start = addDays(end, -400);
    const j = await getJSON(`https://archive-api.open-meteo.com/v1/archive?${ll(lat, lon)}&start_date=${iso(start)}&end_date=${iso(end)}`
      + '&daily=precipitation_sum,et0_fao_evapotranspiration,temperature_2m_max,temperature_2m_min,wind_speed_10m_mean,soil_moisture_0_to_100cm_mean', { ttl: D });
    return j.daily;
  }
  async function rainClimatology(lat, lon) {   // 2010–2024 daily rain, for "is this week unusually wet?"
    const j = await getJSON(`https://archive-api.open-meteo.com/v1/archive?${ll(lat, lon)}&start_date=2010-01-01&end_date=2024-12-31&daily=precipitation_sum`, { ttl: 90 * D, timeoutMs: 45000 });
    const byDoy = Array.from({ length: 366 }, () => []);
    j.daily.time.forEach((t, i) => byDoy[doy(t)].push(j.daily.precipitation_sum[i] ?? 0));
    const daily = byDoy.map((v) => mean(v) ?? 0);
    return (dayIndex) => { let s = 0; for (let k = 0; k < 7; k++) s += daily[(dayIndex - k + 366) % 366]; return s; };   // normal 7-day total ending that day
  }
  async function weatherNow(lat, lon) {   // best-available recent observations + 16-day deterministic forecast
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${ll(lat, lon)}&daily=precipitation_sum,temperature_2m_max,temperature_2m_min&past_days=14&forecast_days=16&timezone=GMT`, { ttl: H });
    return j.daily;
  }
  async function rainEnsemble(lat, lon) {   // GFS 0.25° ensemble: 31 members -> honest P10/P50/P90
    const j = await getJSON(`https://ensemble-api.open-meteo.com/v1/ensemble?${ll(lat, lon)}&daily=precipitation_sum&models=gfs025&forecast_days=16&timezone=GMT`, { ttl: 3 * H });
    const keys = Object.keys(j.daily).filter((k) => k.startsWith('precipitation_sum'));
    return { time: j.daily.time, members: keys.map((k) => j.daily[k]) };
  }
  // GloFAS is a ~5 km grid: the cell holding a water point can miss the river it sits on. For surface water
  // we look at the cells around it and use the one with the most flow (standard "snap to river" practice).
  async function snapToRiver(lat, lon, radiusDeg) {
    if (!radiusDeg) return { lat, lon, snapped_km: 0 };
    const pts = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) pts.push([lat + (i * radiusDeg) / 2, lon + (j * radiusDeg) / 2]);
    const j = await getJSON(`https://flood-api.open-meteo.com/v1/flood?latitude=${pts.map((p) => p[0].toFixed(3)).join(',')}&longitude=${pts.map((p) => p[1].toFixed(3)).join(',')}&daily=river_discharge&past_days=30&forecast_days=1`, { ttl: 7 * D });
    let best = { q: -1, lat, lon };
    (Array.isArray(j) ? j : [j]).forEach((r, k) => { const q = mean(r.daily?.river_discharge || []); if (q != null && q > best.q) best = { q, lat: pts[k][0], lon: pts[k][1] }; });
    return { lat: best.lat, lon: best.lon, snapped_km: round(km(lat, lon, best.lat, best.lon)) };
  }
  async function riverHistory(lat, lon) {   // GloFAS reanalysis, 10 years: what is normal / extreme for this river
    const end = addDays(tick(), -1), start = new Date(Date.UTC(end.getUTCFullYear() - 10, end.getUTCMonth(), 1));
    const j = await getJSON(`https://flood-api.open-meteo.com/v1/flood?${ll(lat, lon)}&daily=river_discharge&start_date=${iso(start)}&end_date=${iso(end)}`, { ttl: 14 * D, timeoutMs: 40000 });
    const v = j.daily.river_discharge.filter((x) => x != null);
    return { p03: quantile(v, 0.03), p10: quantile(v, 0.10), p50: quantile(v, 0.5), p95: quantile(v, 0.95), p99: quantile(v, 0.99), mean: mean(v),
      recent: j.daily.time.map((t, i) => [t, j.daily.river_discharge[i]]).slice(-400) };
  }
  async function riverForecast(lat, lon) {   // GloFAS 30-day ensemble forecast
    const j = await getJSON(`https://flood-api.open-meteo.com/v1/flood?${ll(lat, lon)}&daily=river_discharge,river_discharge_p25,river_discharge_median,river_discharge_p75,river_discharge_max&past_days=3&forecast_days=30`, { ttl: 3 * H });
    return j.daily;
  }

  // ---------------------------------------------------------------- SENSE: country + global sources
  const WB = { water_basic: 'SH.H2O.BASW.ZS', water_safe: 'SH.H2O.SMDW.ZS', sanitation_basic: 'SH.STA.BASS.ZS', sanitation_urban: 'SH.STA.BASS.UR.ZS', sanitation_rural: 'SH.STA.BASS.RU.ZS', open_defecation: 'SH.STA.ODFC.ZS' };
  async function worldBankAll(code) {   // one call per indicator for every country -> also feeds the globe
    const j = await getJSON(`https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&mrv=1&per_page=400`, { ttl: 7 * D });
    const out = {};
    for (const r of j[1] || []) if (r.value != null && r.countryiso3code) out[r.countryiso3code] = { value: r.value, year: +r.date };
    return out;
  }
  async function country(iso3) {
    if (!iso3) return null;
    const res = { iso3, name: countryName(iso3) };
    const got = await Promise.allSettled(Object.entries(WB).map(async ([k, code]) => [k, (await worldBankAll(code))[iso3] || null]));
    for (const g of got) if (g.status === 'fulfilled') res[g.value[0]] = g.value[1];
    try {
      const j = await getJSON(`https://ghoapi.azureedge.net/api/CHOLERA_0000000001?$filter=SpatialDim%20eq%20'${iso3}'&$orderby=TimeDim%20desc&$top=1`, { ttl: 7 * D });
      const r = j.value?.[0]; res.cholera_reported = r ? { year: r.TimeDim, cases: r.NumericValue } : null;
    } catch { res.cholera_reported = undefined; }
    return res;
  }
  async function outbreakNews() {   // WHO Disease Outbreak News, last 100 items; water-borne ones flagged
    const j = await getJSON('https://www.who.int/api/news/diseaseoutbreaknews?sf_culture=en&$orderby=PublicationDateAndTime%20desc&$top=100&$select=Title,PublicationDateAndTime,UrlName', { ttl: 6 * H });
    return (j.value || []).map((v) => ({ title: v.Title, date: (v.PublicationDateAndTime || '').slice(0, 10), url: `https://www.who.int/emergencies/disease-outbreak-news/item/${v.UrlName}`,
      waterborne: WATERBORNE.test(v.Title || '') }));
  }
  async function floodAlerts() {   // GDACS: current orange/red flood alerts worldwide
    const j = await getJSON('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=FL&alertlevel=Orange;Red', { ttl: 3 * H });
    return (j.features || []).map((f) => { const p = f.properties || {}, c = f.geometry?.coordinates || [];
      return { name: p.name || p.eventname, country: p.country, level: p.alertlevel, from: (p.fromdate || '').slice(0, 10), to: (p.todate || '').slice(0, 10),
        lat: +c[1], lon: +c[0], url: p.url?.report || null }; }).filter((e) => Number.isFinite(e.lat));
  }

  // ---------------------------------------------------------------- PREDICT: monthly climate -> chemistry
  function monthlyClimate(daily) {
    const by = new Map();
    daily.time.forEach((t, i) => { const m = t.slice(0, 7); if (!by.has(m)) by.set(m, []); by.get(m).push(i); });
    const rows = [];
    for (const [m, idx] of by) {
      if (idx.length < 25) continue;   // whole months only
      const pick = (k) => idx.map((i) => daily[k][i]);
      const vwc = mean(pick('soil_moisture_0_to_100cm_mean'));
      // ERA5 -> TerraClimate bias correction (CAL), so live inputs sit on the scale the model was trained on
      rows.push({ month: m, ppt: lin('ppt', sum(pick('precipitation_sum'))), pet: lin('pet', sum(pick('et0_fao_evapotranspiration'))),
        tmax: lin('tmax', mean(pick('temperature_2m_max'))), tmin: lin('tmin', mean(pick('temperature_2m_min'))),
        ws: lin('ws', mean(pick('wind_speed_10m_mean')) / 3.6),
        soil: vwc == null ? null : CAL.soil.a * Math.max(0, vwc - CAL.soil.b) ** CAL.soil.p });
    }
    return rows;
  }
  function chemistryFor(row) {
    const { prediction, credibility } = predict({ ppt: row.ppt, pet: row.pet, tmax: row.tmax, tmin: row.tmin, ws: row.ws, soil: row.soil }, model);
    return { prediction, credibility };
  }

  // ---------------------------------------------------------------- the whole pipeline for one point
