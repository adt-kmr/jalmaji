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
  async function plan({ pads = [], max = 9 } = {}) {
    const hubs = allHubs(pads), fleet = fleetOf(hubs), ranked = watch();
    const t = now();
    const log = [];
    const say = (agent, kind, msg) => log.push({ agent, kind, ...msg });
    say('watch', 'info', L(`Reviewed ${ranked.length} water points from the live pilot data (updated ${pilot.summary().as_of?.slice(11, 16) || '–'} UTC).`,
      `${ranked.length} points d'eau examinés à partir des données en direct (mises à jour à ${pilot.summary().as_of?.slice(11, 16) || '–'} UTC).`));
    const picked = ranked.slice(0, max);
    for (const r of picked.slice(0, 3)) say('watch', 'flag', L(`${r.site.name}: priority ${r.value}. ${r.why.slice(0, 3).map((w) => w.en).join('; ')}.`, `${r.site.name} : priorité ${r.value}. ${r.why.slice(0, 3).map((w) => w.fr).join(' ; ')}.`));
    if (picked.length > 3) say('watch', 'info', L(`${picked.length - 3} more points added to the queue.`, `${picked.length - 3} autres points ajoutés à la file.`));

    let wx = {}, wxOk = true;
    try { wx = await weather([...hubs.map((h) => ({ key: `hub:${h.id}`, lat: h.lat, lon: h.lon })), ...picked.map((r) => ({ key: `site:${r.site.id}`, lat: r.site.lat, lon: r.site.lon }))]); }
    catch { wxOk = false; say('planner', 'warn', L('Weather service did not answer: every flight is marked "caution".', 'Le service météo ne répond pas : chaque vol est marqué « prudence ».')); }
    if (wxOk) {
      const noGo = hubs.filter((h) => wx[`hub:${h.id}`] && !wx[`hub:${h.id}`].go);
      say('planner', 'info', L(`Checked live flying weather at ${hubs.length} hubs and ${picked.length} sites (Open-Meteo). ${noGo.length ? `No-fly at ${noGo.map((h) => `${h.name} (${wx[`hub:${h.id}`].why.en})`).join(', ')}.` : 'All hubs can fly.'}`,
        `Météo de vol vérifiée en direct sur ${hubs.length} bases et ${picked.length} sites (Open-Meteo). ${noGo.length ? `Interdiction de vol à ${noGo.map((h) => `${h.name} (${wx[`hub:${h.id}`].why.fr})`).join(', ')}.` : 'Toutes les bases peuvent voler.'}`));
    }

    const busy = new Set(), missions = [], proposals = [];
    const free = (hub, type) => fleet.find((d) => d.hub === hub.id && d.type === type && !busy.has(d.id));
    const nearestWith = (pt, type, maxKm) => hubs.map((h) => ({ h, d: km(h.lat, h.lon, pt.lat, pt.lon) })).filter((x) => x.d <= maxKm && free(x.h, type)).sort((a, b) => a.d - b.d)[0];
    let n = 0;
    for (const r of picked) {
      const s = r.site, id = `M-${String(++n).padStart(2, '0')}`;
      const base = { id, site_id: s.id, site: { id: s.id, name: s.name, city: s.city, lat: s.lat, lon: s.lon, source_type: s.source_type, population: s.population_served, score: s.score.score, level: s.score.level, satellite_wqi: s.live?.chemistry?.wqi?.score ?? null },
        priority: r.value, reasons: r.why };
      const any = hubs.map((h) => ({ h, d: km(h.lat, h.lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d)[0];
      const pick = nearestWith(s, 'sampler', TYPES.sampler.radius_km);
      if (!pick) {
        if (any.d > TYPES.sampler.radius_km) {
          const pad = Object.values(PADS).find((p) => !pads.includes(p.id) && km(p.lat, p.lon, s.lat, s.lon) <= TYPES.sampler.radius_km);
          missions.push({ ...base, status: 'out_of_range', hub: any.h.id, dist_km: r1(any.d), hold: L(`${Math.round(any.d)} km from ${any.h.name}: beyond the ${TYPES.sampler.radius_km} km safe radius of a sampler`, `à ${Math.round(any.d)} km de ${any.h.name} : au-delà du rayon sûr de ${TYPES.sampler.radius_km} km d'un préleveur`) });
          if (pad && !proposals.some((p) => p.pad === pad.id)) proposals.push({ id: `P-${pad.id}`, kind: 'forward_pad', pad: pad.id, at: { lat: pad.lat, lon: pad.lon, name: pad.name }, fleet: pad.fleet,
            covers: picked.filter((x) => km(pad.lat, pad.lon, x.site.lat, x.site.lon) <= TYPES.sampler.radius_km).map((x) => x.site.id) });
          say('planner', 'warn', L(`${s.name} is ${Math.round(any.d)} km from the nearest hub (${any.h.name}). A sampler cannot get there and back safely.${pad ? ` Proposing a forward pad at ${pad.name}.` : ' A field team is needed.'}`,
            `${s.name} est à ${Math.round(any.d)} km de la base la plus proche (${any.h.name}). Un préleveur ne peut pas faire l'aller-retour en sécurité.${pad ? ` Proposition : une base avancée à ${pad.name}.` : ' Une équipe de terrain est nécessaire.'}`));
        } else {
          missions.push({ ...base, status: 'queued', hub: any.h.id, dist_km: r1(any.d), hold: L('all samplers in range are busy: queued for the next sortie', 'tous les préleveurs à portée sont occupés : en attente de la prochaine sortie') });
        }
        continue;
      }
      const hub = pick.h, d = pick.d, sampler = free(hub, 'sampler');
      const wHub = wx[`hub:${hub.id}`], wSite = wx[`site:${s.id}`];
      if (wxOk && ((wHub && !wHub.go) || (wSite && !wSite.go))) {
        const w = wHub && !wHub.go ? wHub : wSite;
        missions.push({ ...base, status: 'hold', hub: hub.id, dist_km: r1(d), weather: { hub: wHub, site: wSite }, hold: L(`no-fly: ${w.why.en}`, `vol interdit : ${w.why.fr}`) });
        say('planner', 'warn', L(`${s.name}: held on the ground, ${w.why.en}. Will retry when the weather clears.`, `${s.name} : maintenu au sol, ${w.why.fr}. Nouvel essai quand la météo s'améliore.`));
        continue;
      }
      busy.add(sampler.id);
      // a scout goes first when the picture is unclear: open water after rain, unusual flow, or a weak model
      let scout = null;
      const surface = ['river', 'lake', 'reservoir'].includes(s.source_type);
      const needScout = surface && (r.uncertainty > 0.35 || s.live?.inputs?.anomaly || (r.rainRatio ?? 0) > 1.3);
      if (needScout) { const sp = nearestWith(s, 'scout', TYPES.scout.radius_km); if (sp) { scout = free(sp.h, 'scout'); busy.add(scout.id); } }
      // beyond radio range the flight needs a relay, or flies on its own and uploads on return
      let relay = null, link = 'direct';
      if (d > LIMITS.link_km) {
        const rp = nearestWith({ lat: (hub.lat + s.lat) / 2, lon: (hub.lon + s.lon) / 2 }, 'relay', TYPES.relay.radius_km);
        if (rp) { relay = free(rp.h, 'relay'); busy.add(relay.id); link = 'relay'; } else link = 'store_forward';
      }
      const energy = Math.round(2 * d * TYPES.sampler.wh_per_km + 180);   // there and back + 3 min hover with the winch
      const eta = Math.round((d * 1000) / TYPES.sampler.cruise_ms / 60);
      missions.push({ ...base, status: 'go', hub: hub.id, dist_km: r1(d), eta_min: eta, energy_wh: energy, battery_use: Math.round((energy / TYPES.sampler.battery_wh) * 100),
        drones: { sampler: sampler.id, scout: scout?.id || null, relay: relay?.id || null }, link, weather: { hub: wHub || null, site: wSite || null }, caution: !!(wHub?.caution || wSite?.caution),
        survey: needScout ? survey(s, r) : null });
      say('planner', 'decision', L(`${id} ${s.name}: ${sampler.id} from ${hub.name}, ${Math.round(d)} km, about ${eta} min out, ${Math.round((energy / TYPES.sampler.battery_wh) * 100)}% battery.${scout ? ` ${scout.id} scouts first.` : ''}${relay ? ` ${relay.id} holds the radio link.` : link === 'store_forward' ? ' Out of radio range: the drone flies on its own and uploads on return.' : ''}${wHub?.caution || wSite?.caution ? ` Caution: ${(wHub?.caution ? wHub : wSite).why.en}.` : ''}`,
        `${id} ${s.name} : ${sampler.id} depuis ${hub.name}, ${Math.round(d)} km, environ ${eta} min, ${Math.round((energy / TYPES.sampler.battery_wh) * 100)} % de batterie.${scout ? ` ${scout.id} part en éclaireur.` : ''}${relay ? ` ${relay.id} assure la liaison radio.` : link === 'store_forward' ? ' Hors de portée radio : le drone vole seul et transmet au retour.' : ''}${wHub?.caution || wSite?.caution ? ` Prudence : ${(wHub?.caution ? wHub : wSite).why.fr}.` : ''}`));
    }
    const go = missions.filter((m) => m.status === 'go');
    say('planner', 'info', L(`Plan ready: ${go.length} flights, ${go.reduce((s, m) => s + (m.drones.scout ? 1 : 0), 0)} scouts, ${go.reduce((s, m) => s + (m.drones.relay ? 1 : 0), 0)} relays; ${missions.length - go.length} points waiting.`,
      `Plan prêt : ${go.length} vols, ${go.reduce((s, m) => s + (m.drones.scout ? 1 : 0), 0)} éclaireurs, ${go.reduce((s, m) => s + (m.drones.relay ? 1 : 0), 0)} relais ; ${missions.length - go.length} points en attente.`));
    return { as_of: t.toISOString(), data_as_of: pilot.summary().as_of, simulated: true, hubs, fleet, types: TYPES, limits: LIMITS, missions, proposals, log,
      weather: wxOk ? Object.fromEntries(Object.entries(wx).filter(([k]) => k.startsWith('hub:')).map(([k, v]) => [k.slice(4), v])) : null };
  }

  // what a scout's camera would report, from the live drivers (rain, flow, nutrients predicted by the model)
  function survey(s, r) {
    const chem = s.live?.chemistry || {}, rr = r.rainRatio ?? 1;
    const plume = clip(0.25 + 0.35 * clip(rr - 0.8, 0, 2) / 2 + (s.live?.inputs?.anomaly ? 0.3 : 0));
    const algae = clip(((chem.phosphorus_ug_l ?? 30) - 20) / 200);
    return { turbidity_plume: r1(plume * 100), algae_index: r1(algae * 100), offset_m: Math.round(40 + plume * 160),
      note: L(`Turbid plume over ~${Math.round(plume * 100)}% of the reach; sample ${Math.round(40 + plume * 160)} m upstream of the outflow.`, `Panache turbide sur ~${Math.round(plume * 100)} % du tronçon ; prélever ${Math.round(40 + plume * 160)} m en amont du rejet.`) };
  }

  // ---------------------------------------------------------------- ANALYST agent (on board)
  async function sample(siteId, droneId = null) {
    const s = pilot.sites.find((x) => x.id === siteId);
    if (!s) throw Object.assign(new Error('Unknown site'), { status: 404 });
    const live = s.live || {}, inp = live.inputs || {}, chem = live.chemistry || {};
    const day = now().toISOString().slice(0, 10), r = rng(`${siteId}|${day}`);
    let air = null;
    try { air = (await weather([{ key: 's', lat: s.lat, lon: s.lon }])).s?.temp_c ?? null; } catch { /* use the archive mean below */ }
    const surface = ['river', 'lake', 'reservoir'].includes(s.source_type);
    const rainRatio = inp.rain7d != null ? inp.rain7d / Math.max(inp.rainNorm7d || 20, 5) : 1;
    const baseTurb = { river: 14, lake: 9, reservoir: 6, spring: 2, well: 1.5, tap: 0.6 }[s.source_type] ?? 8;
    const turbidity = baseTurb * Math.pow(clip(rainRatio, 0.5, 4), 0.6) * (inp.anomaly ? 1.8 : 1) * Math.exp(0.25 * gauss(r));
    const water = (air ?? 27) * 0.8 + 3 + 0.4 * gauss(r);
    const doSat = 14.62 - 0.3898 * water + 0.006969 * water ** 2;
    const microbial = live.score?.components?.microbial ?? s.score.components?.microbial ?? 0.5;
    const positive = r() < clip(0.15 + 0.75 * microbial);
    const ecoli = positive ? Math.max(1, Math.round(Math.exp(Math.log(6) + 3.2 * microbial + 0.8 * gauss(r)))) : 0;
    const readings = {
      ph: r1(clip(6.5 + 0.7 * Math.tanh((chem.alkalinity_mg_l ?? 60) / 150) + 0.18 * gauss(r), 5.5, 9)),
      turbidity_ntu: r1(clip(turbidity, 0.2, 900)),
      conductivity_us_cm: Math.round(clip((chem.conductivity_us_cm ?? 150) * Math.exp(0.15 * gauss(r)), 10, 5000)),
      water_temp_c: r1(water),
      dissolved_oxygen_mg_l: r1(clip(doSat * (0.93 - 0.18 * clip(((chem.phosphorus_ug_l ?? 40) - 20) / 300) - 0.1 * microbial) + 0.2 * gauss(r), 1, 14)),
      nitrate_mg_l: r1(clip(1.2 + 6 * microbial * r() + 0.5 * gauss(r), 0.1, 60)),
      ecoli_cfu_100ml: ecoli,
    };
    const tlf = r1(clip(0.6 + 1.4 * Math.log10(ecoli + 1) + 0.3 * gauss(r), 0.2, 20));   // tryptophan-like fluorescence, ppb (real-time faecal proxy)
    const field = verdict(readings);
    const after = safetyScore({ ...inp, wqi: field.wqi.score, ecoli, daysSinceTest: 0 });
    // like for like: conductivity is measured by the sonde and predicted by the satellite chemistry model
    const satC = chem.conductivity_us_cm ?? null, droneC = readings.conductivity_us_cm;
    const diffPct = satC ? Math.round((droneC / satC - 1) * 100) : null;
    const agrees = satC ? Math.abs(Math.log(droneC / satC)) < 0.3 : null;
    const explain = [
      L(`Sonde dip at ${s.name}: pH ${readings.ph}, turbidity ${readings.turbidity_ntu} NTU, conductivity ${readings.conductivity_us_cm} µS/cm, ${readings.water_temp_c} °C, oxygen ${readings.dissolved_oxygen_mg_l} mg/L.`,
        `Prélèvement à ${s.name} : pH ${readings.ph}, turbidité ${readings.turbidity_ntu} NTU, conductivité ${readings.conductivity_us_cm} µS/cm, ${readings.water_temp_c} °C, oxygène ${readings.dissolved_oxygen_mg_l} mg/L.`),
      ecoli ? L(`Fluorescence ${tlf} ppb and the rapid assay find E. coli (${ecoli} CFU/100 mL). Bottles sealed for lab confirmation.`, `Fluorescence ${tlf} ppb et test rapide : E. coli détecté (${ecoli} UFC/100 mL). Flacons scellés pour confirmation au laboratoire.`)
        : L(`Fluorescence ${tlf} ppb, rapid assay negative for E. coli. Bottles sealed for lab confirmation.`, `Fluorescence ${tlf} ppb, test rapide négatif pour E. coli. Flacons scellés pour confirmation au laboratoire.`),
      diffPct == null ? L('No satellite chemistry estimate for this site today: the reading becomes its first reference.', "Pas d'estimation chimique satellite aujourd'hui pour ce site : la mesure devient sa première référence.")
        : agrees ? L(`Conductivity ${droneC} µS/cm vs ${Math.round(satC)} predicted by the satellite model (${diffPct > 0 ? '+' : ''}${diffPct}%): they agree. Reading queued for model retraining.`, `Conductivité ${droneC} µS/cm contre ${Math.round(satC)} prévue par le modèle satellite (${diffPct > 0 ? '+' : ''}${diffPct} %) : concordants. Mesure mise en file pour réentraîner le modèle.`)
          : L(`Conductivity ${droneC} µS/cm vs ${Math.round(satC)} predicted by the satellite model (${diffPct > 0 ? '+' : ''}${diffPct}%): they disagree. The drone reading wins; flagged for model review.`, `Conductivité ${droneC} µS/cm contre ${Math.round(satC)} prévue par le modèle satellite (${diffPct > 0 ? '+' : ''}${diffPct} %) : écart. La mesure du drone l'emporte ; signalé pour révision du modèle.`),
      L(`Safety Score ${Math.round(s.score.score)} → ${Math.round(after.score)} (${after.level}).`, `Score de sécurité ${Math.round(s.score.score)} → ${Math.round(after.score)} (${LVL_FR[after.level]}).`),
    ];
    return { simulated: true, site_id: siteId, drone_id: droneId, taken_at: now().toISOString(), surface, readings, tlf_ppb: tlf, air_temp_c: air,
      field: { level: field.level, wqi: field.wqi.score, limiting: field.wqi.limiting },
      before: { score: s.score.score, level: s.score.level }, after: { score: after.score, level: after.level, drivers: after.drivers, advice: after.advice },
      agreement: { parameter: 'conductivity_us_cm', satellite: satC == null ? null : Math.round(satC), drone: droneC, diff_pct: diffPct, agrees }, explain,
      response: respond(s, after) };
  }

  // ---------------------------------------------------------------- RESPONSE agent
  function respond(s, after) {
    const worse = ['boil', 'unsafe'].includes(after.level);
    const sms = { en: `JalMaji ${s.city}: ${({ safe: 'OK', caution: 'CAUTION', boil: 'BOIL WATER', unsafe: 'DO NOT DRINK' })[after.level]} at ${s.name}. ${after.advice.en}`,
      fr: `JalMaji ${s.city} : ${({ safe: 'OK', caution: 'PRUDENCE', boil: 'FAITES BOUILLIR', unsafe: 'NE PAS BOIRE' })[after.level]} à ${s.name}. ${after.advice.fr}` };
    const tabs = Math.ceil(((s.population_served || 5000) * 0.02) / 20) * 20;   // a first drop for 2% of households, 20-tablet strips
    return { needs_approval: worse, level: after.level, sms,
      actions: worse ? [
        { kind: 'advisory', title: L(`Issue a ${after.level === 'unsafe' ? '"do not drink"' : 'boil-water'} advisory for ${s.name}`, `Émettre un avis ${after.level === 'unsafe' ? '« ne pas boire »' : "« faire bouillir l'eau »"} pour ${s.name}`) },
        { kind: 'courier', title: L(`Fly ${Math.min(tabs, 400)} chlorine tablets to the health centre in ${s.city}`, `Livrer ${Math.min(tabs, 400)} comprimés de chlore au centre de santé de ${s.city}`), tablets: Math.min(tabs, 400) },
        { kind: 'lab', title: L('Send the sealed bottles to the regional lab for confirmation', 'Envoyer les flacons scellés au laboratoire régional pour confirmation') },
      ] : [{ kind: 'log', title: L('Record the result; no public action needed', 'Enregistrer le résultat ; aucune action publique nécessaire') }] };
  }

  return { plan, sample, terrain, rivers, watch, weather };
}
