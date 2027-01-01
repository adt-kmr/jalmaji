// Instant, offline-capable assessment of a field test — a JavaScript port of aquora/wqi.py and the
// hard rules of aquora/risk.py, so a community monitor gets an answer even when the ML API is down.
// Keep the numbers in sync with the Python package (tests in test/assess.test.js pin the key cases).

export const PARAMS = {
  ph: { min: 0, max: 14, unit: '' },
  turbidity_ntu: { min: 0, max: 4000, unit: 'NTU' },
  conductivity_us_cm: { min: 0, max: 100000, unit: 'µS/cm' },
  nitrate_mg_l: { min: 0, max: 1000, unit: 'mg/L' },
  ecoli_cfu_100ml: { min: 0, max: 100000, unit: 'CFU/100 mL' },
  free_chlorine_mg_l: { min: 0, max: 20, unit: 'mg/L' },
  dissolved_oxygen_mg_l: { min: 0, max: 25, unit: 'mg/L' },
  water_temp_c: { min: -5, max: 60, unit: '°C' },
  // chemistry a strip, a comparator or a laboratory reports; not part of the WQI, but see HEALTH_LIMITS
  arsenic_mg_l: { min: 0, max: 100, unit: 'mg/L' },
  fluoride_mg_l: { min: 0, max: 1000, unit: 'mg/L' },
  lead_mg_l: { min: 0, max: 100, unit: 'mg/L' },
  iron_mg_l: { min: 0, max: 1000, unit: 'mg/L' },
  manganese_mg_l: { min: 0, max: 1000, unit: 'mg/L' },
  tds_mg_l: { min: 0, max: 100000, unit: 'mg/L' },
  hardness_mg_l: { min: 0, max: 20000, unit: 'mg/L' },
  chloride_mg_l: { min: 0, max: 100000, unit: 'mg/L' },
};

// WHO health-based guideline values. Above any of these the water is "do not drink": boiling and chlorine
// do not remove chemicals, so an average must never hide them.
export const HEALTH_LIMITS = { arsenic_mg_l: 0.01, fluoride_mg_l: 1.5, lead_mg_l: 0.01, nitrate_mg_l: 50 };
export const chemicalHazards = (readings) => Object.entries(HEALTH_LIMITS)
  .filter(([p, max]) => readings?.[p] != null && readings[p] !== '' && +readings[p] > max).map(([p, max]) => ({ parameter: p, value: +readings[p], limit: max }));

const WEIGHTS = {
  ecoli_cfu_100ml: 0.30, turbidity_ntu: 0.15, ph: 0.10, nitrate_mg_l: 0.10, free_chlorine_mg_l: 0.08,
  conductivity_us_cm: 0.09, phosphorus_ug_l: 0.09, alkalinity_mg_l: 0.05, dissolved_oxygen_mg_l: 0.04,
};

const decay = (v, good, bad) => (v <= good ? 100 : v >= bad ? 0 : (100 * (bad - v)) / (bad - good));

export function subIndex(p, v) {
  switch (p) {
    case 'ph': return v >= 6.5 && v <= 8.5 ? 100 : Math.max(0, 100 - (v < 6.5 ? 6.5 - v : v - 8.5) * 50);
    case 'ecoli_cfu_100ml': return v <= 0 ? 100 : v < 10 ? 40 : v < 100 ? 15 : 0;
    case 'turbidity_ntu': return decay(v, 1, 25);
    case 'conductivity_us_cm': return decay(v, 400, 2500);
    case 'alkalinity_mg_l': return decay(v, 200, 800);
    case 'phosphorus_ug_l': return decay(v, 25, 400);
    case 'nitrate_mg_l': return decay(v, 10, 75);
    case 'dissolved_oxygen_mg_l': return v >= 6 ? 100 : Math.max(0, (v / 6) * 100);
    case 'free_chlorine_mg_l': return v >= 0.2 && v <= 5 ? 100 : v < 0.2 ? 30 : Math.max(0, 100 - (v - 5) * 40);
    default: return null;
  }
}

export function wqi(readings) {
  const subs = {};
  for (const [p, v] of Object.entries(readings)) {
    if (WEIGHTS[p] == null || v == null || v === '' || Number.isNaN(+v)) continue;
    subs[p] = Math.round(subIndex(p, +v) * 10) / 10;
  }
  const keys = Object.keys(subs);
  if (!keys.length) return { score: null, band: 'unknown', sub_indices: {}, limiting: null };
  const tw = keys.reduce((s, k) => s + WEIGHTS[k], 0);
  let score = keys.reduce((s, k) => s + WEIGHTS[k] * subs[k], 0) / tw;
  if ((subs.ecoli_cfu_100ml ?? 100) < 100) score = Math.min(score, 45);
  const limiting = keys.reduce((a, b) => (subs[b] < subs[a] || (subs[b] === subs[a] && WEIGHTS[b] > WEIGHTS[a]) ? b : a));
  score = Math.round(score * 10) / 10;
  const band = score >= 80 ? 'excellent' : score >= 60 ? 'good' : score >= 40 ? 'fair' : score >= 20 ? 'poor' : 'very poor';
  return { score, band, sub_indices: subs, limiting: subs[limiting] < 100 ? limiting : null };
}

/** Quick verdict for one field test: the WQI plus the non-negotiable microbiology rules. */
export function verdict(readings) {
  const w = wqi(readings);
  const e = readings.ecoli_cfu_100ml == null || readings.ecoli_cfu_100ml === '' ? null : +readings.ecoli_cfu_100ml;
  let level = w.score == null ? 'unknown' : w.score >= 75 ? 'safe' : w.score >= 58 ? 'caution' : w.score >= 40 ? 'boil' : 'unsafe';
  if (e != null && e > 0 && (level === 'safe' || level === 'caution')) level = 'boil';
  if (e != null && e >= 100) level = 'unsafe';
  if (chemicalHazards(readings).length) level = 'unsafe';
  if (e == null && level === 'safe') level = 'caution'; // no microbiology test → never call it safe
  return { level, wqi: w };
}

/** Validate a field-reading payload. Returns { ok, value | error }. */
export function validateReading(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid body' };
  const site = String(body.site_id || '').trim().toUpperCase();
  if (!/^[A-Z]{3}-[A-Z]{3}$/.test(site)) return { ok: false, error: 'Unknown or missing site' };
  const value = { site_id: site, readings: {} };
  let n = 0;
  for (const [p, lim] of Object.entries(PARAMS)) {
    const raw = body.readings?.[p];
    if (raw == null || raw === '') continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < lim.min || v > lim.max) return { ok: false, error: `Value out of range: ${p}` };
    value.readings[p] = v; n++;
  }
  if (!n) return { ok: false, error: 'Enter at least one measurement' };
  const note = String(body.note || '').slice(0, 500);
  if (note) value.note = note;
  if (typeof body.client_id === 'string' && /^[\w-]{8,64}$/.test(body.client_id)) value.client_id = body.client_id;   // lets a phone re-send safely
  if (body.lat != null && body.lon != null) {
    const lat = +body.lat, lon = +body.lon;
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) value.location = { lat: +lat.toFixed(4), lon: +lon.toFixed(4) };
  }
  return { ok: true, value };
}
