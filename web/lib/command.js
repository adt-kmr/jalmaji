// JalMaji Command: the agentic drone swarm behind the administrator view (/command).
//
// The DRONES ARE SIMULATED: there is no hardware yet. What the agents decide from is real and live:
// the pilot sites' Safety Scores, model credibility and forecasts (lib/pilot.js), wind, gusts, rain and
// visibility from Open-Meteo, terrain from the Copernicus DEM (Open-Meteo elevation API), and the river
// network from OpenStreetMap. Sensor readings are generated from those live inputs plus realistic sensor
// noise, are always labelled simulated, and are never written into the real Field Kit records.
//
// Five agents, each a small set of explicit rules (deterministic, so a demo can be repeated and audited):
//   watch     - ranks water points by risk, people exposed, model uncertainty and how stale the last test is
//   planner   - checks flying weather and range, assigns drones, adds a scout or a radio relay when needed
//   fleet     - (browser) flies the drones: take-off, cruise, battery, link, return, charge
//   analyst   - (here, "on board") turns a sonde dip into a field WQI and re-scores the site
//   response  - drafts advisories and chlorine deliveries; anything high-impact waits for a human
import { km } from './geo.js';
import { safetyScore } from './risk.js';
import { verdict } from './assess.js';

const H = 3600e3, D = 24 * H, MIN = 60e3;
const r1 = (x) => Math.round(x * 10) / 10;
const clip = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// Drone hubs at real airfields next to the district health offices.
export const HUBS = [
  { id: 'DLA', name: 'Douala', lat: 4.006, lon: 9.719, fleet: ['scout', 'sampler', 'sampler', 'courier'] },
  { id: 'KRI', name: 'Kribi', lat: 2.874, lon: 9.977, fleet: ['sampler', 'courier'] },
  { id: 'YAO', name: 'Yaoundé', lat: 3.722, lon: 11.553, fleet: ['scout', 'sampler', 'sampler', 'courier', 'relay'] },
  { id: 'BAF', name: 'Bafoussam', lat: 5.537, lon: 10.354, fleet: ['sampler', 'sampler', 'courier'] },
  { id: 'BER', name: 'Bertoua', lat: 4.536, lon: 13.726, fleet: ['sampler', 'courier', 'relay'] },
  { id: 'NGA', name: 'Ngaoundéré', lat: 7.357, lon: 13.559, fleet: ['scout', 'sampler', 'relay'] },
  { id: 'GAR', name: 'Garoua', lat: 9.336, lon: 13.37, fleet: ['scout', 'sampler', 'sampler', 'courier', 'relay'] },
  { id: 'MAR', name: 'Maroua', lat: 10.451, lon: 14.257, fleet: ['scout', 'sampler', 'courier'] },
];
// Places a forward pad can be opened (by a person approving it), with the drones a truck would bring.
export const PADS = { KOU: { id: 'KOU', name: 'Kousséri', lat: 12.2, lon: 14.9, fleet: ['sampler', 'sampler', 'relay', 'courier'], forward: true } };

// Specifications of the kind of hybrid VTOL drones that exist today (planning values, not a product).
export const TYPES = {
  scout: { cruise_ms: 28, radius_km: 120, battery_wh: 900, wh_per_km: 5.5, payload: { en: 'multispectral and thermal camera', fr: 'caméra multispectrale et thermique' } },
  sampler: { cruise_ms: 22, radius_km: 90, battery_wh: 1300, wh_per_km: 9, payload: { en: 'winch sonde (pH, turbidity, conductivity, temperature, oxygen, fluorescence) and 4 sterile bottles', fr: 'sonde sur treuil (pH, turbidité, conductivité, température, oxygène, fluorescence) et 4 flacons stériles' } },
  courier: { cruise_ms: 20, radius_km: 70, battery_wh: 1100, wh_per_km: 11, payload: { en: '2 kg: chlorine tablets and test kits', fr: '2 kg : comprimés de chlore et kits de test' } },
  relay: { cruise_ms: 18, radius_km: 110, battery_wh: 1600, wh_per_km: 6, payload: { en: 'radio mesh relay', fr: 'relais radio maillé' } },
};
export const LIMITS = { gust_ms: 12, gust_caution_ms: 9, rain_mm: 1.5, visibility_m: 1500, link_km: 40 };
const CODE = { DLA: 'DLA', KRI: 'KRI', YAO: 'YAO', BAF: 'BAF', BER: 'BER', NGA: 'NGA', GAR: 'GAR', MAR: 'MAR', KOU: 'KOU' };
const LETTER = { scout: 'S', sampler: 'W', courier: 'C', relay: 'R' };

export function fleetOf(hubs) {
  const out = [];
  for (const h of hubs) {
    const n = {};
    for (const type of h.fleet) { n[type] = (n[type] || 0) + 1; out.push({ id: `${CODE[h.id] || h.id}-${LETTER[type]}${n[type]}`, type, hub: h.id, ...TYPES[type], battery: 100 }); }
  }
  return out;
}

// deterministic noise: the same site on the same day gives the same simulated dip
function rng(seed) {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

const L = (en, fr) => ({ en, fr });
const LVL_FR = { safe: 'sûr', caution: 'prudence', boil: 'à bouillir', unsafe: 'dangereux' };

export function createCommand({ pilot, getJSON, now = () => new Date() }) {
  // ---------------------------------------------------------------- live inputs
  const allHubs = (pads = []) => [...HUBS, ...pads.map((p) => PADS[p]).filter(Boolean)];

  async function weather(points) {   // one request for every hub and site: wind, gusts, rain, visibility now + next 6 h
    const lat = points.map((p) => p.lat.toFixed(3)).join(','), lon = points.map((p) => p.lon.toFixed(3)).join(',');
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation,weather_code,visibility,cloud_cover&hourly=wind_gusts_10m,precipitation_probability&forecast_hours=6&wind_speed_unit=ms&timezone=GMT`, { ttl: 30 * MIN });
    const arr = Array.isArray(j) ? j : [j];
    return Object.fromEntries(points.map((p, i) => {
      const c = arr[i]?.current || {}, h = arr[i]?.hourly || {};
      const w = { time: c.time, temp_c: c.temperature_2m, wind_ms: c.wind_speed_10m, gust_ms: c.wind_gusts_10m, rain_mm: c.precipitation, code: c.weather_code, visibility_m: c.visibility, cloud: c.cloud_cover,
        gust_6h_ms: h.wind_gusts_10m ? Math.max(...h.wind_gusts_10m.filter((x) => x != null)) : null, rain_prob_6h: h.precipitation_probability ? Math.max(...h.precipitation_probability.filter((x) => x != null)) : null };
      return [p.key, { ...w, ...flyable(w) }];
    }));
  }

  function flyable(w) {
    if (w.gust_ms == null) return { go: true, caution: true, why: L('no weather data: fly with caution', 'pas de données météo : vol prudent') };
    if (w.code >= 95) return { go: false, why: L('thunderstorm', 'orage') };
    if (w.gust_ms > LIMITS.gust_ms) return { go: false, why: L(`gusts ${r1(w.gust_ms)} m/s (limit ${LIMITS.gust_ms})`, `rafales ${r1(w.gust_ms)} m/s (limite ${LIMITS.gust_ms})`) };
    if (w.rain_mm > LIMITS.rain_mm) return { go: false, why: L(`rain ${r1(w.rain_mm)} mm/h`, `pluie ${r1(w.rain_mm)} mm/h`) };
    if (w.visibility_m != null && w.visibility_m < LIMITS.visibility_m) return { go: false, why: L(`visibility ${Math.round(w.visibility_m)} m (dust haze)`, `visibilité ${Math.round(w.visibility_m)} m (brume sèche)`) };
    if (w.gust_ms > LIMITS.gust_caution_ms || (w.gust_6h_ms ?? 0) > LIMITS.gust_ms) return { go: true, caution: true, why: L(`gusts up to ${r1(Math.max(w.gust_ms, w.gust_6h_ms ?? 0))} m/s in the next 6 h: short window`, `rafales jusqu'à ${r1(Math.max(w.gust_ms, w.gust_6h_ms ?? 0))} m/s dans les 6 h : fenêtre courte`) };
    return { go: true, caution: false, why: L(`gusts ${r1(w.gust_ms)} m/s, visibility ${w.visibility_m != null ? Math.round(w.visibility_m / 1000) + ' km' : 'n/a'}`, `rafales ${r1(w.gust_ms)} m/s, visibilité ${w.visibility_m != null ? Math.round(w.visibility_m / 1000) + ' km' : 'n/d'}`) };
  }

  let terrainP = null;
  async function terrain() {   // elevation every 0.5° over the pilot area (Copernicus DEM via Open-Meteo), kept on disk for a year
    terrainP ||= (async () => {
      const lat0 = 1.5, lat1 = 13.5, lon0 = 8.0, lon1 = 16.5, step = 0.5;
      const rows = Math.round((lat1 - lat0) / step) + 1, cols = Math.round((lon1 - lon0) / step) + 1, pts = [];
      for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) pts.push([r1(lat1 - i * step), r1(lon0 + j * step)]);
      const elev = [];
      for (let k = 0; k < pts.length; k += 100) {   // the API takes 100 points per call; asked one after the other
        const c = pts.slice(k, k + 100);
        const j = await getJSON(`https://api.open-meteo.com/v1/elevation?latitude=${c.map((p) => p[0]).join(',')}&longitude=${c.map((p) => p[1]).join(',')}`, { ttl: 365 * D });
        elev.push(...j.elevation);
      }
      return { lat0, lat1, lon0, lon1, step, rows, cols, elevation: elev.map((e) => Math.max(0, Math.round(e))), source: 'Copernicus DEM GLO-90 via Open-Meteo elevation API' };
    })().catch((e) => { terrainP = null; throw e; });
    return terrainP;
  }

  let riversP = null;
  async function rivers() {   // the main rivers of Cameroon from OpenStreetMap, thinned to ~1.5 km between points
    riversP ||= (async () => {
      const names = 'Sanaga|Wouri|Nyong|Bénoué|Benue|Logone|Chari|Mbam|Lom|Ntem|Faro|Vina|Dja|Noun|Mungo|Kadéï|Sangha|Boumba|Djérem';
      const qry = `[out:json][timeout:90];way["waterway"="river"]["name"~"${names}"](1.6,8.4,13.2,16.4);out geom qt;`;
      let last;
      for (const host of ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
        try {
          const j = await getJSON(host, { method: 'POST', body: `data=${encodeURIComponent(qry)}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, ttl: 365 * D, timeoutMs: 95000 });
          if (!j.elements) throw new Error('Overpass returned no elements');
          const lines = [];
          for (const e of j.elements) {
            const g = e.geometry || []; if (g.length < 2) continue;
            const pts = [[g[0].lon, g[0].lat]];
            for (const p of g.slice(1)) { const q = pts.at(-1); if (Math.hypot(p.lon - q[0], p.lat - q[1]) > 0.014) pts.push([+p.lon.toFixed(3), +p.lat.toFixed(3)]); }
            const z = g.at(-1); pts.push([+z.lon.toFixed(3), +z.lat.toFixed(3)]);
            lines.push({ name: e.tags.name.replace(/ River$/, '').replace(/^Le /, '').replace(/ شاري$/, ''), pts });
          }
          return { lines, source: '© OpenStreetMap contributors (ODbL)' };
        } catch (e) { last = e; }
      }
      throw last;
    })().catch((e) => { riversP = null; throw e; });
    return riversP;
  }

  // ---------------------------------------------------------------- WATCH agent
  function watch() {
    const sites = pilot.sites;
    const ranked = sites.map((s) => {
      const live = s.live || {}, inp = live.inputs || {}, cred = live.chemistry?.credibility;
      const risk = clip((100 - s.score.score) / 100 * 1.6);
      const people = clip(Math.log10((s.population_served || 1000) + 10) / 6.5);
      const uncertainty = clip(1 - (cred?.support ?? 0.5));
      const ft = live.signals?.field_test;
      const stale = ft ? clip(ft.days_ago / 30) : 1;
      const rainRatio = inp.rain7d != null ? inp.rain7d / Math.max(inp.rainNorm7d || 20, 5) : null;
      const worsening = (s.forecast || []).slice(0, 7).some((f) => f.p10 < s.score.score - 8);
      const value = 0.4 * risk + 0.2 * uncertainty + 0.15 * people + 0.15 * stale + (inp.anomaly ? 0.08 : 0) + ((inp.outbreakSignal ?? 0) > 0.5 ? 0.08 : 0) + (worsening ? 0.05 : 0);
      const why = [];
      why.push(L(`Safety Score ${Math.round(s.score.score)} (${s.score.level})`, `Score de sécurité ${Math.round(s.score.score)} (${LVL_FR[s.score.level]})`));
      if (!ft) why.push(L('never tested on the ground', 'jamais testé sur le terrain')); else if (ft.days_ago > 30) why.push(L(`last field test ${ft.days_ago} days ago`, `dernier test il y a ${ft.days_ago} jours`));
      if (uncertainty > 0.35) why.push(L(`model support only ${Math.round((1 - uncertainty) * 100)}%: a drone dip is worth most here`, `fiabilité du modèle ${Math.round((1 - uncertainty) * 100)} % seulement : un prélèvement vaut le plus ici`));
      if (inp.anomaly) why.push(L('river flow is unusual right now (GloFAS)', 'débit de rivière inhabituel en ce moment (GloFAS)'));
      if ((inp.outbreakSignal ?? 0) > 0.5) why.push(L('WHO is reporting a water-borne outbreak in Cameroon', "l'OMS signale une épidémie d'origine hydrique au Cameroun"));
      if (rainRatio != null && rainRatio > 1.5) why.push(L(`rain ${r1(rainRatio)}× the normal for this week`, `pluie ${r1(rainRatio)}× la normale de la semaine`));
      if (worsening) why.push(L('the 16-day forecast gets worse', 'la prévision à 16 jours se dégrade'));
      why.push(L(`${(s.population_served || 0).toLocaleString('en-GB')} people`, `${(s.population_served || 0).toLocaleString('fr-FR')} personnes`));
      return { site: s, value: r1(value * 100), why, rainRatio, uncertainty, stale };
    }).sort((a, b) => b.value - a.value);
    return ranked;
  }

  // ---------------------------------------------------------------- PLANNER agent
