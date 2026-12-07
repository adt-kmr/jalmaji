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
