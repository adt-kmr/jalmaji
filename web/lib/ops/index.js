// Aquora Ops — the orchestrator. Runs the field simulation on a clock, triggers the agent pipeline on
// a schedule and whenever a sensor crosses a limit, routes actions through human approval, executes
// them over the device bus, and verifies they worked (escalating if not).
//
//   SENSE -> FORECAST -> DECIDE -> (APPROVE) -> EXECUTE -> VERIFY -> (ESCALATE)
//
// Everything here runs against simulated devices (lib/ops/sim.js) and live site data (lib/pilot.js).
// Replay scenarios make the process visible end to end; nothing is sent to the public from here.
import { km } from '../geo.js';
import { HUBS } from '../command.js';
import { guidance } from '../guide.js';
import { createNode, step, SCENARIOS, applyEvent, createBus, METRICS } from './sim.js';
import { sense, forecast, decide, verify, ACTIONS, ASSUMPTIONS, needsApproval } from './agents.js';

const MIN = 60e3, STEP = 5 * MIN;
const r1 = (x) => Math.round(x * 10) / 10;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export function createOps({ pilot, audit = null, now = () => Date.now(), seed = 'aquora-ops' }) {
  let W = null;   // the world; built on first use from the live pilot sites

  function build(scenario = 'day') {
    const sites = pilot.sites;
    const t0 = Math.floor(now() / STEP) * STEP;
    const nodes = new Map(sites.map((s) => [s.id, createNode(s, seed)]));
    const inventory = Object.fromEntries(HUBS.map((h) => [h.id, { name: h.name, chlorine_kg: 40, tablets: 20000, crews: 2, couriers: h.fleet.filter((x) => x === 'courier').length || 1, samplers: h.fleet.filter((x) => x === 'sampler').length || 1 }]));
    W = { t: t0 - 2 * 3600e3, start: t0, playing: false, speed: 5, scenario, fired: 0, lastPoll: Date.now(), nodes, bus: createBus({ seed }),
      settings: { autonomy: 'supervised', run_every_min: 30 }, approvals: [], jobs: [], actions: [], log: [], seq: 0, last: new Map(), lastRun: new Map(), incidents: new Map(),
      inventory, kpi: { spend_usd: 0, executed: 0, verified_ok: 0, verified_fail: 0, averted: {}, detect_to_act: [], protected: new Set(), advisories_drafted: 0 } };
    for (let i = 0; i < 24; i++) { W.t += STEP; for (const n of nodes.values()) step(n, W.t); }   // two hours of history before the replay starts
    say(null, 'system', 'info', `Replay "${SCENARIOS[scenario].title}" ready. ${sites.length} water points, ${HUBS.length} hubs. Devices are simulated; site data is live.`);
    for (const s of sites) run(s.id, { quiet: true });
    return W;
  }
  const world = () => W || build();
  const siteOf = (id) => pilot.sites.find((s) => s.id === id);
  const hubOf = (s) => HUBS.map((h) => ({ ...h, km: km(s.lat, s.lon, h.lat, h.lon) })).sort((a, b) => a.km - b.km)[0];

  function say(site, agent, level, text, data) {
    const e = { seq: ++W.seq, t: W.t, site, agent, level, text, ...(data ? { data } : {}) };
    W.log.push(e); if (W.log.length > 1500) W.log.shift();
    return e;
  }

  // ------------------------------------------------------------------ the pipeline for one site
  function run(id, { manual = false, escalate = false, quiet = false } = {}) {
    const site = siteOf(id), node = W.nodes.get(id);
    if (!site || !node) return null;
    const s = sense(node, site); if (!s) return null;
    const f = forecast(s, node, site);
    const busy = W.jobs.filter((j) => j.site === id).map((j) => j.action.id).concat(W.approvals.filter((a) => a.site === id).map((a) => a.action.id))
      .concat(W.actions.filter((a) => a.site === id && W.t - a.t < 6 * 3600e3 && a.status !== 'failed').map((a) => a.action.id));
    const d = decide(s, f, node, { autonomy: W.settings.autonomy, recent: busy, escalate, awaiting: W.approvals.filter((a) => a.site === id).map((a) => a.action.label) });
    const prev = W.last.get(id);
    const result = { site: id, t: W.t, sense: s, forecast: f, decision: d, execution: [] };
    W.last.set(id, result); W.lastRun.set(id, W.t);
    if (s.probability >= 0.5 && !W.incidents.has(id)) W.incidents.set(id, { from: W.t, acted: null });
    if (s.probability < 0.3 && W.incidents.has(id) && W.incidents.get(id).acted) W.incidents.delete(id);
    // A request that waited while the water recovered (or for over 12 h) is withdrawn, so people only approve what is still needed.
    for (const ap of W.approvals.filter((a) => a.site === id && ((s.risk === 'LOW' && W.t - a.t >= 2 * 3600e3) || W.t - a.t >= 12 * 3600e3))) {
      W.approvals = W.approvals.filter((a) => a !== ap);
      say(id, 'decide', 'info', `Withdrawn, no longer needed: ${ap.action.label} (${s.risk === 'LOW' ? 'water back to normal' : 'waited over 12 h'}).`);
    }

    const changed = !prev || prev.decision.type !== d.type || prev.sense.risk !== s.risk;
    if (!quiet && (changed || manual || d.plan.some((a) => a.id !== 'monitor'))) {
      say(id, 'sense', s.risk === 'LOW' ? 'info' : s.risk === 'MEDIUM' ? 'watch' : 'alarm', `${s.risk} — contamination ${Math.round(s.probability * 100)}%, confidence ${Math.round(s.confidence * 100)}%. ${s.insights[0]}`);
      say(id, 'forecast', f.outlook === 'worsening' ? 'watch' : 'info', `${f.outlook}: ${Math.round(f.p72 * 100)}% in 72 h. ${f.users.toLocaleString('en')} users; ${f.excess_cases_week} excess cases/week if nothing is done (~$${f.cost_of_illness_week_usd}).`);
      say(id, 'decide', d.type === 'ACT_NOW' ? 'alarm' : d.type === 'MONITOR' ? 'info' : 'watch', d.reasoning);
    }
    for (const a of d.plan) {
      if (a.id === 'monitor' || busy.includes(a.id)) continue;
      if (a.approval) {
        const ap = { id: `AP-${W.seq + 1}`, site: id, site_name: site.name, action: a, decision: d.type, t: W.t, reasoning: d.reasoning, probability: s.probability };
        W.approvals.push(ap); result.execution.push({ action: a.id, status: 'awaiting_approval' });
        say(id, 'execute', 'approval', `Needs a person: ${a.label} (${a.why}).`, { approval: ap.id });
      } else { execute(id, a); result.execution.push({ action: a.id, status: 'dispatched' }); }
    }
    return result;
  }

  // ------------------------------------------------------------------ 4. EXECUTE (≈ SolarSage execution controller)
  function execute(id, a, { by = 'agent' } = {}) {
    const site = siteOf(id), node = W.nodes.get(id), hub = hubOf(site), inv = W.inventory[hub.id];
    const job = { id: `J-${W.seq + 1}`, site: id, action: a, by, t: W.t, hub: hub.id, status: 'dispatched', due: null };
    const pub = (topic, payload, o) => W.bus.publish(W.t, topic, payload, o);
    const travel = (speedKmh) => Math.round((hub.km / speedKmh) * 60 + 20) * MIN;
    switch (a.id) {
      case 'increase_dose': { const dose = Math.min(3.5, node.dose_mg_l + 0.8); const { ack } = pub(`aquora/${id}/doser/set`, { dose_mg_l: dose }); job.due = ack.due; job.ackOk = ack.ok; job.apply = () => { node.dose_mg_l = dose; inv.chlorine_kg = r1(inv.chlorine_kg - 0.2); }; break; }
      case 'repair_doser': case 'refill_dispenser': case 'sensor_service': {
        if (inv.crews < 1) { job.status = 'queued'; job.due = W.t + 60 * MIN; job.retry = true; break; }
        inv.crews--; pub(`aquora/hub/${hub.id}/crew/dispatch`, { site: id, task: a.id, eta_min: travel(40) / MIN }, { expectAck: false });
        job.due = W.t + travel(40); job.ackOk = true;
        job.apply = () => { inv.crews++; if (a.id === 'repair_doser') node.doser_ok = true; if (a.id === 'refill_dispenser') { node.dispenser_pct = 100; inv.chlorine_kg = r1(inv.chlorine_kg - 1.5); } if (a.id === 'sensor_service') node.sensor_fault = null; };
        break;
      }
      case 'tablets': {
        const need = Math.round((node.users / ASSUMPTIONS.household_size.value) * 10);   // 10 days: one tablet treats a 20 L jerrycan, about a household's daily drinking water
        if (inv.tablets < need) {   // not enough here: transfer from the nearest hub that has stock
          const donor = HUBS.filter((h) => h.id !== hub.id && W.inventory[h.id].tablets >= need - inv.tablets + 2000).map((h) => ({ h, d: km(hub.lat, hub.lon, h.lat, h.lon) })).sort((a, b) => a.d - b.d)[0];
          if (donor) { const k = need - inv.tablets; W.inventory[donor.h.id].tablets -= k; inv.tablets += k; say(id, 'execute', 'info', `Stock transfer: ${k.toLocaleString('en')} tablets from ${donor.h.name} to ${hub.name}.`); }
        }
        const n = Math.min(inv.tablets, need);
        if (!n) { job.ackOk = false; job.due = W.t; job.note = 'no tablets in stock'; node.tablets_until = (inv.order || W.t + 24 * 3600e3); break; }
        const trips = Math.ceil(n / 10000);   // ~10,000 tablets (about 2 kg) per courier sortie
        pub(`aquora/hub/${hub.id}/courier/dispatch`, { site: id, tablets: n, sorties: trips, eta_min: travel(72) / MIN }, { expectAck: false });
        inv.tablets -= n; job.due = W.t + travel(72) * trips; job.ackOk = true; job.note = `${n.toLocaleString('en')} tablets${n < need ? ` (partial: ${need.toLocaleString('en')} needed)` : ''}, ${trips} sortie${trips > 1 ? 's' : ''}`;
        node.tablets_until = W.t + 24 * 3600e3;
        break;
      }
      case 'lift_advisory': {
        pub('aquora/public/advisory/lift', { site: id, simulated: true }, { expectAck: false });
        job.due = W.t + 5 * MIN; job.ackOk = true; job.apply = () => { node.advisory = null; };
        break;
      }
      case 'water_truck': {
        pub(`aquora/hub/${hub.id}/tanker/dispatch`, { site: id, litres: 10000 }, { expectAck: false });
        pub('aquora/public/notice', { site: id, text: 'Water tanker: collection times announced', simulated: true }, { expectAck: false });
        job.due = W.t + travel(35); job.ackOk = true; job.apply = () => { node.truck = W.t; };
        break;
      }
      case 'sample': {
        pub(`aquora/hub/${hub.id}/sampler/dispatch`, { site: id, eta_min: travel(79) / MIN }, { expectAck: false });
        job.due = W.t + travel(79) + 25 * MIN; job.ackOk = true;
        job.apply = () => {   // the lab-grade sonde on the drone reads the real water, not the node's sensors
          const v = node.v, ec = v.tlf_ppb >= 1.3 ? Math.round(10 + 60 * (v.tlf_ppb - 1.3)) : 0, usual = v.tlf_ppb <= node.base.tlf_ppb * 1.25;
          say(id, 'execute', ec && !usual ? 'alarm' : 'info', `Drone sample: pH ${v.ph.toFixed(2)}, ${v.turbidity_ntu.toFixed(1)} NTU, ${Math.round(v.conductivity_us_cm)} µS/cm, E. coli ~${ec} CFU/100 mL (simulated)${ec && usual ? ' — usual for untreated surface water; the public advice (treat before drinking) stands' : ''}.`);
          if (node.sensor_fault) say(id, 'sense', 'watch', `Sample disagrees with the ${node.sensor_fault.metric} sensor: the sensor is at fault, not the water.`);
        };
        break;
      }
      case 'advisory': {
        const g = guidance(site);
        pub('aquora/public/advisory', { site: id, level: g.kind === 'chemical' ? 'unsafe' : 'boil', sms: g.sms.en, channels: ['sms', 'phone', 'telegram'], simulated: true }, { expectAck: false });
        W.kpi.advisories_drafted++; job.due = W.t + 5 * MIN; job.ackOk = true; job.apply = () => { node.advisory = W.t; }; job.note = 'drafted to SMS, phone line and Telegram (not sent: simulation)';
        break;
      }
      case 'switch_source': {
        pub(`aquora/${id}/valve/set`, { open: false }); const { ack } = pub(`aquora/${id}/alternate/set`, { on: true });
        job.due = ack.due; job.ackOk = ack.ok; job.apply = () => { node.alternate_in_use = true; };
        break;
      }
      default: return null;
    }
    W.jobs.push(job);
    say(id, 'execute', 'act', `${by === 'agent' ? 'Dispatched' : `Approved by ${by}, dispatched`}: ${a.label}${job.note ? ` — ${job.note}` : ''} (from ${hub.name} hub).`);
    return job;
  }

  function finish(job) {
    W.jobs = W.jobs.filter((j) => j !== job);
    if (job.retry) { job.retry = false; return execute(job.site, job.action, { by: job.by }); }
    if (!job.ackOk) {
      say(job.site, 'execute', 'alarm', job.note === 'no tablets in stock' ? 'No chlorine tablets left at any nearby hub — restock ordered; re-planning.' : `No acknowledgement from the device for "${job.action.label}" — radio link or device fault. Re-planning.`);
      W.actions.push({ ...job, status: 'failed' });
      return run(job.site, { escalate: true });
    }
    job.apply?.();
    W.bus.receive(W.t, `aquora/${job.site}/${job.action.id}/done`, { ok: true });
    const done = { ...job, status: 'done', done: W.t, verify_at: W.t + (ACTIONS[job.action.id].verify_min || 0) * MIN };
    W.actions.push(done);
    W.kpi.executed++; W.kpi.spend_usd += job.action.cost_usd || 0;
    if (job.action.cases_averted_week) { W.kpi.averted[job.site] = Math.min((W.kpi.averted[job.site] || 0) + job.action.cases_averted_week, job.action.cap ?? Infinity); W.kpi.protected.add(job.site); }
    const inc = W.incidents.get(job.site);
    if (inc && !inc.acted && ['increase_dose', 'repair_doser', 'tablets', 'advisory', 'switch_source', 'refill_dispenser'].includes(job.action.id)) { inc.acted = W.t; W.kpi.detect_to_act.push((W.t - inc.from) / MIN); }
    say(job.site, 'execute', 'ok', `Done: ${job.action.label}.`);
  }

  // the logistics agent keeps hubs stocked: below a quarter, it orders from the central store (24 h)
  function restock() {
    for (const [hid, inv] of Object.entries(W.inventory)) {
      if (inv.tablets < 5000 && !inv.order) { inv.order = W.t + 24 * 3600e3; say(null, 'execute', 'info', `Restock ordered for ${inv.name}: 20,000 tablets, 20 kg chlorine (arrives in 24 h).`); W.bus.publish(W.t, `aquora/hub/${hid}/restock`, { tablets: 20000, chlorine_kg: 20 }, { expectAck: false }); }
      if (inv.order && inv.order <= W.t) { inv.tablets += 20000; inv.chlorine_kg += 20; inv.order = null; say(null, 'execute', 'ok', `Restock delivered to ${inv.name}.`); }
    }
  }

  function checkVerifications() {
    for (const a of W.actions) {
      if (a.status !== 'done' || !a.verify_at || a.verify_at > W.t || a.verified != null) continue;
      const v = verify(a.action, W.nodes.get(a.site), a.done);
      a.verified = v.ok;
      if (v.ok) { W.kpi.verified_ok++; say(a.site, 'verify', 'ok', `Verified: ${a.action.label}. ${v.text}.`); }
      else { W.kpi.verified_fail++; say(a.site, 'verify', 'alarm', `Not effective: ${a.action.label}. ${v.text}. Escalating.`); run(a.site, { escalate: true }); }
    }
  }

  // alarms that trigger the pipeline immediately, between scheduled runs
  const alarm = (r, prev) => prev && ((r.tlf_ppb >= 1.3 && prev.tlf_ppb < 1.3) || (r.free_chlorine_mg_l != null && r.free_chlorine_mg_l < 0.2 && prev.free_chlorine_mg_l >= 0.2)
    || (r.turbidity_ntu >= 25 && prev.turbidity_ntu < 25) || (r.conductivity_us_cm >= 1500 && prev.conductivity_us_cm < 1500) || (r.level_pct != null && r.level_pct < 25 && prev.level_pct >= 25)
    || (r.ph != null && (r.ph < 5 || r.ph > 10) && prev.ph >= 5 && prev.ph <= 10) || (r.dispenser_pct != null && r.dispenser_pct < 25 && prev.dispenser_pct >= 25));

  function tick(minutes = 5) {
    world();
    const steps = Math.max(1, Math.round(minutes / 5));
    const events = SCENARIOS[W.scenario].events;
    for (let i = 0; i < steps; i++) {
      W.t += STEP;
      while (W.fired < events.length && W.start + events[W.fired].at * MIN <= W.t) {
        const ev = events[W.fired++]; applyEvent(W.nodes, ev, W.t);
        say(ev.sites.join(', '), 'scenario', 'event', `Scenario event: ${ev.note}.`);
      }
      for (const [id, n] of W.nodes) {
        const prev = n.history[n.history.length - 1], r = step(n, W.t);
        W.bus.receive(W.t, `aquora/${id}/node/telemetry`, r);
        const due = W.t - (W.lastRun.get(id) || 0) >= W.settings.run_every_min * MIN;
        if (alarm(r, prev) && W.t - (W.lastRun.get(id) || 0) >= 20 * MIN) { say(id, 'watch', 'watch', `Sensor limit crossed — running the pipeline now.`); run(id); }
        else if (due) run(id);
      }
      for (const j of [...W.jobs]) if (j.due <= W.t) finish(j);
      restock();
      checkVerifications();
    }
  }

  // ------------------------------------------------------------------ human in the loop
  function approve(apId, ok, who = 'operator') {
    world();
    const ap = W.approvals.find((a) => a.id === apId);
    if (!ap) return null;
    W.approvals = W.approvals.filter((a) => a !== ap);
    Promise.resolve(audit?.add({ kind: 'ops-approval', approval: ap.id, site: ap.site, action: ap.action.id, decision: ok ? 'approved' : 'rejected', by: who, sim_time: new Date(W.t).toISOString() })).catch(() => {});
    if (ok) execute(ap.site, ap.action, { by: who });
    else { say(ap.site, 'execute', 'info', `Rejected by ${who}: ${ap.action.label}.`); W.actions.push({ site: ap.site, action: ap.action, t: W.t, status: 'rejected' }); }
    return { ok: true };
  }

  function control({ action, speed, scenario, autonomy, run_every_min: every }) {
    world();
    if (action === 'play') W.playing = true;
    if (action === 'pause') W.playing = false;
    if (action === 'step') tick(30);
    if (action === 'reset' || scenario) { const play = W.playing; build(SCENARIOS[scenario] ? scenario : W.scenario); W.playing = play; }
    if ([1, 5, 15, 60].includes(+speed)) W.speed = +speed;
    if (['advisory', 'supervised', 'autonomous'].includes(autonomy)) { W.settings.autonomy = autonomy; say(null, 'system', 'info', `Autonomy set to ${autonomy}.`); }
    if ([15, 30, 60].includes(+every)) W.settings.run_every_min = +every;
    return state();
  }

  // the server keeps time while someone is watching (pauses itself when nobody has polled for 90 s)
  const timer = setInterval(() => { if (W?.playing) { if (Date.now() - W.lastPoll > 90e3) W.playing = false; else tick(W.speed); } }, 1000);
  timer.unref?.();

  // ------------------------------------------------------------------ views
  const KEY = ['tlf_ppb', 'turbidity_ntu', 'free_chlorine_mg_l', 'conductivity_us_cm', 'level_pct', 'ph'];
  function state(since = 0) {
    world(); W.lastPoll = Date.now();
    const sites = pilot.sites.map((s) => {
      const n = W.nodes.get(s.id), last = W.last.get(s.id), h = n.history.slice(-48);
      const pend = W.approvals.filter((a) => a.site === s.id).length, act = W.jobs.filter((j) => j.site === s.id).length;
      return { id: s.id, name: s.name, city: s.city, source_type: s.source_type, lat: s.lat, lon: s.lon, assets: n.assets.label, users: n.users, live_level: s.score.level,
        reading: h[h.length - 1], spark: Object.fromEntries(KEY.filter((k) => h[0]?.[k] != null).map((k) => [k, h.map((x) => x[k])])),
        risk: last?.sense.risk, probability: last?.sense.probability, decision: last?.decision.type, pending: pend, active: act,
        faults: last?.sense.sensor_faults.length || 0, advisory: !!n.advisory, doser_ok: n.assets.doser ? n.doser_ok : null, alternate: n.alternate_in_use };
    });
    const ev = SCENARIOS[W.scenario].events;
    const k = W.kpi;
    return {
      t: W.t, start: W.start, playing: W.playing, speed: W.speed, scenario: W.scenario, scenarios: Object.fromEntries(Object.entries(SCENARIOS).map(([key, v]) => [key, v.title])),
      timeline: ev.map((e, i) => ({ at: W.start + e.at * MIN, note: e.note, sites: e.sites, fired: i < W.fired })),
      settings: W.settings, sites, approvals: W.approvals, jobs: W.jobs.map((j) => ({ id: j.id, site: j.site, action: j.action.label, due: j.due, hub: j.hub, note: j.note || null })),
      log: W.log.filter((e) => e.seq > since).slice(-200), seq: W.seq, bus: W.bus.log.filter((m) => !m.topic.endsWith('/telemetry')).slice(-40),
      telemetry_msgs: W.bus.log.length, inventory: W.inventory,
      kpi: { executed: k.executed, spend_usd: k.spend_usd, cases_averted_week: r1(Object.values(k.averted).reduce((t, x) => t + x, 0)), people_protected: [...k.protected].reduce((t, id) => t + (W.nodes.get(id)?.users || 0), 0),
        detect_to_act_min: median(k.detect_to_act), verified_ok: k.verified_ok, verified_fail: k.verified_fail, advisories_drafted: k.advisories_drafted, pending: W.approvals.length,
        alarms: sites.filter((s) => s.risk === 'HIGH' || s.risk === 'CRITICAL').length },
      transport: W.bus.transport,
    };
  }

  function site(id) {
    world();
    const s = siteOf(id), n = W.nodes.get(id); if (!s) return null;
    return { id, name: s.name, city: s.city, source_type: s.source_type, assets: n.assets, users: n.users, live: { level: s.score.level, score: s.score.score, forecast: (s.forecast || []).slice(0, 7) },
      pipeline: W.last.get(id) || null, history: n.history.slice(-144), metrics: METRICS,
      actions: W.actions.filter((a) => a.site === id).slice(-12).map((a) => ({ action: a.action.label, status: a.status, t: a.t, verified: a.verified ?? null, by: a.by || 'agent' })),
      log: W.log.filter((e) => e.site === id).slice(-40), dose_mg_l: n.dose_mg_l, doser_ok: n.doser_ok, dispenser_pct: n.dispenser_pct != null ? Math.round(n.dispenser_pct) : null };
  }

  function runNow(id) { world(); if (id === 'all') return pilot.sites.map((s) => run(s.id, { manual: true })); return run(String(id).toUpperCase(), { manual: true }); }

  function report() {
    const st = state();
    return { generated: new Date().toISOString(), sim_time: new Date(W.t).toISOString(), scenario: SCENARIOS[W.scenario].title, autonomy: W.settings.autonomy, kpi: st.kpi,
      assumptions: ASSUMPTIONS, actions: W.actions.map((a) => ({ site: a.site, action: a.action.label, status: a.status, by: a.by || 'agent', at: new Date(a.t).toISOString(), verified: a.verified ?? null })),
      approvals_pending: W.approvals.length, inventory: W.inventory,
      note: 'Simulated devices and readings; live site data (Safety Score, forecast, rain, population). Cost and health figures are planning assumptions.' };
  }

  return { state, site, tick, control, approve, runNow, report, needsApproval, stop: () => clearInterval(timer) };
}
