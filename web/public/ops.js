// JalMaji Ops console: watches the autonomous water-operations pipeline (lib/ops) work.
// The server owns the clock and the agents; this page polls the state once a second, draws the water
// points with their live telemetry, the agents' log, the device bus, and the approvals a person gives.
import { $, $$, api, esc, initPage, LANG, onLang, announce, t } from '/common.js';

initPage();
const B = (en, fr) => ({ en, fr });
const tx = (o) => (o == null ? '' : typeof o === 'string' ? o : o[LANG] ?? o.en ?? '');
let S = null, seq = 0, open = null, busy = false, tab = 'log';

const AGENT = { sense: B('Sense', 'Capter'), forecast: B('Forecast', 'Prévoir'), decide: B('Decide', 'Décider'), execute: B('Execute', 'Exécuter'), verify: B('Verify', 'Vérifier'),
  scenario: B('Event', 'Événement'), watch: B('Watch', 'Veille'), system: B('System', 'Système') };
const DECISION = { ACT_NOW: B('Act now', 'Agir'), SCHEDULE: B('Schedule', 'Planifier'), VERIFY_FIRST: B('Verify first', "Vérifier d'abord"), MONITOR: B('Monitor', 'Surveiller'), CONTAINED: B('Contained', 'Maîtrisé') };
const STAGES = [
  ['sense', B('Sense', 'Capter'), B('Reads the sensor node (turbidity, conductivity, pH, free chlorine, faecal fluorescence, level), checks the sensors themselves, and estimates contamination against the site’s own normal. The live Safety Score is the starting point.',
    "Lit le capteur (turbidité, conductivité, pH, chlore libre, fluorescence fécale, niveau), vérifie les capteurs eux-mêmes et estime la contamination par rapport à la normale du site. Le score de sécurité en direct sert de point de départ."), B('SolarSage: image analysis of the panel', 'SolarSage : analyse d’image du panneau')],
  ['forecast', B('Forecast', 'Prévoir'), B('Projects the risk 24 h and 72 h ahead from the live 7-day forecast and the trend, and turns it into people affected, diarrhoea cases and cost of illness.',
    "Projette le risque à 24 h et 72 h à partir de la prévision en direct et de la tendance, et le traduit en personnes touchées, cas de diarrhée et coût de la maladie."), B('SolarSage: power-loss forecast', 'SolarSage : prévision de perte d’énergie')],
  ['decide', B('Decide', 'Décider'), B('Chooses interventions by cost-benefit: cases averted, cost per case averted, benefit-cost ratio. Low confidence means verify before acting.',
    "Choisit les interventions par coût-bénéfice : cas évités, coût par cas évité, ratio bénéfice/coût. Faible confiance = vérifier avant d’agir."), B('SolarSage: clean now / schedule / monitor + ROI', 'SolarSage : nettoyer / planifier / surveiller + ROI')],
  ['execute', B('Execute', 'Exécuter'), B('Sends commands over the device bus (MQTT topics): chlorinator dose, valves, crews, courier and sampler drones, stock transfers. Anything public waits for a person.',
    "Envoie les commandes sur le bus (sujets MQTT) : dose de chlore, vannes, équipes, drones livreurs et préleveurs, transferts de stock. Tout ce qui est public attend une personne."), B('SolarSage: spray pump + water tank', 'SolarSage : pompe de pulvérisation + réservoir')],
  ['verify', B('Verify', 'Vérifier'), B('Checks the telemetry afterwards: did the chlorine residual come back? Is the dispenser full? If not, it escalates.',
    "Vérifie la télémétrie ensuite : le chlore résiduel est-il revenu ? Le distributeur est-il plein ? Sinon, escalade."), B('New: SolarSage had no closed loop', 'Nouveau : SolarSage n’avait pas de boucle fermée')],
];
const MET = { tlf_ppb: B('Faecal (TLF)', 'Fécal (TLF)'), turbidity_ntu: B('Turbidity', 'Turbidité'), free_chlorine_mg_l: B('Chlorine', 'Chlore'), level_pct: B('Level', 'Niveau'),
  conductivity_us_cm: B('Conductivity', 'Conductivité'), ph: B('pH', 'pH'), temp_c: B('Temp.', 'Temp.'), flow_lpm: B('Flow', 'Débit'), battery_v: B('Battery', 'Batterie') };
const UNIT = { tlf_ppb: 'ppb', turbidity_ntu: 'NTU', free_chlorine_mg_l: 'mg/L', level_pct: '%', conductivity_us_cm: 'µS/cm', ph: '', temp_c: '°C', flow_lpm: 'L/min', battery_v: 'V' };
const LIMIT = { tlf_ppb: 1.3, turbidity_ntu: 5, free_chlorine_mg_l: 0.2, level_pct: 30, conductivity_us_cm: 1500, battery_v: 11.4 };
const hhmm = (ms) => new Date(ms).toLocaleTimeString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });
const fmt = (v, k) => (v == null ? '–' : k === 'conductivity_us_cm' || k === 'level_pct' ? Math.round(v) : k === 'turbidity_ntu' ? (v >= 10 ? Math.round(v) : v.toFixed(1)) : (+v).toFixed(2));

// ------------------------------------------------------------------ drawing helpers
function spark(c, vals, limit, invert) {
  const dpr = devicePixelRatio || 1, w = c.clientWidth || 70, h = c.clientHeight || 26;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const v = vals.filter((x) => x != null); if (v.length < 2) return;
  const lo = Math.min(...v, limit ?? Infinity), hi = Math.max(...v, limit ?? -Infinity), sp = hi - lo || 1;
  const y = (x) => h - 2 - ((x - lo) / sp) * (h - 4);
  if (limit != null) { g.strokeStyle = 'rgba(255,210,122,.45)'; g.setLineDash([2, 2]); g.beginPath(); g.moveTo(0, y(limit)); g.lineTo(w, y(limit)); g.stroke(); g.setLineDash([]); }
  const last = v[v.length - 1], bad = limit != null && (invert ? last < limit : last > limit);
  g.strokeStyle = bad ? '#ff6b6b' : '#7fe3ef'; g.lineWidth = 1.4; g.beginPath();
  v.forEach((x, i) => { const px = (i / (v.length - 1)) * w; i ? g.lineTo(px, y(x)) : g.moveTo(px, y(x)); }); g.stroke();
}

// ------------------------------------------------------------------ static bits
$('#stages').innerHTML = STAGES.map(([, n, d, a]) => `<li><b>${tx(n)}</b> — ${tx(d)} <i>(${tx(a)})</i></li>`).join('');

async function call(path, body) {
  if (busy && !body) return; busy = true;
  try { const st = await api(path, body ? { method: 'POST', body: { ...body, since: seq } } : undefined); apply(st); }
  catch (e) { announce(e.message); }
  finally { busy = false; }
}
const poll = () => call(`/api/ops/state?since=${seq}`);

function apply(st) {
  const first = !S; S = st;
  if (first) {
    $('#scenario').innerHTML = Object.entries(st.scenarios).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  }
  $('#scenario').value = st.scenario;
  $$('.cmd-speed [data-speed]').forEach((b) => b.classList.toggle('on', +b.dataset.speed === st.speed));
  $('#play').setAttribute('aria-pressed', String(st.playing));
  $('#play-ico').setAttribute('d', st.playing ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M7 5v14l12-7z');
  $$('.ops-auto button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.auto === st.settings.autonomy)));
  $('#clock').textContent = hhmm(st.t);
  $('#date').textContent = `${t('Replay')} +${Math.max(0, Math.round((st.t - st.start) / 3600e3 * 10) / 10)} h`;
  drawTimeline(st); drawKpis(st.kpi); drawApprovals(st.approvals); drawInventory(st.inventory); drawSites(st.sites); drawFeed(st.log); drawBus(st.bus);
  seq = st.seq;
  if (open) openSite(open, true);
}

function drawTimeline(st) {
  const end = Math.max(st.start + 24 * 3600e3, ...st.timeline.map((e) => e.at + 3 * 3600e3), st.t + 3600e3), from = st.start - 2 * 3600e3, span = end - from;
  const x = (ms) => `${Math.max(0, Math.min(100, ((ms - from) / span) * 100))}%`;
  let hours = ''; for (let h = 0; h * 3600e3 <= end - st.start; h += 3) hours += `<span class="tl-h" style="left:${x(st.start + h * 3600e3)}">+${h}h</span>`;
  $('#timeline').innerHTML = hours + st.timeline.map((e, i, a) => `<i class="tl-ev${e.fired ? ' fired' : ''}${e.fired && !a[i + 1]?.fired ? ' cur' : !e.fired && (i === 0 || a[i - 1].fired) ? ' next' : ''}" style="left:${x(e.at)}" title="+${Math.round((e.at - st.start) / 6e4)} min — ${esc(e.note)}"><span>${esc(e.note)}</span></i>`).join('')
    + `<b class="tl-now" style="left:${x(st.t)}" aria-label="now"></b>`;
}

function drawKpis(k) {
  const tile = (v, label, cls = '') => `<div class="kpi ${cls}"><b>${v}</b><small>${label}</small></div>`;
  $('#kpis').innerHTML = tile(k.alarms, t('water points in alarm'), k.alarms ? 'bad' : 'ok') + tile(k.pending, t('waiting for approval'), k.pending ? 'warn' : '')
    + tile(k.executed, t('actions executed')) + tile(`${k.verified_ok}/${k.verified_ok + k.verified_fail}`, t('verified as working'), k.verified_fail ? 'warn' : 'ok')
    + tile(k.cases_averted_week.toLocaleString(), t('diarrhoea cases averted / week (est.)'), 'ok') + tile(k.people_protected.toLocaleString(), t('people covered by an action'))
    + tile(k.detect_to_act_min == null ? '–' : `${Math.round(k.detect_to_act_min)} min`, t('median alarm → protective action')) + tile(`$${k.spend_usd.toLocaleString()}`, t('spent (simulated)'));
}

function drawApprovals(list) {
  $('#ap-n').textContent = list.length ? `(${list.length})` : '';
  const el = $('#approvals'), have = new Set($$('.ap', el).map((x) => x.dataset.id));
  if (!list.length) { el.innerHTML = `<p class="none">${t('Nothing to approve. Public advisories and closing a source always come here.')}</p>`; return; }
  if (list.length === have.size && list.every((a) => have.has(a.id))) return;
  el.innerHTML = list.map((a) => `<article class="ap" data-id="${a.id}"><h3>${esc(a.action.label)}</h3>
    <p><b>${esc(a.site_name)}</b> · ${tx(DECISION[a.decision])} · ${Math.round(a.probability * 100)}% ${t('contamination')}</p>
    <p>${esc(a.action.why)}. ${a.action.cost_usd ? `$${a.action.cost_usd}` : ''}${a.action.cases_averted_week ? ` · ~${a.action.cases_averted_week} ${t('cases/week averted')}` : ''}</p>
    <div class="row"><button type="button" class="yes" data-ok="1">${t('Approve')}</button><button type="button" data-ok="0">${t('Reject')}</button></div></article>`).join('');
  announce(t('An action is waiting for your approval.'));
}
$('#approvals').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ok]'); if (!b) return;
  const id = b.closest('.ap').dataset.id; b.closest('.ap').style.opacity = 0.4;
  call('/api/ops/approve', { id, decision: b.dataset.ok === '1' ? 'approve' : 'reject', by: 'operator' });
});

function drawInventory(inv) {
  $('#inventory').innerHTML = `<tr><th>${t('Hub')}</th><th>${t('Tablets')}</th><th>Cl kg</th><th>${t('Crews')}</th></tr>` + Object.values(inv).map((h) =>
    `<tr><td>${esc(h.name)}${h.order ? ' ⏳' : ''}</td><td class="${h.tablets < 5000 ? 'low' : ''}">${h.tablets.toLocaleString()}</td><td class="${h.chlorine_kg < 10 ? 'low' : ''}">${h.chlorine_kg}</td><td>${h.crews}</td></tr>`).join('');
}

function drawSites(sites) {
  const grid = $('#grid');
  for (const s of sites) {
    let el = grid.querySelector(`[data-id="${s.id}"]`);
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.className = 'site'; el.dataset.id = s.id;
      el.innerHTML = `<span class="risk"></span><h3>${esc(s.name)}</h3><p class="sub">${esc(s.city)} · ${esc(s.assets)} · ${s.users.toLocaleString()} ${t('users')}</p><div class="sparks"></div><div class="foot"></div>`;
      el.onclick = () => openSite(s.id);
      grid.append(el);
    }
    const prevRisk = el.dataset.risk;
    el.className = `site r-${s.risk}`; el.dataset.risk = s.risk;
    if (prevRisk && prevRisk !== s.risk) { el.classList.add('flash'); }
    el.querySelector('.risk').className = `risk ${s.risk}`; el.querySelector('.risk').textContent = s.risk ? t(s.risk) : '';
    const keys = ['tlf_ppb', 'turbidity_ntu', s.spark.free_chlorine_mg_l ? 'free_chlorine_mg_l' : 'conductivity_us_cm'];
    const sp = el.querySelector('.sparks');
    if (!sp.children.length) sp.innerHTML = keys.map((k) => `<div class="spark" data-k="${k}"><small><span>${tx(MET[k])}</span><b></b></small><canvas></canvas></div>`).join('');
    for (const k of keys) { const c = sp.querySelector(`[data-k="${k}"]`); if (!c) continue; c.querySelector('b').textContent = fmt(s.reading?.[k], k); spark(c.querySelector('canvas'), s.spark[k] || [], LIMIT[k], k === 'free_chlorine_mg_l'); }
    el.querySelector('.foot').innerHTML = (s.decision ? `<span class="chip d-${s.decision}">${tx(DECISION[s.decision])}</span>` : '') + (s.advisory ? `<span class="chip adv">${t('Boil advisory')}</span>` : '')
      + (s.pending ? `<span class="chip pend">${s.pending} ${t('to approve')}</span>` : '') + (s.active ? `<span class="chip job">${s.active} ${t('under way')}</span>` : '')
      + (s.faults ? `<span class="chip">⚠ ${t('sensor fault')}</span>` : '') + (s.alternate ? `<span class="chip">${t('alternate source')}</span>` : '') + (s.doser_ok === false ? `<span class="chip" style="color:#ff6b6b">${t('chlorinator down')}</span>` : '');
    el.setAttribute('aria-label', `${s.name}: ${s.risk || ''} ${s.decision ? tx(DECISION[s.decision]) : ''}`);
  }
}

function drawFeed(entries) {
  const feed = $('#feed');
  for (const e of entries) {
    const li = document.createElement('li'); li.className = `fe ${e.level}`;
    li.innerHTML = `<time>${hhmm(e.t)}</time><div><span class="who ${e.agent}">${tx(AGENT[e.agent]) || e.agent}</span>${e.site ? `<span class="st">${esc(e.site)}</span>` : ''}${esc(e.text)}</div>`;
    feed.prepend(li);
  }
  while (feed.children.length > 300) feed.lastChild.remove();
}
function drawBus(msgs) {
  $('#bus').innerHTML = [...msgs].reverse().map((m) => `<li class="${m.dir}">${hhmm(m.t)} ${m.dir === 'out' ? '→' : '←'} ${esc(m.topic)} ${esc(JSON.stringify(m.payload)).slice(0, 160)}</li>`).join('')
    + `<li class="muted">${t('Transport')}: ${esc(S.transport)} · ${S.telemetry_msgs} ${t('messages (telemetry hidden)')}</li>`;
}

// ------------------------------------------------------------------ one site's pipeline (drawer)
async function openSite(id, refresh = false) {
  open = id;
  let d; try { d = await api(`/api/ops/site/${id}`); } catch (e) { announce(e.message); return; }
  if (open !== id) return;
  const p = d.pipeline, dr = $('#drawer'), wasHidden = dr.hidden; dr.hidden = false;
  const s = p?.sense, f = p?.forecast, dc = p?.decision;
  const stageOn = (k) => (k === 'decide' ? dc && dc.type !== 'MONITOR' : k === 'execute' ? d.actions.length : k === 'verify' ? d.actions.some((a) => a.verified != null) : !!p);
  const bar = (k, v) => `<span>${esc(k)}</span><i><b style="width:${Math.round(v * 100)}%"></b></i><span>${Math.round(v * 100)}%</span>`;
  const IND = { faecal: B('Faecal proxy', 'Indicateur fécal'), turbidity: B('Muddiness', 'Turbidité'), no_residual: B('No chlorine left', 'Pas de chlore'), salinity: B('Salinity', 'Salinité'), ph: B('pH out of range', 'pH hors norme'), low_level: B('Low level', 'Niveau bas') };
  $('#drawer-in').innerHTML = `<div class="dr-head"><div><h2 id="d-title">${esc(d.name)}</h2><p>${esc(d.city)} · ${esc(d.assets.label)} · ${d.users.toLocaleString()} ${t('users (assumed)')} · ${t('public verdict today')}: <b>${esc(d.live.level)}</b> (${d.live.score}/100)</p></div>
    <button type="button" class="dr-close" aria-label="${t('Close')}">×</button></div>
    <div class="pipe">${STAGES.map(([k, n]) => `<div class="${stageOn(k) ? 'on' : ''}">${tx(n)}<small>${k === 'sense' && s ? s.risk : k === 'forecast' && f ? f.outlook : k === 'decide' && dc ? tx(DECISION[dc.type]) : k === 'execute' ? `${d.actions.length} ${t('actions')}` : k === 'verify' ? `${d.actions.filter((a) => a.verified === true).length} ✓` : ''}</small></div>`).join('')}</div>
    <div class="dr-actions"><button type="button" id="run1">${t('Run the agents on this site now')}</button></div>
    ${s ? `<section class="stage"><h3 class="who sense">${t('1 · Sense')} <small>${hhmm(s.at)} · ${t('confidence')} ${Math.round(s.confidence * 100)}%</small></h3>
      <div class="nums"><div><b>${Math.round(s.probability * 100)}%</b><small>${t('contamination probability')}</small></div><div><b>${Math.round(s.prior * 100)}%</b><small>${t('prior from the live Safety Score')}</small></div></div>
      <div class="bars">${Object.entries(s.indicators).map(([k, v]) => bar(tx(IND[k]) || k, v)).join('')}</div>
      <ul>${s.insights.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>` : ''}
    ${f ? `<section class="stage"><h3 class="who forecast">${t('2 · Forecast')} <small>${t('live 7-day forecast + trend')}</small></h3>
      <div class="nums"><div><b>${Math.round(f.p24 * 100)}%</b><small>${t('in 24 h')}</small></div><div><b>${Math.round(f.p72 * 100)}%</b><small>${t('in 72 h')}</small></div>
      <div><b>${f.excess_cases_week}</b><small>${t('extra cases / week if nothing is done')}</small></div><div><b>$${f.cost_of_illness_week_usd}</b><small>${t('cost of illness / week')}</small></div></div></section>` : ''}
    ${dc ? `<section class="stage"><h3 class="who decide">${t('3 · Decide')} <small>${tx(DECISION[dc.type])} · ${t('score')} ${dc.score}/100</small></h3><p>${esc(dc.reasoning)}</p>
      <table class="plan"><tr><th>${t('Action')}</th><th>${t('Cost')}</th><th>${t('Cases averted/wk')}</th><th>${t('Benefit/cost')}</th><th></th></tr>
      ${dc.plan.map((a) => `<tr><td>${esc(a.label)}<small>${esc(a.why)}</small></td><td>$${a.cost_usd}</td><td>${a.cases_averted_week}</td><td>${a.bcr ?? '–'}</td><td>${a.id === 'monitor' ? '' : a.approval ? `<span class="tag-ap">${t('PERSON')}</span>` : `<span class="tag-auto">${t('AUTO')}</span>`}</td></tr>`).join('')}</table>
      ${dc.cost_benefit.cost_per_case_averted_usd ? `<p class="muted">${t('Cost per case averted')}: $${dc.cost_benefit.cost_per_case_averted_usd} · ${t('residual probability')}: ${Math.round(dc.cost_benefit.residual_probability * 100)}%</p>` : ''}</section>` : ''}
    <section class="stage"><h3 class="who execute">${t('4 · Execute and 5 · Verify')}</h3>
      ${d.actions.length ? `<ul>${[...d.actions].reverse().map((a) => `<li>${hhmm(a.t)} — ${esc(a.action)} · ${esc(a.status)}${a.by !== 'agent' ? ` (${esc(a.by)})` : ''}${a.verified === true ? ' · ✓' : a.verified === false ? ' · ✗' : ''}</li>`).join('')}</ul>` : `<p class="muted">${t('No actions yet.')}</p>`}
      ${d.dose_mg_l != null ? `<p class="muted">${t('Chlorinator dose')}: ${d.dose_mg_l} mg/L · ${d.doser_ok ? t('working') : t('NOT dosing')}</p>` : ''}${d.dispenser_pct != null ? `<p class="muted">${t('Dispenser')}: ${d.dispenser_pct}%</p>` : ''}</section>
    <section class="stage"><h3>${t('Telemetry, last 12 h')} <small>${t('simulated node')}</small></h3><div class="charts">${Object.keys(d.history[0] || {}).filter((k) => MET[k]).map((k) => `<div class="chart" data-k="${k}"><small><span>${tx(MET[k])}</span><b>${fmt(d.history[d.history.length - 1][k], k)} ${UNIT[k]}</b></small><canvas></canvas></div>`).join('')}</div></section>`;
  for (const c of $$('.chart', $('#drawer-in'))) spark(c.querySelector('canvas'), d.history.map((h) => h[c.dataset.k]), LIMIT[c.dataset.k], c.dataset.k === 'free_chlorine_mg_l' || c.dataset.k === 'level_pct' || c.dataset.k === 'battery_v');
  $('.dr-close').onclick = closeSite;
  $('#run1').onclick = () => call('/api/ops/run', { site: id }).then(() => openSite(id, true));
  if (wasHidden && !refresh) $('.dr-close').focus();
}
function closeSite() { open = null; $('#drawer').hidden = true; }

// ------------------------------------------------------------------ controls
$('#play').onclick = () => call('/api/ops/control', { action: S?.playing ? 'pause' : 'play' });
$$('.cmd-speed [data-speed]').forEach((b) => { b.onclick = () => call('/api/ops/control', { speed: +b.dataset.speed }); });
$('#scenario').onchange = (e) => { $('#feed').innerHTML = ''; seq = 0; closeSite(); call('/api/ops/control', { scenario: e.target.value }); };
$$('.ops-auto button').forEach((b) => { b.onclick = () => call('/api/ops/control', { autonomy: b.dataset.auto }); });
$('#runall').onclick = () => call('/api/ops/run', { site: 'all' });
$$('.ops-tabs button').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; $$('.ops-tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b))); $('#feed').hidden = tab !== 'log'; $('#bus').hidden = tab !== 'bus'; }; });
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea')) return;
  if (e.key === ' ' && !e.target.closest('button')) { e.preventDefault(); $('#play').click(); }
  if (e.key === 'Escape' && open) closeSite();
});
onLang(() => { $('#stages').innerHTML = STAGES.map(([, n, d, a]) => `<li><b>${tx(n)}</b> — ${tx(d)} <i>(${tx(a)})</i></li>`).join(''); $('#grid').innerHTML = ''; if (S) apply(S); });

poll();
setInterval(() => { if (!document.hidden) poll(); }, 1000);
