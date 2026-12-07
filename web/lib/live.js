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
  async function assess(lat, lon, { fieldTests = [], name = null, sourceType = null, settlement = null, iso3 = null, onEvent = null } = {}) {
    const emit = (e) => { try { onEvent?.(e); } catch { /* a closed stream must not break scoring */ } };
    lat = +lat; lon = +lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw Object.assign(new Error('Bad coordinates'), { status: 400 });
    const t0 = Date.now(), sources = [];
    const run = async (id, label, fn) => {
      const s = Date.now();
      emit({ type: 'source', id, label, state: 'start' });
      try { const v = await fn(); const r = { id, label, ok: true, ms: Date.now() - s }; sources.push(r); emit({ type: 'source', state: 'done', ...r }); return v; }
      catch (e) { const r = { id, label, ok: false, ms: Date.now() - s, error: String(e.message || e).slice(0, 120) }; sources.push(r); emit({ type: 'source', state: 'done', ...r }); return null; }
    };
    emit({ type: 'stage', stage: 'sense' });
    const place = iso3 ? { iso3, name: countryName(iso3) } : countryAt(lat, lon);
    const surface = ['river', 'lake', 'reservoir', 'stream', 'canal'].includes(sourceType);
    const snapDeg = surface ? 0.1 : sourceType ? 0 : 0.05;   // a spring or well uses its own cell
    const cellP = snapToRiver(lat, lon, snapDeg).catch(() => ({ lat, lon, snapped_km: 0 }));
    let cell = null; cellP.then((c) => { cell = c; });
    const [arch, clim, wx, ens, rh, rf, ctry, news, floods] = await Promise.all([
      run('era5', 'ERA5 climate reanalysis (Open-Meteo)', () => climateArchive(lat, lon)),
      run('climatology', 'Rain climatology 2010–2024 (ERA5)', () => rainClimatology(lat, lon)),
      run('weather', 'Recent rain + 16-day forecast (Open-Meteo)', () => weatherNow(lat, lon)),
      run('ensemble', 'GFS 31-member rain ensemble', () => rainEnsemble(lat, lon)),
      run('glofas_hist', 'GloFAS river discharge, 10 years', async () => { const c = await cellP; return riverHistory(c.lat, c.lon); }),
      run('glofas_fc', 'GloFAS 30-day discharge forecast', async () => { const c = await cellP; return riverForecast(c.lat, c.lon); }),
      run('worldbank_who', 'World Bank WDI + WHO GHO', () => country(place?.iso3)),
      run('who_don', 'WHO Disease Outbreak News', () => outbreakNews()),
      run('gdacs', 'GDACS flood alerts', () => floodAlerts()),
    ]);
    const today = iso(tick());

    // rain: last 7 days observed vs the 2001–2024 normal for this time of year
    let rain7d = null, rainNorm7d = null;
    if (wx) { const i = wx.time.indexOf(today); if (i >= 7) rain7d = round(sum(wx.precipitation_sum.slice(i - 7, i))); }
    if (clim) rainNorm7d = round(clim(doy(today)));

    // river: today vs its own 10-year record
    let river = null;
    if (rh && rh.p50 != null && rh.p50 > 0.5) {
      const i = rf ? rf.time.indexOf(today) : -1;
      const nowQ = i >= 0 ? rf.river_discharge[i] : rh.recent.at(-1)?.[1];
      const peak = rf ? Math.max(...rf.river_discharge_max.slice(Math.max(0, i)).filter((x) => x != null)) : null;
      river = { discharge: round(nowQ), normal: round(rh.p50), flood_threshold: round(rh.p95), low_flow: round(rh.p10), crisis_flow: round(rh.p03),
        cell: cell && { lat: round(cell.lat, 3), lon: round(cell.lon, 3), snapped_km: cell.snapped_km },
        peak_30d: round(peak), forecast_7d: (() => { const j = i >= 0 ? i + 7 : -1; return rf && j >= 0 && j < rf.time.length
          ? { date: rf.time[j], p25: round(rf.river_discharge_p25[j]), median: round(rf.river_discharge_median[j]), p75: round(rf.river_discharge_p75[j]) } : null; })(),
        high_now: nowQ != null && nowQ > rh.p95, flood_ahead: peak != null && peak > rh.p99, low_now: nowQ != null && nowQ < rh.p10 };
    }

    // outbreaks: WHO news naming this country (water-borne, last 120 days) or cholera reported to WHO in the last 5 years
    const cutoff = iso(addDays(tick(), -120));
    const cname = place?.name || '';
    const ctryNames = [cname, ctry?.name].filter(Boolean).map((s) => s.toLowerCase());
    const localNews = (news || []).filter((n) => n.waterborne && n.date >= cutoff && ctryNames.some((c) => n.title.toLowerCase().includes(c)));
    const recentCholera = ctry?.cholera_reported && ctry.cholera_reported.cases > 0 && ctry.cholera_reported.year >= tick().getUTCFullYear() - 5;
    const outbreakSignal = localNews.length ? 0.75 : recentCholera ? 0.2 : (news && ctry ? 0 : null);

    const nearFloods = (floods || []).map((f) => ({ ...f, km: Math.round(km(lat, lon, f.lat, f.lon)) })).filter((f) => f.km < 400).sort((a, b) => a.km - b.km);

    emit({ type: 'stage', stage: 'predict', signals: { rain7d, rainNorm7d, river } });
    // PREDICT: chemistry from the latest whole month of climate
    const months = arch ? monthlyClimate(arch) : [];
    const chemMonthly = months.map((m) => ({ month: m.month, ...chemistryFor(m) }));
    const lastChem = chemMonthly.at(-1) || null;
    const satWqi = lastChem ? wqiOf(lastChem.prediction) : null;

    emit({ type: 'stage', stage: 'verify', chemistry: lastChem && { ...lastChem.prediction, credibility: lastChem.credibility, wqi: satWqi } });
    // VERIFY: a recent community field test outranks every model
    const ft = fieldTests.filter((r) => r.readings).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] || null;
    const ftDays = ft ? Math.max(0, Math.floor((tick() - new Date(ft.created_at)) / D)) : null;
    const ftUsable = ft && ftDays <= 30;
    const ftWqi = ft ? wqiOf(ft.readings) : null;

    // urban or rural sanitation when we know the settlement type, else the national figure
    const sanRec = (settlement === 'urban' && ctry?.sanitation_urban) || (settlement === 'rural' && ctry?.sanitation_rural) || ctry?.sanitation_basic || null;
    const sanitation = sanRec ? sanRec.value / 100 : null;
    const anomaly = river ? (river.high_now || river.flood_ahead || nearFloods.some((f) => f.km < 150)) : (floods ? nearFloods.some((f) => f.km < 150) : null);
    const inputs = { wqi: ftUsable && ftWqi.score != null ? ftWqi.score : satWqi?.score ?? null, ecoli: ftUsable ? ft.readings.ecoli_cfu_100ml ?? null : null,
      rain7d, rainNorm7d, sanitation, outbreakSignal, anomaly, daysSinceTest: ft ? ftDays : null, sourceType };
    const score = safetyScore(inputs);
    emit({ type: 'stage', stage: 'act' });
    if (outbreakSignal && score.drivers.some((d) => d.factor === 'outbreak')) {
      const d = score.drivers.find((x) => x.factor === 'outbreak');
      Object.assign(d, localNews.length
        ? { en: 'WHO is reporting a water-borne outbreak in this country', fr: "L'OMS signale une épidémie d'origine hydrique dans ce pays" }
        : { en: 'cholera reported in this country in recent years (WHO)', fr: 'choléra signalé dans ce pays ces dernières années (OMS)' });
    }

    // ACT: 16-day outlook — the same score with each ensemble member's rain and the river forecast
    const forecast = [];
    if (ens && wx) {
      const obs = new Map(wx.time.map((t, i) => [t, wx.precipitation_sum[i] ?? 0]));
      ens.time.forEach((t, di) => {
        if (t <= today) return;
        const totals = ens.members.map((m) => { let s = 0; for (let k = 0; k < 7; k++) { const dd = iso(addDays(new Date(`${t}T00:00:00Z`), -k)); const j = ens.time.indexOf(dd);
          s += j >= 0 && dd > today ? (m[j] ?? 0) : (obs.get(dd) ?? 0); } return s; });
        const norm = clim ? clim(doy(t)) : rainNorm7d;
        const qi = rf ? rf.time.indexOf(t) : -1;
        const qHigh = qi >= 0 && river ? rf.river_discharge_p75[qi] > rh.p95 : anomaly;
        const at = (rain, anom) => safetyScore({ ...inputs, rain7d: rain, rainNorm7d: norm, anomaly: anom, daysSinceTest: ft ? ftDays + di : null }).score;
        forecast.push({ date: t, p10: at(quantile(totals, 0.9), qHigh || anomaly), p50: at(quantile(totals, 0.5), qHigh), p90: at(quantile(totals, 0.1), false),
          rain_p50: round(quantile(totals, 0.5)), rain_p90: round(quantile(totals, 0.9)) });
      });
    }

    // history: the score week by week over the past year, rebuilt from observed rain, river and chemistry
    const history = [];
    if (arch && clim) {
      const chemBy = new Map(chemMonthly.map((c) => [c.month, wqiOf(c.prediction).score]));
      const qBy = rh ? new Map(rh.recent) : new Map();
      for (let i = arch.time.length - 1; i >= 7 && history.length < 52; i -= 7) {
        const t = arch.time[i], r7 = sum(arch.precipitation_sum.slice(i - 6, i + 1));
        const q = qBy.get(t);
        history.unshift({ week: t, rain_mm: round(r7), wqi: safetyScore({ ...inputs, ecoli: null, wqi: chemBy.get(t.slice(0, 7)) ?? inputs.wqi, rain7d: r7, rainNorm7d: clim(doy(t)),
          anomaly: q != null && rh ? q > rh.p95 : null, daysSinceTest: null }).score });
      }
    }

    const nearest = nearestTrainingSite(lat, lon, model);
    const cred = lastChem?.credibility;
    return {
      lat, lon, name, as_of: new Date().toISOString(), country: place, generated_ms: Date.now() - t0,
      score, inputs,
      signals: { sanitation_used: sanRec ? { ...sanRec, scope: sanRec === ctry?.sanitation_basic ? 'national' : settlement } : null, source_type: sourceType, rain_7d_mm: rain7d, rain_norm_7d_mm: rainNorm7d, river, sanitation_basic: ctry?.sanitation_basic || null, water_basic: ctry?.water_basic || null,
        water_safely_managed: ctry?.water_safe || null, open_defecation: ctry?.open_defecation || null, cholera_reported: ctry?.cholera_reported ?? null,
        outbreak_news: localNews.slice(0, 5), floods_nearby: nearFloods.slice(0, 5),
        field_test: ft ? { date: ft.created_at.slice(0, 10), days_ago: ftDays, readings: ft.readings, wqi: ftWqi, used: !!ftUsable } : null },
      chemistry: lastChem ? { month: lastChem.month, ...lastChem.prediction, wqi: satWqi,
        credibility: { ...cred, nearest_training_km: nearest.km, level: cred.support >= 0.55 && nearest.km < 800 ? 'high' : cred.support >= 0.35 ? 'medium' : 'low',
          note: 'Spectral bands are not yet read live, so they use training medians; inputs outside the South African training range are listed.' } } : null,
      chemistry_monthly: chemMonthly.slice(-12).map((c) => ({ month: c.month, ...Object.fromEntries(Object.entries(c.prediction).map(([k, v]) => [k, round(v, 1)])) })),
      forecast, history,
      sources,
    };
  }

  async function search(q) {   // place search (GeoNames via Open-Meteo)
    const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { ttl: 7 * D });
    return (j.results || []).map((r) => ({ name: r.name, admin1: r.admin1 || null, country: r.country || null, country_code: r.country_code, lat: r.latitude, lon: r.longitude, population: r.population || null }));
  }

  async function waterPoints(lat, lon, radius = 3000) {   // mapped water points from OpenStreetMap (Overpass, with mirrors)
    const qry = `[out:json][timeout:20];(node[amenity=drinking_water](around:${radius},${lat},${lon});node[man_made=water_well](around:${radius},${lat},${lon});node[natural=spring](around:${radius},${lat},${lon});node[man_made=water_tap](around:${radius},${lat},${lon});node[amenity=water_point](around:${radius},${lat},${lon}););out 80;`;
    let last;
    for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
      try {
        const j = await getJSON(host, { method: 'POST', body: `data=${encodeURIComponent(qry)}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, ttl: 7 * D, timeoutMs: 25000 });
        return (j.elements || []).map((e) => ({ id: e.id, lat: e.lat, lon: e.lon, kind: e.tags?.amenity || e.tags?.man_made || e.tags?.natural, name: e.tags?.name || null,
          drinkable: e.tags?.drinking_water ?? null, km: round(km(lat, lon, e.lat, e.lon), 2) })).sort((a, b) => a.km - b.km);
      } catch (e) { last = e; }
    }
    throw last;
  }

  async function world() {   // layers for the globe
    const [basic, san, news, floods] = await Promise.allSettled([worldBankAll(WB.water_basic), worldBankAll(WB.sanitation_basic), outbreakNews(), floodAlerts()]);
    const v = (p) => (p.status === 'fulfilled' ? p.value : null);
    const byNum = (m) => m && Object.fromEntries(Object.entries(m).map(([k, x]) => [numericOf(k), { ...x, iso3: k }]).filter(([k]) => k));
    return { water_basic: v(basic), sanitation_basic: v(san), water_basic_by_numeric: byNum(v(basic)), sanitation_by_numeric: byNum(v(san)), outbreaks: (v(news) || []).filter((n) => n.waterborne).slice(0, 30), floods: v(floods) || [],
      train_sites: model.train_sites, model: { metrics: model.metrics.cv_by_location, n_train_rows: model.metrics.n_train_rows, importance: model.importance },
      sources: { worldbank: basic.status === 'fulfilled', who_don: news.status === 'fulfilled', gdacs: floods.status === 'fulfilled' } };
  }

  return { assess, search, waterPoints, world, getJSON };
}
