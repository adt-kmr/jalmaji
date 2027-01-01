// The Cameroon pilot, live: the 16 real water points scored from public data by lib/live.js and kept fresh.
// Builds the same shapes the dashboard, alerts page and landing page read, plus the full live record.
// The last good snapshot is saved to disk, so a restart without internet still shows real (dated) data.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { verdict } from './assess.js';

const LEVELS = ['unsafe', 'boil', 'caution', 'safe'];
const settlementOf = (pop) => (pop == null ? null : pop >= 100000 ? 'urban' : 'rural');

/**
 * Which public Field Kit tests may change an official verdict. Anyone can send one, so an unreviewed test can
 * only make the verdict stricter (it found germs or a poison); only a reviewed one can make it better.
 */
export const trusted = (tests) => tests.filter((r) => r.status !== 'rejected' && (r.status === 'verified' || ['boil', 'unsafe'].includes(verdict(r.readings).level)));

export function createPilot({ engine, sitesPath, dataDir, readings, modelInfo = null, refreshMs = 3 * 3600e3, retryMs = 20 * 60e3, log = console, shared = null }) {
  const meta = JSON.parse(readFileSync(sitesPath, 'utf8'));
  const snapPath = join(dataDir, 'live-snapshot.json');
  let snap = null;
  try { snap = existsSync(snapPath) ? JSON.parse(readFileSync(snapPath, 'utf8')) : null; } catch (e) { log.warn?.(`live snapshot not readable (${e.message}); it will be rebuilt`); }
  const fieldTests = async (id) => (readings ? trusted(await readings.list({ where: { site_id: id }, limit: 50 })) : []);
  async function save() {
    if (shared) { await shared.set('pilot', snap).catch((e) => log.warn?.(`snapshot not shared: ${e.message}`)); return; }
    try { mkdirSync(dataDir, { recursive: true }); writeFileSync(snapPath, JSON.stringify(snap)); } catch { /* read-only disk is fine */ }
  }
  /** Take the newest snapshot another process saved (web instances follow the worker). */
  async function pull() { const s = await shared?.get('pilot'); if (s && (!snap || s.as_of > snap.as_of || (s.rescored_at || '') > (snap.rescored_at || ''))) snap = s; return !!snap; }
  let running = null, timer = null, retryTimer = null;

  async function population(city) {
    try { const r = (await engine.search(city)).filter((x) => x.country_code === 'CM' && x.population); return r.length ? Math.max(...r.map((x) => x.population)) : null; } catch { return null; }
  }

  function toSite(m, a, pop) {
    const sc = a.score, sig = a.signals, ft = sig.field_test, rv = sig.river;
    const sf = m.allocation_scenario && rv && rv.forecast_7d ? { lead_days: 7, band: 'P25–P75', p10: rv.forecast_7d.p25, p50: rv.forecast_7d.median, p90: rv.forecast_7d.p75,
      doe: rv.low_flow, dcr: rv.crisis_flow, mean_flow: rv.normal, allocation: { actors: m.allocation_scenario } } : null;
    return { ...m, allocation_scenario: undefined, population_served: pop, population_source: pop ? 'city population (GeoNames)' : null,
      sanitation_coverage: a.inputs.sanitation,
      latest: { date: a.as_of.slice(0, 10), field_test: ft?.readings || null, field_wqi: ft?.wqi || null,
        satellite_chemistry: a.chemistry ? { alkalinity_mg_l: a.chemistry.alkalinity_mg_l, conductivity_us_cm: a.chemistry.conductivity_us_cm, phosphorus_ug_l: a.chemistry.phosphorus_ug_l } : null,
        satellite_wqi: a.chemistry?.wqi || null, rain_7d_mm: sig.rain_7d_mm, rain_norm_7d_mm: sig.rain_norm_7d_mm, outbreak_cases_14d: null,
        anomaly: { is_anomaly: a.inputs.anomaly ? 1 : 0, driver: rv?.high_now || rv?.flood_ahead ? 'river_discharge' : sig.floods_nearby.length ? 'flood_alert' : null } },
      score: sc, forecast: a.forecast, history: a.history, readings: [], chemistry_monthly: a.chemistry_monthly, streamflow: sf, live: a };
  }

  async function refresh() {
    if (running) return running;
    running = (async () => {
      const t0 = Date.now(), out = [];
      for (const m of meta.sites) {   // sequential: polite to the free public APIs
        try {
          const tests = await fieldTests(m.id);
          const pop = await population(m.city);
          const a = await engine.assess(m.lat, m.lon, { fieldTests: tests, name: m.name, sourceType: m.source_type, settlement: settlementOf(pop), iso3: meta.iso3 });
          out.push(toSite(m, a, pop));
        } catch (e) {
          const old = snap?.sites.find((s) => s.id === m.id);
          if (old) out.push(old); log.warn?.(`live refresh failed for ${m.id}: ${e.message}`);
        }
      }
      if (!out.length) throw new Error('No live data yet');
      snap = { as_of: new Date().toISOString(), took_ms: Date.now() - t0, sites: out };
      await save();
      return snap;
    })().finally(() => { running = null; });
    return running;
  }

  /** Re-score one site now (after a Field Kit test, so the verdict reflects it immediately). */
  async function rescore(id) {
    const m = meta.sites.find((s) => s.id === id); if (!m || !snap) return;
    try {
      const i = snap.sites.findIndex((s) => s.id === id), old = snap.sites[i];
      const a = await engine.assess(m.lat, m.lon, { fieldTests: await fieldTests(id), name: m.name, sourceType: m.source_type, settlement: settlementOf(old?.population_served), iso3: meta.iso3 });
      if (shared) await pull().catch(() => false);
      const now = snap.sites.findIndex((s) => s.id === id);   // the list may have been refreshed while we waited
      if (now >= 0) { snap.sites[now] = toSite(m, a, old?.population_served ?? null); snap.rescored_at = new Date().toISOString(); await save(); }
    } catch { /* keep the previous score */ }
  }

  // Free public APIs sometimes say "too many requests" (HTTP 429). Sites that missed a source are
  // re-checked on their own after a pause, up to three times, instead of waiting for the next refresh.
  const incomplete = () => (snap?.sites || []).filter((s) => (s.live?.sources || []).some((x) => !x.ok && x.id !== 'gdacs')).map((s) => s.id);
  function retryLater(left = 3) {
    clearTimeout(retryTimer);
    if (!left || !incomplete().length) return;
    retryTimer = setTimeout(async () => {
      for (const id of incomplete()) await rescore(id);
      retryLater(left - 1);
    }, retryMs);
    retryTimer.unref?.();
  }
  async function ready() { if (snap) return snap; if (shared && await pull().catch(() => false)) return snap; return refresh(); }
  const cycle = () => refresh().then(() => retryLater(), (e) => log.warn?.(`live pilot: ${e.message}`));
  function start() {
    // a recent snapshot on disk (from before a restart) is served as is; the next refresh comes when it is due
    const age = snap?.as_of ? Date.now() - Date.parse(snap.as_of) : Infinity;
    const first = age < refreshMs ? refreshMs - age : 0;
    if (first) retryLater(); else cycle();
    timer = setTimeout(() => { cycle(); timer = setInterval(cycle, refreshMs); timer.unref?.(); }, first || refreshMs);
    timer.unref?.();
  }
  function stop() { clearInterval(timer); clearTimeout(timer); clearTimeout(retryTimer); }

  function summary() {
    const s = snap.sites, levels = Object.fromEntries(LEVELS.map((l) => [l, s.filter((x) => x.score.level === l).length]));
    const fresh = s.flatMap((x) => x.live.sources);
    return { as_of: snap.as_of, country: meta.country, live: true,
      disclaimer: 'Live public data: ERA5 and GFS (Open-Meteo), GloFAS river flow, World Bank, WHO. Chemistry is a model estimate; field tests come only from Field Kit submissions. Decision support only.',
      summary: { sites: s.length, population_covered: s.reduce((a, x) => a + (x.population_served || 0), 0), levels, alerts: alerts('en').length,
        regions: [...new Set(s.map((x) => x.region))].sort() },
      sources: { calls: fresh.length, ok: fresh.filter((x) => x.ok).length },
      model: { water_quality: modelInfo } };
  }

  function alerts(lang = 'en') {
    return snap.sites.filter((x) => x.score.level === 'boil' || x.score.level === 'unsafe' || x.latest.anomaly.is_anomaly)
      .sort((a, b) => a.score.score - b.score.score)
      .map((x) => ({ site_id: x.id, site: x.name, city: x.city, region: x.region, level: x.score.level, score: x.score.score, issued: snap.as_of.slice(0, 10),
        drivers: x.score.drivers, anomaly: !!x.latest.anomaly.is_anomaly, advice: x.score.advice[lang] || x.score.advice.en }));
  }

  return { refresh, rescore, ready, pull, start, stop, summary, alerts, get sites() { return snap?.sites || []; }, has: (id) => meta.sites.some((s) => s.id === id) };
}
