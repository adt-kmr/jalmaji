// JalMaji Ops — the five agents of the autonomous water-operations pipeline.
//
// The pipeline is the SolarSage pattern (analyse -> forecast -> decide -> execute) carried over to
// drinking water by analogy:
//
//   SolarSage (solar farm)              JalMaji Ops (water points)
//   --------------------------------    ------------------------------------------------------------
//   camera image of a panel          -> sensor node + satellite + field tests at a water point
//   dust level %, risk category      -> contamination probability, risk category, sensor health
//   power loss forecast (kWh, $)     -> health-burden forecast (diarrhoea cases/week, cost of illness)
//   decision: clean now / schedule   -> decision: act now / schedule / verify first / monitor,
//      / monitor, ROI and payback         with cases averted, cost per case averted, benefit-cost ratio
//   spray pump + water tank          -> chlorinator dose, chlorine dispenser, valve, couriers, advisories
//   tank refill                      -> chlorine and tablet stock at the hubs
//   (none)                           -> VERIFY: did the action work? if not, escalate
//
// The agents are explicit rules (deterministic, explainable, auditable). The numbers they use for
// health and cost are planning assumptions and are listed in ASSUMPTIONS for anyone to check.
import { METRICS } from './sim.js';

const clip = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

export const ASSUMPTIONS = {
  baseline_diarrhoea_per_person_year: { value: 0.8, note: 'All ages, sub-Saharan Africa (GBD-order of magnitude); under-5s are ~3×.' },
  relative_risk_at_full_contamination: { value: 4, note: 'Cases scale from 1× (clean) to 4× (certain faecal contamination).' },
  cost_per_case_usd: { value: 12, note: 'Outpatient care + ~2 lost working days, Cameroon.' },
  users_per_point: { value: '1% of the town population, 500–15,000', note: 'People collecting from one water point.' },
  household_size: { value: 5 },
};

// ------------------------------------------------------------------ 1. SENSE (≈ SolarSage image analysis)
/** Reads the last 2 hours of telemetry, checks the sensors themselves, and estimates contamination. */
export function sense(node, site) {
  const h = node.history.slice(-24), last = h[h.length - 1];
  if (!last) return null;
  const col = (k) => h.map((x) => x[k]).filter((x) => x != null);
  const faults = [];
  for (const k of ['ph', 'turbidity_ntu', 'conductivity_us_cm', 'tlf_ppb']) {
    const c = col(k).slice(-12);
    if (c.length >= 12 && Math.max(...c) - Math.min(...c) < 1e-6) faults.push({ metric: k, kind: 'flatline', text: `${METRICS[k].label} sensor is stuck at ${c[0]} (no change for an hour)` });
  }
  if (last.ph != null && (last.ph < 4.5 || last.ph > 10.5)) faults.push({ metric: 'ph', kind: 'implausible', text: `pH ${last.ph} is outside what natural water does — probe fault likely` });
  if (last.battery_v < METRICS.battery_v.bad) faults.push({ metric: 'battery_v', kind: 'power', text: `Node battery low (${last.battery_v} V)` });
  const faulty = new Set(faults.map((f) => f.metric));

  // indicators, 0..1 (a faulty channel is ignored rather than trusted). Like SolarSage measuring dust
  // against a clean panel, contamination is measured against this node's own normal: a river always
  // carries some germs (the public verdict already says "treat it"); operations react to what changes.
  const b = node.base, ind = {};
  if (!faulty.has('tlf_ppb')) ind.faecal = clip((last.tlf_ppb - Math.max(METRICS.tlf_ppb.good, b.tlf_ppb * 1.25)) / 3);
  if (!faulty.has('turbidity_ntu')) ind.turbidity = clip((last.turbidity_ntu - Math.max(METRICS.turbidity_ntu.good, b.turbidity_ntu * 1.5)) / 45);
  if (last.free_chlorine_mg_l != null) ind.no_residual = clip((0.3 - last.free_chlorine_mg_l) / 0.3);
  if (!faulty.has('conductivity_us_cm')) ind.salinity = clip((last.conductivity_us_cm - 1500) / 1500);
  if (!faulty.has('ph')) ind.ph = last.ph < 6.5 ? clip((6.5 - last.ph) / 1.5) : last.ph > 8.5 ? clip((last.ph - 8.5) / 1.5) : 0;
  if (node.assets.tank) ind.low_level = clip((30 - last.level_pct) / 25);

  // the live Safety Score is the prior; the sensors move it
  const prior = clip(1 - (site.score?.score ?? 70) / 100, 0.05, 0.95);
  const w = { faecal: 2.6, turbidity: 0.9, no_residual: 1.6, salinity: 1.2, ph: 0.8, low_level: 0.5 };
  const logit = Math.log(prior / (1 - prior)) - 0.4 + Object.entries(ind).reduce((s, [k, v]) => s + (w[k] || 0) * v * 1.6, 0) + (node.outbreak ? 0.8 : 0);
  const p = clip(1 / (1 + Math.exp(-logit)), 0.01, 0.99);
  const chemical = (ind.salinity ?? 0) >= 0.5 || (ind.ph ?? 0) >= 0.6;

  // confidence: healthy sensors and enough history
  const conf = clip(0.92 - 0.25 * faults.filter((f) => f.kind !== 'power').length - (h.length < 12 ? 0.2 : 0), 0.2, 0.95);
  const insights = [];
  if ((ind.faecal ?? 0) > 0.3) insights.push(`Faecal proxy up: TLF ${last.tlf_ppb} ppb against a normal of ${r2(b.tlf_ppb)} (E. coli likely present above 1.3 ppb)`);
  if ((ind.turbidity ?? 0) > 0.2) insights.push(`Water much muddier than normal: ${last.turbidity_ntu} NTU (normal ${Math.round(b.turbidity_ntu)}) — chlorine works poorly above 5 NTU`);
  if ((ind.no_residual ?? 0) > 0.3) insights.push(`Chlorine residual ${last.free_chlorine_mg_l} mg/L, below the 0.2 mg/L WHO minimum`);
  if (chemical) insights.push(`Chemistry problem: conductivity ${last.conductivity_us_cm} µS/cm, pH ${last.ph} — boiling would not fix this`);
  if ((ind.low_level ?? 0) > 0.3) insights.push(`Tank/source level ${last.level_pct}% — supply at risk`);
  if (node.outbreak) insights.push('Outbreak reported in the area');
  if (node.assets.dispenser && last.dispenser_pct < 25) insights.push(`Chlorine dispenser ${last.dispenser_pct}% full`);
  for (const f of faults) insights.push(f.text);
  if (!insights.length) insights.push('All readings within normal range');

  const trend = (k) => { const c = col(k); return c.length >= 8 ? r2((mean(c.slice(-4)) - mean(c.slice(0, 4))) / Math.max(1e-6, Math.abs(mean(c.slice(0, 4))))) : 0; };
  return {
    at: last.t, probability: r2(p), risk: p < 0.25 ? 'LOW' : p < 0.5 ? 'MEDIUM' : p < 0.75 ? 'HIGH' : 'CRITICAL', confidence: r2(conf), chemical,
    indicators: Object.fromEntries(Object.entries(ind).map(([k, v]) => [k, r2(v)])), prior: r2(prior), sensor_faults: faults,
    trend: { turbidity: trend('turbidity_ntu'), tlf: trend('tlf_ppb'), chlorine: last.free_chlorine_mg_l != null ? trend('free_chlorine_mg_l') : null, level: trend('level_pct') },
    reading: last, insights,
  };
}

// ------------------------------------------------------------------ 2. FORECAST (≈ SolarSage power-loss forecast)
/** Projects risk 24 h and 72 h ahead (live 7-day forecast + current trend) and the health burden. */
export function forecast(s, node, site) {
  const fc = (site.forecast || []).slice(0, 3);
  const now = site.score?.score ?? 70;
  const drop = fc.length ? Math.max(0, now - Math.min(...fc.map((d) => d.p50))) / 100 : 0;
  const rainAhead = fc.length ? Math.max(...fc.map((d) => d.rain_p90 ?? 0)) : 0;
  const rising = Math.max(0, s.trend.tlf) * 0.25 + Math.max(0, s.trend.turbidity) * 0.08 + Math.max(0, -(s.trend.chlorine ?? 0)) * 0.2;
  const p24 = clip(s.probability + rising * 0.6 + drop * 0.5, 0.01, 0.99), p72 = clip(s.probability + rising + drop * 1.2, 0.01, 0.99);
  const users = node.users;
  const base = (users * ASSUMPTIONS.baseline_diarrhoea_per_person_year.value) / 52;
  const rr = (p) => 1 + (ASSUMPTIONS.relative_risk_at_full_contamination.value - 1) * p;
  const casesWeek = base * rr(p72), excess = Math.max(0, casesWeek - base * rr(0.05));
  return {
    p24: r2(p24), p72: r2(p72), users, rain_ahead_mm: r1(rainAhead), live_forecast_drop: r1(drop * 100),
    cases_week: r1(casesWeek), excess_cases_week: r1(excess), cost_of_illness_week_usd: Math.round(excess * ASSUMPTIONS.cost_per_case_usd.value),
    outlook: p72 > s.probability + 0.08 ? 'worsening' : p72 < s.probability - 0.08 ? 'improving' : 'stable',
  };
}

// ------------------------------------------------------------------ 3. DECIDE (≈ SolarSage decision engine)
/** Interventions the agents can choose from: what they need, what they cost, how much risk they remove. */
export const ACTIONS = {
  increase_dose: { label: 'Raise chlorinator dose', class: 'device', cost: 6, effect: 0.6, needs: (n) => n.assets.doser && n.doser_ok, verify_min: 90 },
  repair_doser: { label: 'Send crew to repair chlorinator', class: 'crew', cost: 45, effect: 0.6, needs: (n) => n.assets.doser && !n.doser_ok, verify_min: 240 },
  refill_dispenser: { label: 'Refill chlorine dispenser', class: 'crew', cost: 5, effect: 0.3, needs: (n) => n.assets.dispenser, verify_min: 180 },
  tablets: { label: 'Deliver chlorine tablets to households (courier drone)', class: 'logistics', cost: null, effect: 0.5, needs: (n) => !n.tablets_until || n.tablets_until < n.history[n.history.length - 1]?.t, verify_min: 150 },
  advisory: { label: 'Publish boil-water advisory (SMS, phone line, Telegram)', class: 'public', cost: null, effect: 0.35, needs: (n) => !n.advisory, verify_min: 30 },
  lift_advisory: { label: 'Lift the boil-water advisory', class: 'public', cost: 0, effect: 0, needs: (n) => !!n.advisory, verify_min: 0 },
  water_truck: { label: 'Send a water tanker and announce collection times', class: 'public', cost: 120, effect: 0.5, needs: (n) => n.assets.tank && !n.truck, verify_min: 240 },
  switch_source: { label: 'Close intake valve, switch to the alternate source', class: 'public', cost: 30, effect: 0.9, needs: (n) => n.assets.valve && n.assets.alternate && !n.alternate_in_use, verify_min: 60 },
  sample: { label: 'Send sampler drone to confirm', class: 'verify', cost: 18, effect: 0, needs: () => true, verify_min: 120 },
  sensor_service: { label: 'Send technician to service the sensor', class: 'crew', cost: 25, effect: 0, needs: () => true, verify_min: 300 },
  monitor: { label: 'Keep monitoring', class: 'none', cost: 0, effect: 0, needs: () => true, verify_min: 0 },
};
const costOf = (id, node) => ACTIONS[id].cost ?? (id === 'tablets' ? Math.round((node.users / ASSUMPTIONS.household_size.value) * 10 * 0.03 + 12) : Math.round(node.users * 0.004 + 2));

/** Whether an action may run without a person, by autonomy level. Public actions never may. */
export function needsApproval(id, autonomy) {
  const c = ACTIONS[id].class;
  if (c === 'public') return true;
  if (autonomy === 'advisory') return c !== 'none';
  if (autonomy === 'supervised') return c === 'logistics';
  return false;   // autonomous: devices, crews, logistics and drones run on their own
}

export function decide(s, f, node, { autonomy = 'supervised', recent = [], escalate = false, awaiting = [] } = {}) {
  const cps = ASSUMPTIONS.cost_per_case_usd.value;
  const candidates = [];
  const want = (id, why) => { if (ACTIONS[id].needs(node) && !recent.includes(id)) candidates.push({ id, why }); };
  const ind = s.indicators;
  if (s.sensor_faults.some((x) => x.kind !== 'power')) { want('sensor_service', 'a sensor is giving impossible readings'); want('sample', 'confirm the water with a real sample while the sensor is out'); }
  if (s.chemical) want('switch_source', 'chemistry cannot be fixed by chlorine or boiling');
  if ((ind.no_residual ?? 0) > 0.3) { if (node.doser_ok) want('increase_dose', 'chlorine residual too low'); else want('repair_doser', 'chlorinator not dosing'); }
  if (node.assets.dispenser && (s.reading.dispenser_pct ?? 100) < 30) want('refill_dispenser', 'dispenser running low');
  if (s.probability >= 0.5 || f.p72 >= 0.6) {
    if (node.assets.dispenser && (s.reading.dispenser_pct ?? 100) < 70) want('refill_dispenser', 'high demand for treatment at the source');
    if ((ind.faecal ?? 0) > 0.3 || node.outbreak) want('tablets', 'faecal contamination: households must treat at home');
    if (s.confidence < 0.6) want('sample', 'confidence too low to act on sensors alone');
  }
  if ((ind.low_level ?? 0) > 0.5) want('water_truck', 'the source is running dry');
  if (node.advisory && s.probability < 0.3 && f.p72 < 0.35 && !s.sensor_faults.length) want('lift_advisory', 'readings are back to normal');
  if (s.probability >= 0.65 || f.p72 >= 0.75 || (escalate && s.probability >= 0.5)) { want('advisory', 'people must boil or treat before drinking'); if ((ind.faecal ?? 0) > 0.6 && node.assets.valve) want('switch_source', 'severe faecal contamination at a treated source'); }

  // cost-benefit of each: cases averted this week, value of illness avoided, benefit-cost ratio
  const scored = candidates.map(({ id, why }) => {
    const cost = costOf(id, node), averted = f.excess_cases_week * ACTIONS[id].effect, value = averted * cps;
    return { id, label: ACTIONS[id].label, why, class: ACTIONS[id].class, cost_usd: cost, cases_averted_week: r1(averted), value_usd: Math.round(value),
      bcr: cost ? r1(value / cost) : null, approval: needsApproval(id, autonomy), cap: f.excess_cases_week };
  });
  const first = (a) => (a.class === 'verify' || a.id === 'sensor_service' || a.id === 'repair_doser' ? 0 : 1);
  scored.sort((a, b) => first(a) - first(b) || (b.bcr ?? 0) - (a.bcr ?? 0));

  // pick: verification and repairs always; protective actions until residual risk is low
  const plan = []; let residual = s.probability;
  for (const a of scored) {
    if (a.class === 'verify' || ['sensor_service', 'repair_doser', 'lift_advisory', 'water_truck'].includes(a.id) || a.id === 'switch_source' && s.chemical) { plan.push(a); continue; }
    if (residual <= 0.2 && a.id !== 'refill_dispenser') continue;
    plan.push(a); residual *= 1 - ACTIONS[a.id].effect;
  }
  const health = s.probability * 100, urgency = clip((f.p72 - s.probability) * 3 + 0.3 * (node.outbreak ? 1 : 0)) * 100;
  const econ = plan.length ? clip(mean(plan.filter((x) => x.bcr != null).map((x) => x.bcr / 10)) ?? 0) * 100 : 0;
  const score = r1(0.6 * health + 0.25 * urgency + 0.15 * econ);
  const inPlace = [node.advisory && 'boil-water advisory', node.tablets_until > s.at && 'household chlorine tablets', node.alternate_in_use && 'alternate source', node.truck && 'water tanker'].filter(Boolean);
  let type = s.sensor_faults.some((x) => x.kind !== 'power') && s.probability < 0.6 ? 'VERIFY_FIRST'
    : s.probability >= 0.5 || f.p72 >= 0.6 ? 'ACT_NOW' : s.confidence < 0.55 && s.probability >= 0.3 ? 'VERIFY_FIRST' : plan.length ? 'SCHEDULE' : 'MONITOR';
  if (!plan.length && inPlace.length && type !== 'MONITOR') type = 'CONTAINED';
  if (!plan.length) plan.push({ id: 'monitor', label: ACTIONS.monitor.label, why: 'no action needed', class: 'none', cost_usd: 0, cases_averted_week: 0, value_usd: 0, bcr: null, approval: false });

  const cost = plan.reduce((t, a) => t + a.cost_usd, 0), averted = plan.reduce((t, a) => t + a.cases_averted_week, 0);
  const factors = [];
  if (s.probability >= 0.5) factors.push(`Contamination probability ${Math.round(s.probability * 100)}%`);
  if (f.outlook === 'worsening') factors.push(`Worsening: ${Math.round(f.p72 * 100)}% expected within 72 h`);
  if (node.outbreak) factors.push('Outbreak in the area');
  if (s.chemical) factors.push('Chemical contamination');
  if (s.sensor_faults.length) factors.push(`${s.sensor_faults.length} sensor fault(s)`);
  if (f.excess_cases_week >= 5) factors.push(`${f.excess_cases_week} extra diarrhoea cases/week if nothing is done`);
  return {
    type, score, confidence: s.confidence, plan, risk_factors: factors, in_place: inPlace,
    cost_benefit: { cost_usd: cost, cases_averted_week: r1(averted), illness_cost_avoided_usd: Math.round(averted * cps),
      bcr: cost ? r1((averted * cps) / cost) : null, cost_per_case_averted_usd: averted ? r1(cost / averted) : null, residual_probability: r2(residual) },
    reasoning: `${type.replace('_', ' ')} (score ${score}/100). Contamination ${Math.round(s.probability * 100)}% now, ${Math.round(f.p72 * 100)}% in 72 h ` +
      `(${f.outlook}); ${f.users.toLocaleString('en')} users, ${f.excess_cases_week} excess cases/week at stake. ` +
      (plan[0].id === 'monitor' ? (awaiting.length ? `Waiting for a person to approve: ${awaiting.join('; ').toLowerCase()}.` : inPlace.length ? `Already in place: ${inPlace.join(', ')}. Keep watching until readings return to normal.` : 'No intervention is worth its cost right now.') : `Plan: ${plan.map((a) => a.label.toLowerCase()).join('; ')} — $${cost} to avert ~${r1(averted)} cases/week` +
      (cost && averted ? ` ($${r1(cost / averted)} per case averted).` : '.')) + (s.confidence < 0.6 ? ' Confidence is low: a sample is sent before anything drastic.' : ''),
  };
}

// ------------------------------------------------------------------ 5. VERIFY (closes the loop)
/** Did an executed action have the effect it should? Reads the telemetry since it ran. */
export function verify(action, node, since) {
  const h = node.history.filter((x) => x.t >= since), last = h[h.length - 1];
  if (!last) return { ok: null, text: 'No telemetry yet' };
  switch (action.id) {
    case 'increase_dose': case 'repair_doser': {
      const ok = last.free_chlorine_mg_l >= 0.2;
      return { ok, text: ok ? `Chlorine residual back to ${last.free_chlorine_mg_l} mg/L (≥ 0.2)` : `Residual still ${last.free_chlorine_mg_l} mg/L — chlorine demand too high (water too dirty)` };
    }
    case 'refill_dispenser': return { ok: last.dispenser_pct > 80, text: `Dispenser at ${last.dispenser_pct}%` };
    case 'switch_source': return { ok: last.tlf_ppb < 1.3 && last.conductivity_us_cm < 1500, text: `On the alternate source: TLF ${last.tlf_ppb} ppb, ${last.conductivity_us_cm} µS/cm` };
    case 'sensor_service': return { ok: !node.sensor_fault, text: node.sensor_fault ? 'Sensor still faulty' : 'Sensor replaced, readings plausible' };
    default: return { ok: true, text: 'Completed' };
  }
}
