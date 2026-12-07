// JalMaji Command: the administrator's view of the drone swarm.
// The server's agents (lib/command.js) plan from live data; this page flies the plan as a simulation:
// a sim clock (10×–240×), every drone's flight legs, battery and radio link, the on-board analyst's
// results (asked from the server at the moment the probe touches the water), and the approvals a person gives.
import { $, $$, api, esc, initPage, LANG, onLang, announce, IC, levelName } from '/common.js';
import { mountTheatre } from '/command-scene.js';

initPage();
const B = (en, fr) => ({ en, fr });
const tx = (o) => (o == null ? '' : typeof o === 'string' ? o : o[LANG] ?? o.en ?? '');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rad = Math.PI / 180;

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const AG = {
  watch: { name: B('Watch', 'Veille'), icon: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') },
  planner: { name: B('Planner', 'Planification'), icon: IC.map },
  fleet: { name: B('Fleet', 'Flotte'), icon: svg('<circle cx="5" cy="5" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7 7l3 3M17 7l-3 3M7 17l3-3M17 17l-3-3"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>') },
  analyst: { name: B('Analyst', 'Analyste'), icon: IC.flask },
  response: { name: B('Response', 'Réponse'), icon: IC.bell },
  human: { name: B('You', 'Vous'), icon: IC.users },
};
const TYPE = { scout: B('Scout', 'Éclaireur'), sampler: B('Sampler', 'Préleveur'), relay: B('Relay', 'Relais'), courier: B('Courier', 'Livreur') };
const PH = { parked: B('parked', 'au sol'), road: B('arriving by road', 'en route par la route'), preflight: B('pre-flight checks', 'vérifications avant vol'), takeoff: B('taking off', 'décollage'),
  outbound: B('flying out', 'vol aller'), holding: B('waiting for the scout', "attend l'éclaireur"), survey: B('camera survey', 'relevé caméra'), descending: B('descending to the water', "descente vers l'eau"),
  sampling: B('probe in the water', "sonde dans l'eau"), winch: B('winching', 'treuil'), climbing: B('climbing', 'montée'), return: B('flying home', 'retour'), landing: B('landing', 'atterrissage'),
  charging: B('charging', 'recharge'), station: B('holding the radio link', 'relais radio en place'), drop: B('dropping supplies', 'largage'), hover: B('hovering', 'vol stationnaire') };
const ALT = { scout: 150, sampler: 120, courier: 100, relay: 200 };
const HOVER_WH = { scout: 0.35, sampler: 1.0, courier: 1.2, relay: 0.15 };   // Wh per second when not cruising
const ASSAY_MIN = 25;   // on-board rapid E. coli assay (enzyme substrate), minutes

// ---------------------------------------------------------------- geometry
const kmBetween = (a, b) => { const dl = (b.lat - a.lat) * rad, dn = (b.lon - a.lon) * rad; const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dn / 2) ** 2; return 2 * 6371 * Math.asin(Math.sqrt(h)); };
const headingTo = (p, q) => Math.atan2(-(q.lat - p.lat), (q.lon - p.lon) * Math.cos(p.lat * rad));
const toward = (p, q, dkm) => { const d = kmBetween(p, q); if (d <= dkm || d < 1e-6) return { lat: q.lat, lon: q.lon }; const f = dkm / d; return { lat: p.lat + (q.lat - p.lat) * f, lon: p.lon + (q.lon - p.lon) * f }; };
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const shortName = (n) => String(n).split(' – ')[0];

// ---------------------------------------------------------------- state
let scene = null, plan = null, sites = [], paused = false, speed = 60, simMs = Date.now(), launched = false, reported = false, auto = false, soundOn = true;
const drones = new Map(), missions = new Map(), hubs = new Map(), timers = [], feedItems = [], pads = [];
const stats = { advisories: 0, deliveries: 0, labs: 0 };
let sel = null;   // { kind, id }

// ---------------------------------------------------------------- sound (tiny Web Audio blips; off with the speaker button)
let ac = null;
function beep(f, ms, gain = 0.03, at = 0, type = 'sine') {
  if (!soundOn) return;
  try { ac ||= new (window.AudioContext || window.webkitAudioContext)(); const t0 = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(f[0], t0); if (f[1]) o.frequency.exponentialRampToValueAtTime(f[1], t0 + ms / 1000);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000); o.connect(g).connect(ac.destination); o.start(t0); o.stop(t0 + ms / 1000 + 0.02); } catch { /* no audio */ }
}
const SND = { msg: () => beep([1180], 50, 0.012), approve: () => { beep([660], 140, 0.04); beep([990], 180, 0.04, 0.14); }, takeoff: () => beep([180, 520], 700, 0.025, 0, 'sawtooth'), good: () => { beep([784], 120, 0.03); beep([1046], 160, 0.03, 0.12); }, bad: () => { beep([392], 220, 0.035, 0, 'triangle'); beep([311], 260, 0.035, 0.2, 'triangle'); } };

// ---------------------------------------------------------------- agent feed
const lastSpoke = {};
function feed(agent, msg, kind = 'info', { quiet = false } = {}) {
  const it = { agent, msg, kind, at: simMs };
  feedItems.push(it); if (feedItems.length > 220) feedItems.shift();
  lastSpoke[agent] = performance.now();
  $('#feed').insertAdjacentHTML('beforeend', feedHtml(it));
  const f = $('#feed'); while (f.children.length > 220) f.firstChild.remove();
  f.scrollTop = f.scrollHeight;
  if (!quiet) SND.msg();
  if (kind === 'decision' || kind === 'bad' || kind === 'good') announce(`${tx(AG[agent].name)}: ${tx(msg)}`);
}
const feedHtml = (it) => `<li class="k-${it.kind}"><span class="av a-${it.agent}">${AG[it.agent].icon}</span><div><div class="who">${esc(tx(AG[it.agent].name))}<time>${hhmm(it.at)}</time></div><p>${esc(tx(it.msg))}</p></div></li>`;
function renderFeed() { $('#feed').innerHTML = feedItems.map(feedHtml).join(''); $('#feed').scrollTop = 1e9; }
function renderAgentsKey() {
  const now = performance.now();
  $('#agents-key').innerHTML = ['watch', 'planner', 'fleet', 'analyst', 'response'].map((a) => `<li class="${now - (lastSpoke[a] || -1e9) < 2500 ? 'busy' : ''}"><span class="av a-${a}">${AG[a].icon}</span>${esc(tx(AG[a].name))}</li>`).join('');
}

// ---------------------------------------------------------------- approvals (human in the loop)
let apvN = 0;
function approval({ agent = 'response', title, body = [], sms = null, options = [], onApprove, onHold }) {
  const id = `apv${++apvN}`;
  const el = document.createElement('div'); el.className = 'apv'; el.id = id;
  const draw = () => {
    if (el.classList.contains('done')) return;
    el.innerHTML = `<h3><span class="av a-${agent}">${AG[agent].icon}</span>${esc(tx(title))}</h3>${body.map((b) => `<p>${esc(tx(b))}</p>`).join('')}
      ${sms ? `<div class="sms">${esc(tx(sms))}</div>` : ''}
      ${options.map((o, k) => `<label><input type="checkbox" data-k="${k}" ${o.checked !== false ? 'checked' : ''}> <span>${esc(tx(o.label))}</span></label>`).join('')}
      <div class="row"><button type="button" class="ok">${LANG === 'fr' ? 'Approuver' : 'Approve'}</button><button type="button" class="no">${LANG === 'fr' ? 'Attendre' : 'Hold'}</button></div>`;
    $('.ok', el).onclick = () => { const keys = $$('input[data-k]', el).filter((i) => i.checked).map((i) => options[+i.dataset.k].key); close(LANG === 'fr' ? 'Approuvé' : 'Approved'); onApprove?.(keys); };
    $('.no', el).onclick = () => { close(LANG === 'fr' ? 'En attente' : 'On hold'); onHold?.(); };
  };
  const close = (word) => { el.classList.add('done'); el.innerHTML = `<h3><span class="av a-human">${AG.human.icon}</span>${esc(word)} · ${esc(tx(title))}</h3>`; setTimeout(() => el.remove(), 9000); };
  el.redraw = draw; draw();
  $('#approvals').prepend(el); SND.approve();
  return el;
}

// ---------------------------------------------------------------- drones: flight legs
function drain(d, wh) { d.wh += wh; d.battery = Math.max(0, d.battery - (wh / d.battery_wh) * 100); }
function step(d, dt) {
  let guard = 0;
  while (dt > 1e-6 && d.legs.length && guard++ < 30) {
    const L = d.legs[0];
    if (!L.started) { L.started = true; L.t = 0; L.onStart?.(d); }
    let used = 0, done = false;
    switch (L.k) {
      case 'call': L.fn(d); done = true; break;
      case 'wait': used = Math.min(dt, L.dur - L.t); L.t += used; done = L.t >= L.dur - 1e-6; break;
      case 'until': if (L.test()) done = true; else used = dt; break;
      case 'alt': { const v = L.rate || 4, need = Math.abs(L.to - d.alt) / v; used = Math.min(dt, need); d.alt += Math.sign(L.to - d.alt) * v * used; if (used >= need - 1e-6) { d.alt = L.to; done = true; } break; }
      case 'fly': {
        const v = d.cruise_ms / 1000, dist = kmBetween(d, L.to), need = dist / v; used = Math.min(dt, need);
        if (dist > 0.01) d.heading = headingTo(d, L.to);
        const p = toward(d, L.to, v * used); d.lat = p.lat; d.lon = p.lon; d.km += v * used; drain(d, v * used * d.wh_per_km);
        done = used >= need - 1e-6; break;
      }
      case 'orbit': {
        used = Math.min(dt, L.dur - L.t); L.t += used;
        const a = (L.t / L.dur) * Math.PI * 4, p = { lat: L.c.lat + L.r * Math.sin(a), lon: L.c.lon + (L.r * Math.cos(a)) / Math.cos(L.c.lat * rad) };
        d.heading = headingTo(d, p); const mv = kmBetween(d, p); d.lat = p.lat; d.lon = p.lon; d.km += mv; drain(d, mv * d.wh_per_km);
        done = L.t >= L.dur - 1e-6; break;
      }
      case 'winch': used = Math.min(dt, L.dur - L.t); L.t += used; d.winch = L.dir > 0 ? L.t / L.dur : 1 - L.t / L.dur; done = L.t >= L.dur - 1e-6; break;
      case 'charge': { const r = 100 / 1800, need = (100 - d.battery) / r; used = Math.min(dt, need); d.battery = Math.min(100, d.battery + r * used); done = d.battery >= 99.999; break; }
      default: done = true;
    }
    if (d.alt > 0.5 && !['fly', 'orbit', 'charge', 'call'].includes(L.k)) drain(d, used * HOVER_WH[d.type]);
    if (d.alt > 0.5) d.air += used;
    if (done) { d.legs.shift(); L.onEnd?.(d); }
    dt -= used;
    if (!done && used === 0) break;
  }
  d.phase = d.legs[0]?.ph || (d.alt > 0.5 ? 'hover' : 'parked');
}
const busy = (d) => d.legs.some((l) => l.k !== 'charge');
const homeLegs = (d, extra = {}) => [
  { k: 'fly', to: d.home, ph: 'return', ...extra },
  { k: 'alt', to: 0, rate: 3, ph: 'landing' },
  { k: 'call', fn: () => { scene.flashHub(d.hub); scene.clearTrail(d.id); d.heading = 0; } },
  { k: 'charge', ph: 'charging' },
];

// ---------------------------------------------------------------- missions
function launch(m) {
  if (m.state !== 'planned') return;
  const sampler = drones.get(m.drones.sampler);
  if (!sampler || busy(sampler)) { m.state = 'queued'; m.hold = B('waiting for a free sampler', 'attend un préleveur libre'); return; }
  const scout = m.drones.scout && drones.get(m.drones.scout), relay = m.drones.relay && drones.get(m.drones.relay);
  m.useScout = scout && !busy(scout) ? scout : null; m.useRelay = relay && !busy(relay) ? relay : null;
  if (m.drones.relay && !m.useRelay) m.link = 'store_forward';
  m.state = 'launched'; m.t_launch = simMs; m.pct = 2;
  const site = { lat: m.site.lat, lon: m.site.lon };

  if (m.useRelay) {
    const r = m.useRelay, mid = { lat: (sampler.home.lat + site.lat) / 2, lon: (sampler.home.lon + site.lon) / 2 };
    r.legs = [{ k: 'wait', dur: 30, ph: 'preflight' }, { k: 'alt', to: ALT.relay, rate: 5, ph: 'takeoff' }, { k: 'fly', to: mid, ph: 'outbound' },
      { k: 'call', fn: () => { scene.setLink(`${r.id}-h`, scene.dronePos(r.id), scene.hubPos(sampler.hub)); scene.setLink(`${r.id}-s`, scene.dronePos(r.id), scene.dronePos(sampler.id));
        feed('fleet', B(`${r.id} on station between ${hubs.get(sampler.hub).name} and ${shortName(m.site.name)}: radio link relayed.`, `${r.id} en position entre ${hubs.get(sampler.hub).name} et ${shortName(m.site.name)} : liaison radio relayée.`), 'info'); } },
      { k: 'until', test: () => m.release, ph: 'station' },
      { k: 'call', fn: () => { scene.setLink(`${r.id}-h`); scene.setLink(`${r.id}-s`); } }, ...homeLegs(r)];
  }
  if (m.useScout) {
    const s = m.useScout;
    s.legs = [{ k: 'wait', dur: 30, ph: 'preflight' }, { k: 'alt', to: ALT.scout, rate: 5, ph: 'takeoff' }, { k: 'fly', to: site, ph: 'outbound' },
      { k: 'call', fn: () => { s.scanning = true; scene.scanSite(m.site_id, true); feed('fleet', B(`${s.id} over ${shortName(m.site.name)}: multispectral survey of the reach.`, `${s.id} au-dessus de ${shortName(m.site.name)} : relevé multispectral du tronçon.`), 'info', { quiet: true }); } },
      { k: 'orbit', c: site, r: 0.02, dur: 300, ph: 'survey' },
      { k: 'call', fn: () => { s.scanning = false; scene.scanSite(m.site_id, false); m.surveyDone = true;
        feed('analyst', m.survey?.note || B('Survey done: sample point chosen.', 'Relevé terminé : point de prélèvement choisi.'), 'flag'); } }, ...homeLegs(s)];
  }
  const w = sampler;
  w.legs = [
    { k: 'wait', dur: 45, ph: 'preflight' },
    { k: 'call', fn: () => { scene.flashHub(w.hub); SND.takeoff(); feed('fleet', B(`${w.id} airborne from ${hubs.get(w.hub).name} to ${shortName(m.site.name)} (${Math.round(m.dist_km)} km).`, `${w.id} décolle de ${hubs.get(w.hub).name} vers ${shortName(m.site.name)} (${Math.round(m.dist_km)} km).`), 'info'); } },
    { k: 'alt', to: ALT.sampler, rate: 4, ph: 'takeoff' },
    { k: 'fly', to: site, ph: 'outbound' },
    { k: 'call', fn: () => { if (m.useScout && !m.surveyDone) feed('fleet', B(`${w.id} holding at 120 m until ${m.useScout.id} picks the sample point.`, `${w.id} en attente à 120 m jusqu'à ce que ${m.useScout.id} choisisse le point de prélèvement.`), 'info', { quiet: true }); } },
    { k: 'until', test: () => !m.useScout || m.surveyDone, ph: 'holding' },
    { k: 'alt', to: 8, rate: 3, ph: 'descending' },
    { k: 'call', fn: () => startDip(m, w) },
    { k: 'winch', dir: 1, dur: 20, ph: 'winch' },
    { k: 'wait', dur: 120, ph: 'sampling', onEnd: () => scene.ripple(m.site_id, false) },
    { k: 'winch', dir: -1, dur: 25, ph: 'winch' },
    { k: 'call', fn: () => dipDone(m, w) },
    { k: 'alt', to: ALT.sampler, rate: 4, ph: 'climbing' },
    { k: 'fly', to: w.home, ph: 'return' },
    { k: 'call', fn: () => { m.release = true; } },
    { k: 'alt', to: 0, rate: 3, ph: 'landing' },
    { k: 'call', fn: () => { scene.flashHub(w.hub); scene.clearTrail(w.id); m.landed = true; if (m.link === 'store_forward' && m.result) feed('fleet', B(`${w.id} back in range: data uploaded.`, `${w.id} de retour à portée : données transmises.`)); stats.labs += m.labRouted ? 1 : 0; } },
    { k: 'charge', ph: 'charging' },
  ];
}

function startDip(m, w) {
  m.t_dip = simMs; scene.ripple(m.site_id, true);
  feed('fleet', B(`${w.id} hovering 8 m over the water at ${shortName(m.site.name)}: probe down, bottles filling.`, `${w.id} en vol stationnaire à 8 m au-dessus de l'eau à ${shortName(m.site.name)} : sonde descendue, flacons en remplissage.`), 'info', { quiet: true });
  m.sampleP = api('/api/command/sample', { method: 'POST', body: { site_id: m.site_id, drone_id: w.id } }).then((r) => { m.result = r; }, (e) => { m.err = e.message; });
  timers.push({ at: simMs + ASSAY_MIN * 60e3, fn: () => finalize(m) });
}
function dipDone(m, w) {
  const go = () => {
    if (!m.result) { feed('analyst', B(`No result from the on-board analyser (${m.err || 'timeout'}). Bottles kept for the lab.`, `Pas de résultat de l'analyseur embarqué (${m.err || 'délai'}). Flacons gardés pour le laboratoire.`), 'warn'); return; }
    feed('analyst', m.result.explain[0], 'info');
    feed('analyst', m.result.explain[2], m.result.agreement.agrees === false ? 'warn' : 'info', { quiet: true });
    feed('analyst', B(`E. coli assay incubating on board: result in about ${ASSAY_MIN} min.`, `Test E. coli en incubation à bord : résultat dans environ ${ASSAY_MIN} min.`), 'info', { quiet: true });
  };
  if (m.result || m.err) go(); else m.sampleP.then(go);
  if (m.link === 'store_forward') feed('fleet', B(`${w.id} out of radio range: results stored on board.`, `${w.id} hors de portée radio : résultats gardés à bord.`), 'info', { quiet: true });
}
function finalize(m) {
  if (!m.result) { if (!m.err) timers.push({ at: simMs + 60e3, fn: () => finalize(m) }); return; }
  const r = m.result; m.analysed = true; m.t_verdict = simMs;
  feed('analyst', r.explain[1], r.readings.ecoli_cfu_100ml > 0 ? 'bad' : 'good');
  feed('analyst', r.explain[3], ['boil', 'unsafe'].includes(r.after.level) ? 'bad' : 'good');
  (['boil', 'unsafe'].includes(r.after.level) ? SND.bad : SND.good)();
  scene.setLevel(m.site_id, r.after.level, true);
  const s = sites.find((x) => x.id === m.site_id); if (s) { s.verified = r.after; }
  respond(m);
}

function respond(m) {
  const r = m.result, resp = r.response, site = m.site;
  if (!resp.needs_approval) { feed('response', B(`${shortName(site.name)}: result recorded for the district; no public action needed.`, `${shortName(site.name)} : résultat enregistré pour le district ; aucune action publique.`), 'info'); m.done = true; return; }
  const acts = resp.actions;
  const doCourier = (a) => { if (a) dispatchCourier(m, a.tablets); };
  const doLab = () => { m.labRouted = true; feed('response', B(`Sealed bottles from ${shortName(site.name)} routed to the regional reference lab (Centre Pasteur du Cameroun) for confirmation.`, `Flacons scellés de ${shortName(site.name)} envoyés au laboratoire de référence (Centre Pasteur du Cameroun) pour confirmation.`), 'info'); };
  const doAdvisory = () => { stats.advisories++; feed('response', B(`Advisory issued for ${shortName(site.name)} (simulation: no SMS was sent). Draft: “${resp.sms.en}”`, `Avis émis pour ${shortName(site.name)} (simulation : aucun SMS envoyé). Texte : « ${resp.sms.fr} »`), 'decision'); };
  const advisory = acts.find((a) => a.kind === 'advisory'), courier = acts.find((a) => a.kind === 'courier'), lab = acts.find((a) => a.kind === 'lab');
  const body = [B(`Drone result: ${levelWord(r.after.level, 'en')} (Safety Score ${Math.round(r.before.score)} → ${Math.round(r.after.score)}).`, `Résultat drone : ${levelWord(r.after.level, 'fr')} (score ${Math.round(r.before.score)} → ${Math.round(r.after.score)}).`)];
  if (auto) {
    feed('response', B('Autonomous mode: delivery and lab routing approved automatically. A public warning still needs a person.', 'Mode autonome : livraison et laboratoire approuvés automatiquement. Un avis public demande toujours une personne.'), 'info');
    doCourier(courier); doLab();
    approval({ title: advisory.title, body, sms: resp.sms, onApprove: () => { doAdvisory(); feed('human', B('Approved the public advisory.', "Avis public approuvé."), 'decision'); m.done = true; },
      onHold: () => { feed('human', B('Held the advisory: waiting for the lab.', "Avis suspendu : en attente du laboratoire."), 'warn'); m.done = true; } });
  } else {
    feed('response', B(`${shortName(site.name)} needs action. Proposal sent to the operator.`, `${shortName(site.name)} demande une action. Proposition envoyée à l'opérateur.`), 'decision');
    approval({ title: advisory.title, body, sms: resp.sms, options: acts.map((a) => ({ key: a.kind, label: a.title })),
      onApprove: (keys) => { feed('human', B(`Approved: ${keys.length} of ${acts.length} actions.`, `Approuvé : ${keys.length} actions sur ${acts.length}.`), 'decision');
        if (keys.includes('advisory')) doAdvisory(); if (keys.includes('courier')) doCourier(courier); if (keys.includes('lab')) doLab(); m.done = true; },
      onHold: () => { feed('human', B(`Held all actions for ${shortName(site.name)}.`, `Toutes les actions suspendues pour ${shortName(site.name)}.`), 'warn'); m.done = true; } });
  }
}
const levelWord = (l, lang) => (lang === 'fr' ? { safe: 'sûr', caution: 'prudence', boil: 'à faire bouillir', unsafe: 'ne pas boire' } : { safe: 'safe', caution: 'use with care', boil: 'boil first', unsafe: 'do not drink' })[l] || l;

function dispatchCourier(m, tablets) {
  const site = { lat: m.site.lat + 0.012, lon: m.site.lon + 0.01 };   // the health centre next to the water point
  const c = [...drones.values()].filter((d) => d.type === 'courier' && !busy(d) && d.battery > 60 && kmBetween(d.home, site) <= d.radius_km)
    .sort((a, b) => kmBetween(a.home, site) - kmBetween(b.home, site))[0];
  if (!c) { feed('fleet', B(`No courier drone within ${70} km of ${shortName(m.site.name)}: the tablets go by road from the district store.`, `Aucun drone livreur à moins de 70 km de ${shortName(m.site.name)} : les comprimés partent par la route.`), 'warn'); return; }
  m.courier = c.id; c.carrying = true; m.courierActive = true;
  feed('fleet', B(`${c.id} loading ${tablets} chlorine tablets for ${m.site.city} (${Math.round(kmBetween(c.home, site))} km).`, `${c.id} charge ${tablets} comprimés de chlore pour ${m.site.city} (${Math.round(kmBetween(c.home, site))} km).`), 'info');
  c.legs = [{ k: 'wait', dur: 40, ph: 'preflight' }, { k: 'call', fn: () => SND.takeoff() }, { k: 'alt', to: ALT.courier, rate: 4, ph: 'takeoff' }, { k: 'fly', to: site, ph: 'outbound' },
    { k: 'alt', to: 25, rate: 3, ph: 'descending' },
    { k: 'call', fn: () => { c.carrying = false; scene.drop(site.lat, site.lon); stats.deliveries++; feed('fleet', B(`${c.id} dropped the tablets at the health centre in ${m.site.city}.`, `${c.id} a largué les comprimés au centre de santé de ${m.site.city}.`), 'good'); } },
    { k: 'wait', dur: 15, ph: 'drop' }, { k: 'alt', to: ALT.courier, rate: 4, ph: 'climbing' }, ...homeLegs(c),
  ];
  c.legs.splice(c.legs.length - 1, 0, { k: 'call', fn: () => { m.courierActive = false; } });
}

// ---------------------------------------------------------------- forward pad (a person decides)
function proposePad(p) {
  const covers = p.covers.map((id) => shortName(missions.get([...missions.keys()].find((k) => missions.get(k).site_id === id))?.site.name || id));
  approval({ agent: 'planner', title: B(`Open a forward pad at ${p.at.name}`, `Ouvrir une base avancée à ${p.at.name}`),
    body: [B(`A truck brings ${p.fleet.length} drones (${p.fleet.join(', ')}) in about 45 min. Covers: ${covers.join(', ')}.`, `Un camion apporte ${p.fleet.length} drones en 45 min environ. Couvre : ${covers.join(', ')}.`)],
    onApprove: () => openPad(p), onHold: () => feed('human', B(`Kept ${p.at.name} closed: a field team will go instead.`, `${p.at.name} reste fermé : une équipe de terrain ira.`), 'warn') });
}
async function openPad(p) {
  feed('human', B(`Approved the forward pad at ${p.at.name}.`, `Base avancée approuvée à ${p.at.name}.`), 'decision');
  pads.push(p.pad);
  try {
    const np = await api(`/api/command/plan?pads=${pads.join(',')}`);
    const hub = np.hubs.find((h) => h.id === p.pad); if (!hub) return;
    hubs.set(hub.id, hub); scene.addHub(hub, { forward: true });
    np.fleet.filter((d) => d.hub === hub.id).forEach((d, k, arr) => addDroneState(d, hub, k, arr.length, [{ k: 'wait', dur: 45 * 60, ph: 'road' }]));
    feed('planner', B(`Forward pad ${hub.name} set up. Drones arrive by road in about 45 min.`, `Base avancée ${hub.name} installée. Les drones arrivent par la route dans 45 min environ.`), 'decision');
    for (const nm of np.missions) {
      const old = [...missions.values()].find((x) => x.site_id === nm.site_id);
      if (!old || old.state !== 'out_of_range' || nm.status !== 'go') continue;
      Object.assign(old, { ...nm, id: old.id, state: 'planned', readyAt: simMs + 46 * 60e3, hold: B('drones on the road', 'drones sur la route') });
      feed('planner', B(`${old.id} ${shortName(nm.site.name)} re-planned from ${hub.name}: ${Math.round(nm.dist_km)} km${nm.drones.relay ? `, ${nm.drones.relay} relays the link` : ''}.`, `${old.id} ${shortName(nm.site.name)} replanifié depuis ${hub.name} : ${Math.round(nm.dist_km)} km${nm.drones.relay ? `, ${nm.drones.relay} relaie la liaison` : ''}.`), 'decision');
    }
    renderMissions(true);
  } catch (e) { feed('planner', B(`Could not re-plan: ${e.message}`, `Replanification impossible : ${e.message}`), 'warn'); }
}

// ---------------------------------------------------------------- the clock
function tick(dtReal) {
  if (!paused && plan) {
    const sdt = dtReal * speed;
    simMs += sdt * 1000;
    timers.sort((a, b) => a.at - b.at);
    while (timers.length && timers[0].at <= simMs) timers.shift().fn();
    for (const d of drones.values()) step(d, sdt);
    if (launched) for (const m of missions.values()) {
      if (m.state === 'planned' && (!m.readyAt || simMs >= m.readyAt) && m.status === 'go' && !m.waitTimer) launch(m);
      if (m.state === 'queued') { const w = [...drones.values()].find((d) => d.type === 'sampler' && d.hub === m.hub && !busy(d) && d.battery >= 80);
        if (w) { m.drones = { sampler: w.id, scout: null, relay: null }; m.link = m.dist_km > 40 ? 'store_forward' : 'direct'; m.state = 'planned'; m.status = 'go'; launch(m); } }
      if (m.state === 'launched' && m.err && !m.result && m.landed) { m.state = 'hold'; m.hold = B('on-board analysis failed: bottles go to the lab', 'analyse embarquée échouée : flacons au laboratoire'); }
      if (m.state === 'launched' && m.analysed && m.landed && m.done !== false && !m.courierActive && (m.done || !m.result?.response.needs_approval)) m.state = 'done';
      progress(m);
    }
    if (launched && !reported && [...missions.values()].every((m) => !['launched', 'queued'].includes(m.state) && !(m.state === 'planned' && m.readyAt)) && [...missions.values()].some((m) => m.state === 'done')) { reported = true; setTimeout(showReport, 1200); }
  }
  for (const d of drones.values()) scene.setDrone(d.id, { lat: d.lat, lon: d.lon, alt: d.alt, heading: d.heading, winch: d.winch, scanning: d.scanning, flying: d.alt > 0.5, carrying: d.carrying });
}
function progress(m) {
  const w = drones.get(m.drones?.sampler); if (!w || m.state !== 'launched') { if (m.state === 'done') m.pct = 100; return; }
  const ph = w.phase, frac = (a, b) => Math.max(0, Math.min(1, 1 - kmBetween(w, b) / Math.max(0.1, kmBetween(a, b))));
  m.pct = { preflight: 3, takeoff: 6, holding: 40, descending: 42, winch: 47, sampling: 50, climbing: 62, landing: 95, charging: 99, parked: 99 }[ph] ?? m.pct;
  if (ph === 'outbound') m.pct = 6 + 34 * frac(w.home, m.site); if (ph === 'return') m.pct = 62 + 32 * frac(m.site, w.home);
  if (ph === 'sampling') { const L = w.legs[0]; m.pct = 50 + 10 * (L.t / L.dur); }
}

// ---------------------------------------------------------------- rendering: fleet, detail, missions
let fleetKey = '';
function renderFleet() {
  const key = `${[...hubs.keys()].join()}|${drones.size}|${LANG}`;
  if (key !== fleetKey) {
    fleetKey = key;
    $('#fleet').innerHTML = [...hubs.values()].map((h) => {
      const ds = [...drones.values()].filter((d) => d.hub === h.id), w = plan.weather?.[h.id];
      const wtxt = !w ? (h.forward ? `<em class="caution">${LANG === 'fr' ? 'AVANCÉE' : 'FORWARD'}</em>` : '') : !w.go ? `<em class="nofly">${LANG === 'fr' ? 'VOL INTERDIT' : 'NO-FLY'}</em>` : `<em class="${w.caution ? 'caution' : ''}">${Math.round(w.gust_ms ?? 0)} m/s · ${w.visibility_m != null ? Math.round(w.visibility_m / 1000) + ' km' : '–'}</em>`;
      return `<div class="hubg"><h4>${esc(h.name)}${wtxt}</h4>${ds.map((d) => `<button type="button" class="dr" data-drone="${d.id}"><i class="dot t-${d.type}"></i><b>${d.id}</b><span class="ph"></span><span class="bt"><i></i></span></button>`).join('')}</div>`;
    }).join('');
  }
  for (const d of drones.values()) {
    const row = $(`#fleet [data-drone="${d.id}"]`); if (!row) continue;
    row.classList.toggle('sel', sel?.id === d.id);
    const ph = row.children[2], txt = tx(PH[d.phase] || d.phase); if (ph.textContent !== txt) ph.textContent = txt; ph.classList.toggle('air', d.alt > 0.5);
    const bar = row.children[3].firstChild; bar.style.width = `${d.battery.toFixed(0)}%`; bar.style.background = d.battery < 25 ? '#ff6b6b' : d.battery < 50 ? '#ffd27a' : '#6ee7a0';
  }
  const air = [...drones.values()].filter((d) => d.alt > 0.5).length;
  $('#fleet-sum').textContent = LANG === 'fr' ? `${drones.size} drones · ${air} en vol` : `${drones.size} drones · ${air} flying`;
}
const sensor = (k, v, unit, cls = '') => `<div class="${cls}"><b>${v}</b><span>${esc(k)}${unit ? ` · ${unit}` : ''}</span></div>`;
function liveReading(m) {
  // the probe settles over the dip: values converge on the final reading
  const r = m.result?.readings; if (!r) return null;
  const w = drones.get(m.drones.sampler), L = w?.legs[0];
  const settle = m.analysed || !L || L.ph !== 'sampling' ? 1 : Math.min(1, 0.25 + L.t / L.dur);
  const j = (v, amp) => +(v + (1 - settle) * amp * Math.sin(simMs / 3000 + v)).toFixed(1);
  return { ph: j(r.ph, 0.4), turbidity_ntu: j(r.turbidity_ntu, r.turbidity_ntu * 0.4), conductivity_us_cm: Math.round(j(r.conductivity_us_cm, r.conductivity_us_cm * 0.15)), water_temp_c: j(r.water_temp_c, 0.8), dissolved_oxygen_mg_l: j(r.dissolved_oxygen_mg_l, 0.8), settle };
}
function renderDetail() {
  const el = $('#detail');
  if (!sel) {
    const ms = [...missions.values()], n = (s) => ms.filter((m) => m.state === s).length;
    el.innerHTML = `<h3>${LANG === 'fr' ? 'Sortie' : 'Sortie'}</h3><p class="sub">${launched ? (LANG === 'fr' ? 'En cours' : 'In progress') : (LANG === 'fr' ? 'Prête à lancer' : 'Ready to launch')}</p>
      <dl class="kv"><dt>${LANG === 'fr' ? 'Missions prêtes' : 'Missions ready'}</dt><dd>${ms.filter((m) => m.status === 'go').length}</dd><dt>${LANG === 'fr' ? 'En vol' : 'In flight'}</dt><dd>${n('launched')}</dd><dt>${LANG === 'fr' ? 'Terminées' : 'Done'}</dt><dd>${n('done')}</dd>
      <dt>${LANG === 'fr' ? 'Au sol (météo / portée)' : 'Grounded (weather / range)'}</dt><dd>${ms.filter((m) => ['hold', 'out_of_range'].includes(m.state)).length}</dd></dl>
      <p class="empty">${LANG === 'fr' ? 'Cliquez sur un drone pour le suivre, ou sur un point d’eau.' : 'Click a drone to follow it, or a water point.'}</p>`;
    return;
  }
  if (sel.kind === 'drone') {
    const d = drones.get(sel.id); if (!d) return;
    const m = [...missions.values()].find((x) => x.state === 'launched' && (x.drones?.sampler === d.id || x.useScout?.id === d.id || x.useRelay?.id === d.id)) || [...missions.values()].find((x) => x.courier === d.id && x.courierActive);
    const hub = hubs.get(d.hub), dist = kmBetween(d, d.home);
    const relayed = m?.useRelay && d.type === 'sampler', link = dist < 2 ? (LANG === 'fr' ? 'base' : 'at base') : dist <= 40 ? (LANG === 'fr' ? 'directe' : 'direct') : relayed ? (LANG === 'fr' ? `via ${m.useRelay.id}` : `via ${m.useRelay.id}`) : d.type === 'relay' ? (LANG === 'fr' ? 'relais' : 'relay') : (LANG === 'fr' ? 'autonome (hors portée)' : 'autonomous (out of range)');
    const bc = d.battery < 25 ? 'crit' : d.battery < 50 ? 'low' : '';
    let sens = '';
    if (d.type === 'sampler' && m) {
      const lr = liveReading(m), r = m.result;
      if (lr) sens = `<div class="sens">${sensor('pH', lr.ph)}${sensor(LANG === 'fr' ? 'Turbidité' : 'Turbidity', lr.turbidity_ntu, 'NTU', lr.turbidity_ntu > 25 ? 'bad' : '')}${sensor(LANG === 'fr' ? 'Conductivité' : 'Conductivity', lr.conductivity_us_cm, 'µS/cm')}${sensor(LANG === 'fr' ? 'Température' : 'Temperature', lr.water_temp_c, '°C')}${sensor(LANG === 'fr' ? 'Oxygène' : 'Oxygen', lr.dissolved_oxygen_mg_l, 'mg/L', lr.dissolved_oxygen_mg_l < 5 ? 'bad' : '')}
        ${m.analysed ? sensor('E. coli', r.readings.ecoli_cfu_100ml, 'CFU/100 mL', r.readings.ecoli_cfu_100ml > 0 ? 'bad' : 'ok') : sensor('E. coli', m.t_dip ? `${Math.max(0, Math.ceil(ASSAY_MIN - (simMs - m.t_dip) / 60e3))} min` : '…', LANG === 'fr' ? 'incubation' : 'incubating', 'pending')}</div>`;
      else if (m.t_dip) sens = `<p class="empty">${LANG === 'fr' ? 'Sonde en cours…' : 'Probe settling…'}</p>`;
    }
    el.innerHTML = `<h3><i class="dot t-${d.type}"></i>${d.id} <span class="chip">${esc(tx(TYPE[d.type]))}</span></h3>
      <p class="sub">${esc(hub?.name || d.hub)} · ${esc(tx(PH[d.phase] || d.phase))}${m ? ` · ${m.id} ${esc(shortName(m.site.name))}` : ''}</p>
      <dl class="kv"><dt>${LANG === 'fr' ? 'Altitude' : 'Altitude'}</dt><dd>${Math.round(d.alt)} m</dd><dt>${LANG === 'fr' ? 'Vitesse' : 'Speed'}</dt><dd>${['outbound', 'return', 'survey'].includes(d.phase) ? d.cruise_ms : 0} m/s</dd>
      <dt>${LANG === 'fr' ? 'Distance de la base' : 'From base'}</dt><dd>${dist.toFixed(1)} km</dd><dt>${LANG === 'fr' ? 'Liaison' : 'Link'}</dt><dd>${esc(link)}</dd>
      <dt>${LANG === 'fr' ? 'Vol total' : 'Flown'}</dt><dd>${d.km.toFixed(1)} km</dd><dt>${LANG === 'fr' ? 'Batterie' : 'Battery'}</dt><dd>${d.battery.toFixed(0)}%</dd></dl>
      <div class="batt ${bc}"><i style="width:${d.battery.toFixed(0)}%"></i></div>
      <p class="sub" style="margin-top:.45rem">${esc(tx(d.payload))}</p>${sens}`;
    return;
  }
  if (sel.kind === 'site') {
    const s = sites.find((x) => x.id === sel.id); if (!s) return;
    const m = [...missions.values()].find((x) => x.site_id === s.id);
    const v = s.verified;
    el.innerHTML = `<h3><i class="bar l-${v ? v.level : s.level}"></i>${esc(shortName(s.name))}</h3><p class="sub">${esc(s.city)} · ${esc(s.source_type)} · ${(s.population_served || 0).toLocaleString(LANG === 'fr' ? 'fr-FR' : 'en-GB')} ${LANG === 'fr' ? 'personnes' : 'people'}</p>
      <dl class="kv"><dt>${LANG === 'fr' ? 'Score (données en direct)' : 'Score (live data)'}</dt><dd>${Math.round(s.score)} · ${esc(levelName(s.level))}</dd>
      ${v ? `<dt>${LANG === 'fr' ? 'Après le drone' : 'After the drone'}</dt><dd>${Math.round(v.score)} · ${esc(levelName(v.level))}</dd>` : ''}
      ${m ? `<dt>Mission</dt><dd>${m.id} · ${esc(stateWord(m))}</dd><dt>${LANG === 'fr' ? 'Priorité' : 'Priority'}</dt><dd>${m.priority}</dd>` : `<dt>Mission</dt><dd>${LANG === 'fr' ? 'pas cette sortie' : 'not this sortie'}</dd>`}</dl>
      ${m ? `<ul class="why">${m.reasons.map((r) => `<li>${esc(tx(r))}</li>`).join('')}</ul>` : ''}${m?.hold && ['hold', 'out_of_range', 'queued'].includes(m.state) ? `<p class="sub" style="color:#ffb4b4">${esc(tx(m.hold))}</p>` : ''}`;
    return;
  }
  if (sel.kind === 'hub') {
    const h = hubs.get(sel.id), w = plan.weather?.[sel.id]; if (!h) return;
    const ds = [...drones.values()].filter((d) => d.hub === h.id);
    el.innerHTML = `<h3>${esc(h.name)} <span class="chip">${h.id}</span></h3><p class="sub">${h.forward ? (LANG === 'fr' ? 'Base avancée' : 'Forward pad') : (LANG === 'fr' ? 'Base de drones (aérodrome)' : 'Drone hub (airfield)')} · ${ds.length} drones</p>
      ${w ? `<dl class="kv"><dt>${LANG === 'fr' ? 'Vent / rafales' : 'Wind / gusts'}</dt><dd>${w.wind_ms ?? '–'} / ${w.gust_ms ?? '–'} m/s</dd><dt>${LANG === 'fr' ? 'Rafales 6 h' : 'Gusts next 6 h'}</dt><dd>${w.gust_6h_ms ?? '–'} m/s</dd><dt>${LANG === 'fr' ? 'Visibilité' : 'Visibility'}</dt><dd>${w.visibility_m != null ? (w.visibility_m / 1000).toFixed(1) + ' km' : '–'}</dd><dt>${LANG === 'fr' ? 'Air' : 'Air'}</dt><dd>${w.temp_c ?? '–'} °C</dd><dt>${LANG === 'fr' ? 'Pluie' : 'Rain'}</dt><dd>${w.rain_mm ?? 0} mm · ${w.rain_prob_6h ?? '–'}%</dd></dl>
      <p class="sub" style="margin-top:.45rem;color:${w.go ? (w.caution ? '#ffd27a' : '#6ee7a0') : '#ff6b6b'}">${w.go ? (LANG === 'fr' ? 'Vol autorisé' : 'Go') : (LANG === 'fr' ? 'Vol interdit' : 'No-fly')}: ${esc(tx(w.why))} · Open-Meteo ${esc((w.time || '').slice(11, 16))} UTC</p>` : `<p class="empty">${LANG === 'fr' ? 'Pas de météo.' : 'No weather data.'}</p>`}`;
  }
}
const stateWord = (m) => {
  const W = { planned: B('planned', 'planifiée'), launched: B('in flight', 'en vol'), done: B('done', 'terminée'), hold: B('grounded: weather', 'au sol : météo'), out_of_range: B('out of range', 'hors de portée'), queued: B('queued', 'en file') };
  return tx(W[m.state] || m.state);
};
let missionsKey = '';
function renderMissions(force = false) {
  const ms = [...missions.values()];
  const key = ms.map((m) => `${m.id}:${m.state}:${m.result?.after.level || ''}`).join() + LANG;
  if (key !== missionsKey || force) {
    missionsKey = key;
    $('#missions').innerHTML = ms.map((m) => `<button type="button" class="ms ${m.state}" data-ms="${m.id}"><div class="top1"><span>${m.id}</span><span class="chip ${m.state === 'launched' ? 'go' : m.state}">${esc(stateWord(m))}</span></div>
      <h4><span class="lv l-${m.result?.after.level || m.site.level}"></span>${esc(shortName(m.site.name))}</h4><div class="st"></div><div class="pg"><i></i></div></button>`).join('');
  }
  for (const m of ms) {
    const el = $(`#missions [data-ms="${m.id}"]`); if (!el) continue;
    const w = drones.get(m.drones?.sampler), v = m.result?.after;
    const line = m.state === 'launched' ? (m.analysed && !m.done && m.result?.response.needs_approval ? (LANG === 'fr' ? 'attend votre décision' : 'waiting for your decision') : tx(PH[w?.phase] || ''))
      : m.state === 'done' ? `${levelName(v?.level || m.site.level)} · ${Math.round(m.site.score)}→${Math.round(v?.score ?? m.site.score)}`
        : m.hold ? tx(m.hold) : m.status === 'go' ? `${Math.round(m.dist_km)} km · ${m.eta_min} min · ${m.drones.sampler}` : '';
    const st = el.children[2]; if (st.textContent !== line) st.textContent = line;
    el.children[3].firstChild.style.width = `${m.state === 'hold' || m.state === 'out_of_range' ? 100 : (m.pct || 0).toFixed(0)}%`;
  }
}

function pick(p) {
  sel = p;
  if (!p) { scene.select(null); renderDetail(); return; }
  if (p.kind === 'drone') { scene.select(p.id, true); }
  else { scene.select(null); const s = p.kind === 'site' ? sites.find((x) => x.id === p.id) : hubs.get(p.id); if (s) scene.focus(s.lat, s.lon, 34, 0.85); }
  renderDetail(); renderFleet();
}

// ---------------------------------------------------------------- report
function showReport() {
  const ms = [...missions.values()], done = ms.filter((m) => m.analysed), ds = [...drones.values()];
  const kmT = ds.reduce((s, d) => s + d.km, 0), hrs = ds.reduce((s, d) => s + d.air, 0) / 3600, kwh = ds.reduce((s, d) => s + d.wh, 0) / 1000;
  const cost = kwh * 0.2 + hrs * 9 + done.length * 6;
  const people = done.reduce((s, m) => s + (m.site.population || 0), 0);
  const ttv = done.map((m) => (m.t_verdict - m.t_launch) / 60e3).sort((a, b) => a - b), med = ttv.length ? ttv[Math.floor(ttv.length / 2)] : null;
  const cmp = done.filter((m) => m.result.agreement.agrees != null), agree = cmp.filter((m) => m.result.agreement.agrees).length;
  const pos = done.filter((m) => m.result.readings.ecoli_cfu_100ml > 0).length;
  const fr = LANG === 'fr', fmt = (n, d = 0) => (+n).toLocaleString(fr ? 'fr-FR' : 'en-GB', { maximumFractionDigits: d, minimumFractionDigits: d });
  const rows = done.map((m) => { const r = m.result; return `<tr><td>${esc(shortName(m.site.name))}<br><small>${esc(m.site.city)}</small></td><td class="n">${Math.round(r.before.score)} · ${esc(levelName(r.before.level))}</td>
    <td class="n">${r.field.wqi ?? '–'}</td><td class="n">${r.readings.ecoli_cfu_100ml}</td><td class="n"><b>${Math.round(r.after.score)} · ${esc(levelName(r.after.level))}</b></td>
    <td class="n">${r.agreement.diff_pct == null ? '–' : (r.agreement.agrees ? '✓ ' : '≠ ') + (r.agreement.diff_pct > 0 ? '+' : '') + r.agreement.diff_pct + '%'}</td><td>${esc(r.response.needs_approval ? (fr ? 'avis + livraison + labo' : 'advisory + delivery + lab') : (fr ? 'enregistré' : 'recorded'))}</td></tr>`; }).join('');
  const grounded = ms.filter((m) => ['hold', 'out_of_range'].includes(m.state)).map((m) => `<li>${esc(shortName(m.site.name))}: ${esc(tx(m.hold))}</li>`).join('');
  const t0 = Math.min(...done.map((m) => m.t_launch)), t1 = Math.max(...done.map((m) => m.t_verdict));
  const goN = ms.filter((m) => m.status === 'go' || m.state === 'done').length, heldN = ms.length - goN;
  $('#report-in').innerHTML = `<p class="eyebrow">${fr ? 'Rapport de sortie · simulation' : 'Sortie report · simulation'}</p><h2 id="rep-t">${fr ? `${done.length} points d'eau vérifiés par drone` : `${done.length} water points checked by drone`}</h2>
    <p class="rep-note">${hhmm(t0)}–${hhmm(t1)} ${fr ? '(heure simulée)' : '(simulated clock)'} · ${fr ? 'données en direct du' : 'live data as of'} ${esc((plan.data_as_of || '').slice(0, 16).replace('T', ' '))} UTC</p>
    <div class="rep-kpis"><div><b>${fmt(people)}</b><span>${fr ? 'personnes couvertes' : 'people covered'}</span></div><div><b>${med != null ? fmt(med) + ' min' : '–'}</b><span>${fr ? 'du décollage au verdict (médiane)' : 'take-off to verdict (median)'}</span></div>
      <div><b>${fmt(kmT)} km</b><span>${fmt(hrs, 1)} ${fr ? 'h de vol' : 'flight hours'} · ${fmt(kwh, 1)} kWh</span></div><div><b>$${fmt(cost)}</b><span>${fr ? 'coût estimé de la sortie' : 'estimated sortie cost'}</span></div></div>
    <div class="rep-pipe"><div><b>1 · ${tx(AG.watch.name)}</b>${fr ? `${sites.length} points classés` : `${sites.length} points ranked`}</div><div><b>2 · ${tx(AG.planner.name)}</b>${fr ? `${goN} vols, ${heldN} au sol` : `${goN} flights, ${heldN} grounded`}</div>
      <div><b>3 · ${tx(AG.fleet.name)}</b>${ds.filter((d) => d.km > 0).length} drones · ${fmt(kmT)} km</div><div><b>4 · ${tx(AG.analyst.name)}</b>${fr ? `${done.length} prélèvements, ${pos} E. coli +` : `${done.length} dips, ${pos} E. coli positive`}${cmp.length ? `, ${agree}/${cmp.length} ${fr ? 'concordants avec le satellite' : 'agree with satellite'}` : ''}</div>
      <div><b>5 · ${tx(AG.response.name)}</b>${fr ? `${stats.advisories} avis, ${stats.deliveries} livraisons` : `${stats.advisories} advisories, ${stats.deliveries} deliveries`}</div></div>
    <table class="rep-t"><thead><tr><th>${fr ? "Point d'eau" : 'Water point'}</th><th>${fr ? 'Avant' : 'Before'}</th><th>${fr ? 'IQE drone' : 'Drone WQI'}</th><th>E. coli</th><th>${fr ? 'Après' : 'After'}</th><th>${fr ? 'Conductivité : satellite vs drone' : 'Conductivity: satellite vs drone'}</th><th>${fr ? 'Action' : 'Action'}</th></tr></thead><tbody>${rows}</tbody></table>
    ${grounded ? `<p class="rep-note" style="margin-top:.8rem"><b>${fr ? 'Non volés' : 'Not flown'}</b></p><ul class="rep-note">${grounded}</ul>` : ''}
    <p class="rep-note">${fr ? "Estimation de planification : électricité 0,20 $/kWh, usure 9 $ par heure de vol (cellule de 15 000 $ sur 1 700 h), 6 $ de réactifs par prélèvement. Simulation : aucun drone n'a volé et aucun message n'a été envoyé. Ici les mesures sont générées autour des estimations du modèle, donc leur concordance ne prouve rien ; avec du matériel, cette colonne servira à vérifier et réentraîner le modèle. Les lectures sont générées à partir des données en direct de chaque site plus le bruit d'un capteur réel ; seule une analyse de laboratoire confirme." : 'Planning estimate: electricity $0.20/kWh, wear $9 per flight hour (a $15,000 airframe over 1,700 h), $6 of reagents per dip. Simulation: no drone flew and no message was sent. Here the readings are generated around the model’s own estimates, so agreement proves nothing; with hardware, this column is how the model gets checked and retrained. Readings are generated from each site’s live data plus realistic sensor noise; only a lab test confirms.'}</p>
    <div class="row"><button type="button" class="btn ghost" id="rep-dl">${fr ? 'Télécharger (JSON)' : 'Download (JSON)'}</button><button type="button" class="btn" id="rep-close">${fr ? 'Fermer' : 'Close'}</button></div>`;
  $('#report').hidden = false; $('#rep-close').focus();
  $('#rep-close').onclick = () => { $('#report').hidden = true; };
  $('#rep-dl').onclick = () => {
    const data = { simulated: true, data_as_of: plan.data_as_of, missions: ms.map((m) => ({ id: m.id, site: m.site, state: m.state, hold: m.hold, priority: m.priority, drones: m.drones, result: m.result || null })), totals: { km: kmT, flight_hours: hrs, kwh, cost_usd: cost, people } };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })); a.download = `jalmaji-sortie-${new Date(simMs).toISOString().slice(0, 16).replace(':', '')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  $('#launch').textContent = fr ? 'Rapport' : 'Report'; $('#launch').disabled = false;
}

// ---------------------------------------------------------------- boot
function addDroneState(d, hub, k, n, legs = []) {
  const ang = (k / Math.max(1, n)) * Math.PI * 2, home = { lat: hub.lat + 0.055 * Math.sin(ang), lon: hub.lon + (0.055 * Math.cos(ang)) / Math.cos(hub.lat * rad) };
  const st = { ...d, home, lat: home.lat, lon: home.lon, alt: 0, heading: 0, battery: 100, km: 0, wh: 0, air: 0, legs, phase: legs[0]?.ph || 'parked', winch: 0, scanning: false, carrying: false };
  drones.set(d.id, st); scene.addDrone(d, home.lat, home.lon);
}
const bootLine = (html, cls = '') => { $('#boot-log').insertAdjacentHTML('beforeend', `<li class="${cls}">${html}</li>`); };
async function boot() {
  const fr = LANG === 'fr';
  bootLine(fr ? '› Connexion aux données pilotes en direct…' : '› Linking to the live pilot data…');
  const [pl, te, rv, st] = await Promise.allSettled([api('/api/command/plan'), api('/api/command/terrain'),
    (bootLine(fr ? '› Rivières OpenStreetMap (le premier chargement prend ~20 s)…' : '› OpenStreetMap rivers (first load takes ~20 s)…'), api('/api/command/rivers')), api('/api/sites')]);
  if (pl.status !== 'fulfilled' || st.status !== 'fulfilled') { bootLine(`✗ ${esc((pl.reason || st.reason)?.message || 'failed')}`, 'bad'); bootLine(fr ? 'Réessayez dans un instant.' : 'Try again in a moment.'); return; }
  plan = pl.value; sites = st.value;
  bootLine(`✓ ${sites.length} ${fr ? "points d'eau, scores en direct" : 'water points, live scores'} (${esc((plan.data_as_of || '').slice(11, 16))} UTC)`, 'ok');
  bootLine(te.status === 'fulfilled' ? `✓ ${fr ? 'Relief' : 'Terrain'}: Copernicus DEM, ${te.value.elevation.length} ${fr ? 'points' : 'points'}` : `✗ ${fr ? 'Relief indisponible : carte plate' : 'Terrain unavailable: flat map'}`, te.status === 'fulfilled' ? 'ok' : 'bad');
  bootLine(rv.status === 'fulfilled' ? `✓ ${fr ? 'Rivières' : 'Rivers'}: ${rv.value.lines.length} ${fr ? 'tronçons' : 'reaches'} (OpenStreetMap)` : `✗ ${fr ? 'Rivières indisponibles' : 'Rivers unavailable'}`, rv.status === 'fulfilled' ? 'ok' : 'bad');
  bootLine(plan.weather ? `✓ ${fr ? 'Météo de vol' : 'Flying weather'}: Open-Meteo, ${Object.keys(plan.weather).length} ${fr ? 'bases' : 'hubs'}` : `✗ ${fr ? 'Météo indisponible' : 'Weather unavailable'}`, plan.weather ? 'ok' : 'bad');
  scene = await mountTheatre($('#theatre'), $('#labels'), { terrain: te.status === 'fulfilled' ? te.value : null, rivers: rv.status === 'fulfilled' ? rv.value : null, onPick: pick, calm });
  if (!scene) { bootLine(fr ? '✗ Cet appareil ne peut pas dessiner la 3D.' : '✗ This device cannot draw 3D.', 'bad'); return; }
  for (const h of plan.hubs) { hubs.set(h.id, h); scene.addHub(h, { nofly: plan.weather?.[h.id] && !plan.weather[h.id].go }); }
  for (const s of sites) scene.addSite({ ...s, short: shortName(s.name) });
  for (const h of plan.hubs) { const ds = plan.fleet.filter((d) => d.hub === h.id); ds.forEach((d, k) => addDroneState(d, h, k, ds.length)); }
  for (const m of plan.missions) missions.set(m.id, { ...m, state: m.status === 'go' ? 'planned' : m.status, pct: 0 });
  bootLine(`✓ ${fr ? 'Agents en ligne' : 'Agents online'}: ${['watch', 'planner', 'fleet', 'analyst', 'response'].map((a) => tx(AG[a].name)).join(' · ')} · ${drones.size} drones`, 'ok');
  scene.onFrame(tick);
  scene.intro?.();
  $('#enter').disabled = false; $('#enter').focus();
  $('#fleet').onclick = (e) => { const b = e.target.closest('[data-drone]'); if (b) pick({ kind: 'drone', id: b.dataset.drone }); };
  $('#missions').onclick = (e) => { const b = e.target.closest('[data-ms]'); if (b) pick({ kind: 'site', id: missions.get(b.dataset.ms).site_id }); };
  renderAgentsKey(); renderFleet(); renderDetail(); renderMissions(true);
}
async function enter() {
  $('#boot').classList.add('gone'); setTimeout(() => { $('#boot').hidden = true; }, 700);
  scene.overview();
  for (const [i, l] of plan.log.entries()) setTimeout(() => feed(l.agent, { en: l.en, fr: l.fr }, l.kind, { quiet: i % 2 === 1 }), calm ? 0 : 500 + i * 650);
  setTimeout(() => { for (const p of plan.proposals) proposePad(p); $('#launch').disabled = false; }, calm ? 0 : 700 + plan.log.length * 650);
}
$('#enter').onclick = enter;
$('#launch').onclick = () => {
  if (reported) { $('#report').hidden = false; return; }
  if (launched) return;
  launched = true; $('#launch').disabled = true; $('#launch').textContent = LANG === 'fr' ? 'Sortie en cours' : 'Sortie flying';
  feed('human', B('Launched the sortie.', 'Sortie lancée.'), 'decision');
  let k = 0;
  for (const m of missions.values()) if (m.state === 'planned' && m.status === 'go' && !m.readyAt) { m.waitTimer = true; timers.push({ at: simMs + (k++) * 30e3, fn: () => { m.waitTimer = false; launch(m); } }); }
};
$$('[data-speed]').forEach((b) => (b.onclick = () => { speed = +b.dataset.speed; $$('[data-speed]').forEach((x) => x.classList.toggle('on', x === b)); }));
$('#pause').onclick = () => { paused = !paused; $('#pause').setAttribute('aria-pressed', String(paused)); };
$('#auto').onchange = (e) => { auto = e.target.checked; feed('human', auto ? B('Switched to autonomous mode: agents act on their own, except public warnings.', 'Mode autonome : les agents agissent seuls, sauf les avis publics.') : B('Switched to ask-first mode: every action waits for approval.', "Mode « demander d'abord » : chaque action attend une approbation."), 'decision', { quiet: true }); };
$('#sound').onclick = () => { soundOn = !soundOn; $('#sound').setAttribute('aria-pressed', String(soundOn)); };
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,select,button') && e.key !== 'Escape') return;
  if (e.key === ' ') { e.preventDefault(); $('#pause').click(); }
  if (e.key === 'Escape') { if (!$('#report').hidden) { $('#report').hidden = true; return; } pick(null); scene?.overview(); }
  if (e.key === '1') $('[data-speed="10"]').click(); if (e.key === '2') $('[data-speed="60"]').click(); if (e.key === '3') $('[data-speed="240"]').click();
});
setInterval(() => {
  const d = new Date(simMs); $('#clock').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  $('#date').textContent = d.toLocaleDateString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' }) + (paused ? (LANG === 'fr' ? ' · pause' : ' · paused') : ` · ${speed}×`);
  if (!plan || !scene) return;
  renderFleet(); renderDetail(); renderMissions(); renderAgentsKey();
}, 300);
onLang(() => { renderFeed(); $$('.apv').forEach((a) => a.redraw?.()); if (plan) { renderFleet(); renderDetail(); renderMissions(true); } });
boot();
