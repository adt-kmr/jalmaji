// JalMaji Ops — the simulated field: sensor nodes, field assets and a device bus.
//
// THERE IS NO HARDWARE YET. This module stands in for it so every layer above (agents, approvals,
// execution, verification, the console) is complete and can be wired to real devices later by replacing
// one interface: DeviceBus.publish(topic, payload) -> ack. Topics follow an MQTT layout
// (jalmaji/<site>/<device>/<verb>) so an ESP32 / LoRaWAN gateway can subscribe to them unchanged.
//
// What is simulated: sensor readings (turbidity, conductivity, pH, temperature, free chlorine,
// tryptophan-like fluorescence as a faecal proxy, tank/source level, flow, battery), device responses and
// scenario events. What is real: each site's live Safety Score, 7-day forecast, rain, satellite
// conductivity estimate and population, which set the baselines the simulation starts from.

const clip = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = (x) => Math.round(x * 100) / 100;

export function rng(seed) {
  let h = 2166136261; for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** Sensor channels on a JalMaji node, with the limits the agents work to. */
export const METRICS = {
  turbidity_ntu: { label: 'Turbidity', unit: 'NTU', good: 5, bad: 25 },
  conductivity_us_cm: { label: 'Conductivity', unit: 'µS/cm', good: 1000, bad: 2500 },
  ph: { label: 'pH', unit: '', good: [6.5, 8.5], bad: [5.5, 9.5] },
  temp_c: { label: 'Temperature', unit: '°C' },
  free_chlorine_mg_l: { label: 'Free chlorine', unit: 'mg/L', good: 0.2, bad: 0.1 },    // WHO: ≥0.2 mg/L residual at point of delivery
  tlf_ppb: { label: 'Faecal proxy (TLF)', unit: 'ppb', good: 1.3, bad: 3 },            // tryptophan-like fluorescence; >1.3 ppb ~ E. coli present (Sorensen et al., Water Research 2018)
  level_pct: { label: 'Level', unit: '%', good: 30, bad: 12 },
  flow_lpm: { label: 'Flow', unit: 'L/min' },
  battery_v: { label: 'Node battery', unit: 'V', good: 12, bad: 11.4 },
};

/**
 * Field assets per kind of source. Open water gets a sensor buoy and a chlorine dispenser at the
 * collection point (the Dispensers for Safe Water model); springs and reservoirs feed a small treatment
 * unit with an inline chlorinator, a valve and a clear-water tank.
 */
export function assetsFor(site) {
  const treated = site.source_type === 'spring' || site.source_type === 'reservoir';
  return treated
    ? { kind: 'treated', label: site.source_type === 'spring' ? 'Protected spring box + inline chlorinator' : 'Intake + inline chlorinator + clear-water tank',
      doser: true, valve: true, tank: true, dispenser: false, alternate: true }
    : { kind: 'open', label: `${site.source_type === 'lake' ? 'Lake' : 'River'} collection point: sensor buoy + chlorine dispenser`,
      doser: false, valve: false, tank: false, dispenser: true, alternate: false };
}

/** Users of one water point (an assumption, shown as such in the console). */
export const usersOf = (site) => Math.round(clip((site.population_served || 50000) * 0.01, 500, 15000));

/** Simulated state of one site's node and assets. */
export function createNode(site, seed = 'jalmaji') {
  const r = rng(`${seed}:${site.id}`);
  const a = assetsFor(site);
  const rain = site.live?.signals?.rain_7d_mm ?? 10, norm = site.live?.signals?.rain_norm_7d_mm || 20;
  const sat = site.live?.chemistry?.conductivity_us_cm ?? 200;
  const open = a.kind === 'open';
  const base = {
    turbidity_ntu: open ? 12 + 25 * clip(rain / norm, 0, 2) : 1.2 + 2 * clip(rain / norm, 0, 2),
    conductivity_us_cm: clip(sat, 60, 1800),
    ph: 6.9 + (r() - 0.5) * 0.6,
    temp_c: site.lat > 8 ? 29 : 25.5,
    tlf_ppb: open ? 1.6 + 2.2 * (1 - (site.score?.score ?? 70) / 100) * 2 : 0.5 + 0.6 * (1 - (site.score?.score ?? 70) / 100),
    level_pct: a.tank ? 72 : 60,
    flow_lpm: a.tank ? 180 : 60,
    battery_v: 12.6,
  };
  return {
    id: site.id, assets: a, users: usersOf(site), base,
    v: { ...base, free_chlorine_mg_l: a.doser ? 0.5 : null },
    dose_mg_l: a.doser ? 1.2 : null, doser_ok: true, dispenser_pct: a.dispenser ? 55 + Math.round(r() * 30) : null, valve_open: a.valve ? true : null,
    alternate_in_use: false, effects: [], sensor_fault: null, r, history: [],
  };
}

/** Scenario effects (scaled 0..1 by a ramp) on a node's targets. */
const EFFECT = {
  storm: (t, m) => { t.turbidity_ntu *= 1 + 9 * m; t.tlf_ppb += 3.2 * m; t.conductivity_us_cm *= 1 - 0.35 * m; t.temp_c -= 2 * m; t.level_pct += 18 * m; },
  contamination: (t, m) => { t.tlf_ppb += 4.5 * m; t.turbidity_ntu *= 1 + 1.2 * m; },
  drought: (t, m) => { t.level_pct -= 58 * m; t.conductivity_us_cm *= 1 + 1.6 * m; t.temp_c += 2.5 * m; t.turbidity_ntu *= 1 + 0.6 * m; },
  saline: (t, m) => { t.conductivity_us_cm = Math.max(t.conductivity_us_cm, 2600 * m + t.conductivity_us_cm * (1 - m)); },
};

/** One 5-minute telemetry step at simulated time `now` (ms). Returns the reading. */
export function step(node, now) {
  const r = node.r, t = { ...node.base };
  // diurnal swing: warmer and more draw in the afternoon
  const hour = new Date(now).getUTCHours() + 1;   // WAT
  t.temp_c += 1.5 * Math.sin(((hour - 9) / 24) * 2 * Math.PI);
  const draw = 0.6 + 0.8 * Math.max(0, Math.sin(((hour - 5) / 24) * 2 * Math.PI));
  t.flow_lpm *= draw;
  node.effects = node.effects.filter((e) => now < e.until);
  for (const e of node.effects) {
    const m = clip(Math.min((now - e.from) / e.ramp, (e.until - now) / e.ramp, 1), 0, 1) * e.mag;
    EFFECT[e.kind]?.(t, m);
  }
  if (node.assets.tank && t.level_pct < 15) t.flow_lpm = 0;    // pump protection cuts out on low level
  if (node.alternate_in_use) { t.tlf_ppb = 0.4; t.turbidity_ntu = 0.8; t.conductivity_us_cm = 420; }

  const v = node.v, k = 0.35;   // first-order sensor response (and real inertia of a water body)
  for (const key of Object.keys(t)) v[key] = v[key] + k * (t[key] - v[key]) + gauss(r) * noise(key, t[key]);
  if (node.assets.doser) {
    // free chlorine left after the water's demand (turbidity and organic load use chlorine up)
    const demand = 0.25 + 0.045 * v.turbidity_ntu + 0.12 * v.tlf_ppb;
    const target = node.doser_ok ? Math.max(0, node.dose_mg_l - demand) : 0;
    v.free_chlorine_mg_l = Math.max(0, v.free_chlorine_mg_l + 0.5 * (target - v.free_chlorine_mg_l) + gauss(r) * 0.015);
  }
  if (node.assets.dispenser) node.dispenser_pct = Math.max(0, node.dispenser_pct - 0.06 * draw * (1 + v.turbidity_ntu / 40));
  v.battery_v = clip(v.battery_v, 10.8, 13.4);
  v.level_pct = clip(v.level_pct, 0, 100); v.turbidity_ntu = Math.max(0.1, v.turbidity_ntu); v.tlf_ppb = Math.max(0.05, v.tlf_ppb);

  const reading = { t: now };
  for (const key of Object.keys(METRICS)) if (v[key] != null) reading[key] = r2(v[key]);
  if (node.sensor_fault?.metric && now >= node.sensor_fault.from) reading[node.sensor_fault.metric] = node.sensor_fault.value;   // stuck sensor
  if (node.dispenser_pct != null) reading.dispenser_pct = Math.round(node.dispenser_pct);
  node.history.push(reading);
  if (node.history.length > 576) node.history.shift();   // 48 h at 5 min
  return reading;
}
function noise(key, v) {
  return { turbidity_ntu: 0.04 * v, conductivity_us_cm: 0.01 * v, ph: 0.02, temp_c: 0.08, tlf_ppb: 0.05 * v, level_pct: 0.3, flow_lpm: 0.05 * v, battery_v: 0.01 }[key] || 0;
}

/**
 * Replay scenarios: what happens, where and when (minutes after the replay starts).
 * They are written from real patterns in Cameroon — Littoral storms in the rainy season, the cholera
 * seasons around Lake Chad, Benue drought — but the events themselves are fictional.
 */
export const SCENARIOS = {
  day: { title: 'A day in operations (all events)', events: [
    { at: 40, sites: ['DLA-WOU', 'DLA-MBO', 'EDE-SAN'], kind: 'storm', mag: 1, ramp: 90, dur: 600, note: 'Rainy-season storm over the Littoral' },
    { at: 240, sites: ['BAF-NOU'], kind: 'doser_fault', note: 'Chlorinator pump stops at Bafoussam (Nouhou)' },
    { at: 420, sites: ['NGA-VIN'], kind: 'sensor_fault', metric: 'ph', value: 4.1, note: 'pH probe on the Vina buoy fails' },
    { at: 600, sites: ['KOU-LOG', 'MAR-TSA', 'BLA-LCH'], kind: 'contamination', mag: 1, ramp: 240, dur: 900, outbreak: true, note: 'Cholera alert around Lake Chad' },
    { at: 840, sites: ['LAG-RES'], kind: 'drought', mag: 1, ramp: 300, dur: 900, note: 'Lagdo reservoir drawn down' },
  ] },
  storm: { title: 'Storm over the Littoral', events: [{ at: 20, sites: ['DLA-WOU', 'DLA-MBO', 'EDE-SAN'], kind: 'storm', mag: 1, ramp: 90, dur: 600, note: 'Rainy-season storm over the Littoral' }] },
  doser: { title: 'Chlorinator failure', events: [{ at: 20, sites: ['BAF-NOU'], kind: 'doser_fault', note: 'Chlorinator pump stops at Bafoussam (Nouhou)' }] },
  cholera: { title: 'Cholera alert, Lake Chad basin', events: [{ at: 20, sites: ['KOU-LOG', 'MAR-TSA', 'BLA-LCH'], kind: 'contamination', mag: 1, ramp: 180, dur: 900, outbreak: true, note: 'Cholera alert around Lake Chad' }] },
  drought: { title: 'Drought on the Benue', events: [{ at: 20, sites: ['LAG-RES'], kind: 'drought', mag: 1, ramp: 240, dur: 900, note: 'Lagdo reservoir drawn down' },
    { at: 60, sites: ['GAR-BEN'], kind: 'saline', mag: 1, ramp: 240, dur: 900, note: 'Low Benue flow concentrates salts at Garoua' }] },
  sensor: { title: 'Faulty sensor', events: [{ at: 20, sites: ['NGA-VIN'], kind: 'sensor_fault', metric: 'ph', value: 4.1, note: 'pH probe on the Vina buoy fails' }] },
  calm: { title: 'Normal day (no events)', events: [] },
};

/** Apply a scenario event to the nodes. */
export function applyEvent(nodes, ev, now) {
  const MIN = 60e3;
  for (const id of ev.sites) {
    const n = nodes.get(id); if (!n) continue;
    if (ev.kind === 'doser_fault') { if (n.assets.doser) n.doser_ok = false; }
    else if (ev.kind === 'sensor_fault') n.sensor_fault = { metric: ev.metric, value: ev.value, from: now };
    else n.effects.push({ kind: ev.kind, mag: ev.mag ?? 1, from: now, ramp: (ev.ramp || 60) * MIN, until: now + (ev.dur || 600) * MIN });
    if (ev.outbreak) n.outbreak = true;
  }
}

/**
 * The device bus. In simulation, commands are acknowledged after a short delay (and occasionally fail,
 * as radios do). For hardware, replace `transport` with an MQTT client: publish(topic, payload) and
 * resolve on the device's ack topic. Everything above this line stays the same.
 */
export function createBus({ seed = 'bus', failRate = 0.03 } = {}) {
  const r = rng(seed), log = [];
  let seq = 0;
  function publish(now, topic, payload, { expectAck = true } = {}) {
    const m = { seq: ++seq, t: now, topic, payload, dir: 'out' };
    log.push(m);
    const ack = expectAck ? { due: now + (1 + Math.floor(r() * 3)) * 60e3, ok: r() > failRate } : null;
    if (log.length > 400) log.shift();
    return { msg: m, ack };
  }
  function receive(now, topic, payload) { const m = { seq: ++seq, t: now, topic, payload, dir: 'in' }; log.push(m); if (log.length > 400) log.shift(); return m; }
  return { publish, receive, log, transport: 'simulated' };
}
