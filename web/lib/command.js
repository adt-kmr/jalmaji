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
