import { $, $$, api, day, esc, initPage, LANG, levelBadge, levelName, num, onLang, sourceName, t } from '/common.js';
import { baseMap, proj } from '/cameroon-map.js';

initPage();
let sites = [], summary = null, alerts = [], selected = null, detail = null, tab = 'overview', flowOverride = null;
const cache = new Map();
const levelOrder = { unsafe: 0, boil: 1, caution: 2, safe: 3 };
const PARAM_LABEL = () => ({ ph: 'pH', turbidity_ntu: t('Turbidity (NTU)'), conductivity_us_cm: t('Conductivity (µS/cm)'), nitrate_mg_l: t('Nitrate (mg/L)'),
  ecoli_cfu_100ml: t('E. coli (CFU/100 mL)'), dissolved_oxygen_mg_l: t('Dissolved oxygen (mg/L)'), water_temp_c: t('Water temp. (°C)'),
  alkalinity_mg_l: t('Alkalinity (mg/L)'), phosphorus_ug_l: t('Phosphorus (µg/L)'), free_chlorine_mg_l: t('Free chlorine (mg/L)') });

// ---------------------------------------------------------------- header stats
function drawHead() {
  if (!summary) return;
  const s = summary.summary;
  $('#asof').textContent = t('Snapshot of {d} · {n} regions', { d: day(summary.as_of), n: s.regions.length });
  $('#stats').innerHTML = [
    [num(s.sites), t('water points'), ''], [num(s.population_covered), t('people served'), ''],
    [num(s.levels.unsafe), t('unsafe'), 'bad'], [num(s.levels.boil), t('boil first'), 'warn'], [num(s.alerts), t('active alerts'), 'bad'],
  ].map(([b, l, c]) => `<div class="stat ${c}"><b>${b}</b><span>${esc(l)}</span></div>`).join('');
  const d = $('#disclaimer'); d.hidden = !summary.disclaimer; d.textContent = t(summary.disclaimer || '');
}

// ---------------------------------------------------------------- map + table
function drawMap() {
  const { W, H, svg } = baseMap({ gulf: t('Gulf of Guinea'), nigeria: 'Nigeria', chad: t('Chad'), car: t('C.A.R.'), south: t('Gabon · Congo') });
  const dots = sites.map((s) => {
    const [x, y] = proj(s.lon, s.lat);
    const halo = s.level === 'unsafe' || s.level === 'boil' ? `<circle class="halo" cx="${x}" cy="${y}" r="7" stroke="${s.level === 'unsafe' ? '#c0392b' : '#e07b1a'}"/>` : '';
    return `${halo}<circle class="site dot-${s.level}${s.id === selected ? ' sel' : ''}" data-id="${esc(s.id)}" cx="${x}" cy="${y}" r="${s.id === selected ? 9 : 7}" tabindex="0" role="button" aria-label="${esc(`${s.name}, ${levelName(s.level)}`)}"><title>${esc(`${s.name} · ${levelName(s.level)} (${s.score})`)}</title></circle>`;
  }).join('');
  const sel = sites.find((s) => s.id === selected);
  const lbl = sel ? (() => { const [x, y] = proj(sel.lon, sel.lat); return `<text class="lbl" x="${x + 12}" y="${y + 4}" style="font-weight:700;fill:var(--ink)">${esc(sel.city)}</text>`; })() : '';
  $('#map').innerHTML = `<svg class="map" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Schematic map of Cameroon with pilot water points'))}">${svg}${dots}${lbl}</svg>`;
  $$('#map .site').forEach((c) => { c.onclick = () => select(c.dataset.id); c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(c.dataset.id); } }; });
  $('#legend').innerHTML = ['safe', 'caution', 'boil', 'unsafe'].map(levelBadge).join('');
}
function drawTable() {
  const f = $('#filter').value;
  const list = sites.filter((s) => !f || s.level === f).sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || a.score - b.score);
  $('#rows').innerHTML = list.map((s) => `<tr data-id="${esc(s.id)}" class="${s.id === selected ? 'sel' : ''}" tabindex="0"><td><b>${esc(s.city)}</b><br><span class="hint">${esc(s.name)} · ${esc(s.id)}</span></td><td>${esc(t(s.region))}</td><td>${num(s.score)}</td><td>${levelBadge(s.level)}</td></tr>`).join('')
    || `<tr><td colspan="4" class="empty">${t('No sites match this filter.')}</td></tr>`;
  $$('#rows tr[data-id]').forEach((r) => { r.onclick = () => select(r.dataset.id); r.onkeydown = (e) => { if (e.key === 'Enter') select(r.dataset.id); }; });
}

// ---------------------------------------------------------------- site detail
const gauge = (score, level) => {
  const c = 2 * Math.PI * 42, col = { safe: '#2d8a5f', caution: '#d9a400', boil: '#e07b1a', unsafe: '#c0392b' }[level];
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="g-bg" cx="50" cy="50" r="42"/><circle class="g-fg" cx="50" cy="50" r="42" stroke="${col}" stroke-dasharray="${(c * score) / 100} ${c}"/><text class="g-num" x="50" y="54" text-anchor="middle">${Math.round(score)}</text><text class="g-sub" x="50" y="68" text-anchor="middle">/ 100</text></svg>`;
};
function chart(d) {
  const W = 560, H = 210, L = 34, R = 10, T = 12, B = 26;
  const hist = d.history.slice(-16).map((h) => ({ x: new Date(h.week), y: h.wqi, rain: h.rain_mm }));
  const fc = d.forecast.map((f) => ({ x: new Date(f.date), lo: f.p10, mid: f.p50, hi: f.p90 }));
  if (!fc.length && !hist.length) return '';
  const x0 = (hist[0] || fc[0]).x.getTime(), x1 = (fc.at(-1) || hist.at(-1)).x.getTime() + 1;
  const X = (dt) => L + ((dt.getTime() - x0) / (x1 - x0)) * (W - L - R), Y = (v) => T + (1 - v / 100) * (H - T - B);
  const maxRain = Math.max(1, ...hist.map((h) => h.rain));
  const bars = hist.map((h) => { const bh = (h.rain / maxRain) * 50; return `<rect class="rain" x="${X(h.x) - 6}" y="${H - B - bh}" width="12" height="${bh}"><title>${num(h.rain)} mm</title></rect>`; }).join('');
  const line = (pts, k) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p[k]).toFixed(1)}`).join(' ');
  const band = `M${fc.map((p) => `${X(p.x).toFixed(1)} ${Y(p.hi).toFixed(1)}`).join(' L')} L${fc.slice().reverse().map((p) => `${X(p.x).toFixed(1)} ${Y(p.lo).toFixed(1)}`).join(' L')}Z`;
  const ticks = [0, 25, 50, 75, 100].map((v) => `<line class="axis" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" opacity=".5"/><text class="tick" x="${L - 6}" y="${Y(v) + 3}" text-anchor="end">${v}</text>`).join('');
  const today = X(fc[0].x);
  const lab = (dt) => dt.toLocaleDateString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Safety Score: last 16 weeks and 16-day forecast'))}">${ticks}${bars}
    <path class="band" d="${band}"/><path class="hist" d="${line(hist, 'y')}"/><path class="p50" d="${line(fc, 'mid')}"/>
    <line class="today" x1="${today}" x2="${today}" y1="${T}" y2="${H - B}"/>
    <text class="tick" x="${L}" y="${H - 8}">${lab(hist[0].x)}</text><text class="tick" x="${today}" y="${H - 8}" text-anchor="middle">${t('today')}</text><text class="tick" x="${W - R}" y="${H - 8}" text-anchor="end">${lab(fc.at(-1).x)}</text></svg>
    <p class="hint">${t('Grey: weekly score rebuilt from observed rain, river flow and chemistry · teal line and band: forecast from 31 rain-forecast runs (P10–P90) · bars: weekly rain.')}</p>`;
}
const outbreakText = (d) => {
  const sg = d.live?.signals; if (!sg) return '–';
  if (sg.outbreak_news?.length) return sg.outbreak_news.map((n) => `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a> <span class="hint">${day(n.date)}</span>`).join('<br>');
  return sg.cholera_reported ? `${t('No current WHO alert')} · <span class="hint">${t('last cholera year reported to WHO: {y} ({n} cases)', { y: sg.cholera_reported.year, n: num(sg.cholera_reported.cases) })}</span>` : t('No current WHO alert');
};
const riverText = (d) => {
  const r = d.live?.signals?.river; if (!r) return `<span class="hint">${t('No river at this point in GloFAS')}</span>`;
  return `${num(r.discharge)} m³/s · ${t('normal')} ≈ ${num(r.normal)} · ${t('flood level')} ${num(r.flood_threshold)} m³/s`;
};
const credBox = (c) => !c ? '' : `<div class="cred cred-${esc(c.level)}"><b>${t('How much to trust this estimate')}: ${esc(t(c.level))}</b>
  <p>${t('{p}% of the model’s attention rests on live inputs inside its training range. Nearest river it learned from: {k} km away.', { p: Math.round(c.support * 100), k: num(c.nearest_training_km) })}</p>
  ${c.outside.length ? `<p class="hint">${t('Outside the training range')}: ${esc(c.outside.join(', '))}</p>` : ''}<p class="hint">${t('Spectral bands are not read live yet, so they use typical training values.')}</p></div>`;
const sourcesBox = (d) => {
  const src = d.live?.sources || [];
  return `<p>${t('Fetched {t}, in {s} s. Every number on this page comes from these public sources.', { t: new Date(d.live?.as_of).toLocaleString(LANG === 'fr' ? 'fr-FR' : 'en-GB'), s: num((d.live?.generated_ms || 0) / 1000, 1) })}</p>
    <ul class="srcs">${src.map((x) => `<li class="${x.ok ? 'ok' : 'bad'}"><i></i><span>${esc(x.label)}</span><b>${x.ok ? `${num(x.ms)} ms` : esc(t('unavailable'))}</b></li>`).join('')}</ul>`;
};
const chemCard = (k, v) => `<div><b>${num(v, 1)}</b><span>${esc(PARAM_LABEL()[k] || k)}</span></div>`;

// client-side preview of the allocation game (same rules as jalmaji/allocation.py, expected values instead of a random draw)
const SCALING = { '-1': [1, 1, 1], 0: [0.8, 0.9, 1], 1: [0.5, 0.75, 1], 2: [0.3, 0.6, 1] };
const crisis = (f, doe, dcr) => (f >= doe ? -1 : f >= (doe + dcr) / 2 ? 0 : f >= dcr ? 1 : 2);
const CRISIS_NAME = () => ({ '-1': t('normal'), 0: t('alert'), 1: t('crisis'), 2: t('severe crisis') });
function allocation(d) {
  const sf = d.streamflow; if (!sf) return `<p class="empty">${t('No river gauge for this site, so there is no drought allocation. Gauged pilot rivers: Sanaga (Edéa), Benue (Garoua), Logone (Kousséri), Nyong (Mbalmayo).')}</p>`;
  const flow = flowOverride ?? sf.p50, lvl = crisis(flow, sf.doe, sf.dcr);
  const rows = sf.allocation.actors.map((a) => {
    const q = Math.max(a.demand * SCALING[lvl][a.priority], 0.1 * a.demand), max = Math.max(...sf.allocation.actors.map((x) => x.demand));
    return `<div class="alloc-row"><span>${esc(t(a.name))}<br><span class="hint">${a.priority === 2 ? t('vital · protected') : a.priority === 1 ? t('essential') : t('deferrable')}</span></span>
      <span class="alloc-bar" title="${esc(t('quota'))} ${num(q, 1)} / ${esc(t('demand'))} ${num(a.demand, 1)}"><i style="width:${(q / max) * 100}%"></i><u style="left:${(a.demand / max) * 100}%"></u></span><b>${Math.round((q / a.demand) * 100)}%</b></div>`;
  }).join('');
  return `<dl class="kv"><dt>${t('7-day flow forecast')}</dt><dd>P25 ${num(sf.p10)} · <b>P50 ${num(sf.p50)}</b> · P75 ${num(sf.p90)} m³/s <span class="hint">(GloFAS)</span></dd>
      <dt>${t('Thresholds')}</dt><dd>${t('alert')} ${num(sf.doe)} · ${t('crisis')} ${num(sf.dcr)} m³/s <span class="hint">${t('(10th and 3rd percentile of 10 years of flow)')}</span></dd></dl>
    <label for="flow">${t('What if the river flow were…')} <b id="flow-v">${num(flow)} m³/s</b> → <span class="lvl ${lvl >= 1 ? 'lvl-unsafe' : lvl === 0 ? 'lvl-caution' : 'lvl-safe'}">${esc(CRISIS_NAME()[lvl])}</span></label>
    <input type="range" id="flow" min="${Math.round(sf.dcr * 0.5)}" max="${Math.round(Math.max(sf.p90, sf.doe) * 1.3)}" value="${Math.round(flow)}">
    <p class="hint">${t('Bars: share of usual demand allowed (quota); black tick: usual demand. Demands are a planning scenario.')}</p>${rows}
    <p class="hint">${t('Over-users are fined in proportion to income; under-users are rewarded when the river is stressed. Drinking water and clinics are never cut or fined.')}</p>`;
}

function drawDetail() {
  const box = $('#detail'), d = detail;
  if (!d) { box.innerHTML = `<p class="empty">${t('Select a water point on the map or in the table.')}</p>`; return; }
  const sc = d.score, lt = d.latest, lang = LANG;
  const tabs = [['overview', t('Overview')], ['forecast', t('Forecast')], ['chemistry', t('Chemistry')], ['tests', t('Field tests')], ['allocation', t('Drought allocation')], ['sources', t('Live sources')]];
  let body = '';
  if (tab === 'overview') {
    body = `<div class="gauge">${gauge(sc.score, sc.level)}<div>${levelBadge(sc.level)} <span class="badge b-info">${t('confidence')}: ${esc(t(sc.confidence))}</span>
        <p style="margin:.5rem 0 0">${esc(sc.advice[lang])}</p></div></div>
      <h3>${t('Why this score')}</h3><ul class="drivers">${sc.drivers.map((x) => `<li><span>${esc(x[lang])}</span><b>−${num(x.impact, 0)}</b><span class="bar"><i style="width:${Math.min(100, x.impact * 2)}%"></i></span></li>`).join('') || `<li>${t('No major risk factors.')}</li>`}</ul>
      <dl class="kv"><dt>${t('Source')}</dt><dd>${esc(sourceName(d.source_type))} · ${esc(t('{b} basin', { b: d.basin }))}</dd><dt>${t('People served')}</dt><dd>${d.population_served ? `${num(d.population_served)} <span class="hint">${t('(city, GeoNames)')}</span>` : '–'}</dd>
        <dt>${t('Sanitation coverage')}</dt><dd>${d.sanitation_coverage == null ? '–' : `${num(d.sanitation_coverage * 100)}% <span class="hint">(${esc(t(d.live?.signals?.sanitation_used?.scope || 'national'))}, World Bank ${d.live?.signals?.sanitation_used?.year || ''})</span>`}</dd><dt>${t('Rain, last 7 days')}</dt><dd>${num(lt.rain_7d_mm)} mm (${t('normal')} ≈ ${num(lt.rain_norm_7d_mm)} mm)</dd>
        <dt>${t('Outbreak reports')}</dt><dd>${outbreakText(d)}</dd>
        <dt>${t('River flow')}</dt><dd>${riverText(d)}</dd>
        <dt>${t('Latest field test')}</dt><dd>${lt.field_wqi ? `${day(d.live?.signals?.field_test?.date || lt.date)} · WQI ${num(lt.field_wqi.score, 0)}` : `${t('None yet')} · <a href="/field">${t('test it with the Field Kit')}</a>`}</dd>
        <dt>${t('Anomaly check')}</dt><dd>${lt.anomaly.is_anomaly ? `<span class="lvl lvl-unsafe">${t('Unusual')}</span> ${esc(lt.anomaly.driver === 'flood_alert' ? t('GDACS flood alert nearby') : t('river flow far above normal'))}` : t('Normal for this site')}</dd></dl>
      <p class="hint">${esc(t('Decision support only — confirm with a laboratory test where possible.'))}</p>`;
  } else if (tab === 'forecast') {
    const min = d.forecast.reduce((a, f) => (f.p10 < a.p10 ? f : a), d.forecast[0]);
    body = !min ? `<p class="hint">${esc(t('The weather service did not answer for this site on the last refresh. JalMaji retries on its own; the forecast will be back shortly.'))}</p>` : chart(d) + `<p>${t('Lowest expected point in the next 16 days: around {d}, score {m} (could fall to {lo}).', { d: day(min.date), m: num(min.p50), lo: num(min.p10) })}</p>`;
  } else if (tab === 'chemistry') {
    const c = lt.satellite_chemistry || {};
    body = `<p>${t('Estimated from satellite and climate data by the chemistry model, useful where no lab test exists.')}</p>
      <div class="chem">${chemCard('alkalinity_mg_l', c.alkalinity_mg_l)}${chemCard('conductivity_us_cm', c.conductivity_us_cm)}${chemCard('phosphorus_ug_l', c.phosphorus_ug_l)}</div>
      <p class="hint">${t('Model-based WQI')}: <b>${num(lt.satellite_wqi?.score, 0)}</b> (${esc(t(lt.satellite_wqi?.band || 'unknown'))}). ${t('Satellites cannot see bacteria, so field tests always take priority.')}</p>${credBox(d.live?.chemistry?.credibility)}
      <div class="scroll"><table><thead><tr><th>${t('Month')}</th><th>${t('Alkalinity (mg/L)')}</th><th>${t('Conductivity (µS/cm)')}</th><th>${t('Phosphorus (µg/L)')}</th></tr></thead>
      <tbody>${d.chemistry_monthly.slice(-6).reverse().map((m) => `<tr><td>${esc(m.month)}</td><td>${num(m.alkalinity_mg_l)}</td><td>${num(m.conductivity_us_cm)}</td><td>${num(m.phosphorus_ug_l)}</td></tr>`).join('')}</tbody></table></div>`;
  } else if (tab === 'tests') {
    const cols = ['ph', 'turbidity_ntu', 'conductivity_us_cm', 'nitrate_mg_l', 'ecoli_cfu_100ml'];
    const community = (d.community_readings || []).map((r) => ({ date: r.created_at.slice(0, 10), ...r.readings, reporter: t('Field Kit submission') }));
    body = `<div class="scroll"><table><thead><tr><th>${t('Date')}</th>${cols.map((c) => `<th>${esc(PARAM_LABEL()[c])}</th>`).join('')}</tr></thead>
      <tbody>${[...community, ...d.readings.slice().reverse()].map((r) => `<tr><td>${day(r.date)}<br><span class="hint">${esc(r.reporter || '')}</span></td>${cols.map((c) => `<td${c === 'ecoli_cfu_100ml' && r[c] > 0 ? ' style="color:var(--bad);font-weight:700"' : ''}>${r[c] == null ? '–' : num(r[c], c === 'ph' ? 1 : 0)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  } else if (tab === 'sources') body = sourcesBox(d);
  else body = allocation(d);

  box.innerHTML = `<p class="eyebrow">${esc(d.id)} · ${esc(t(d.region))}</p><h2 style="margin-top:0">${esc(d.name)}</h2>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" data-tab="${k}">${esc(l)}</button>`).join('')}</div><div>${body}</div>`;
  $$('[data-tab]', box).forEach((b) => (b.onclick = () => { tab = b.dataset.tab; drawDetail(); }));
  const r = $('#flow', box); if (r) r.oninput = () => { flowOverride = +r.value; drawDetail(); $('#flow')?.focus(); };
}
async function select(id) {
  selected = id; flowOverride = null;
  drawMap(); drawTable();
  try { detail = cache.get(id) || await api(`/api/sites/${encodeURIComponent(id)}`); cache.set(id, detail); } catch (e) { $('#detail').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  if (selected === id) drawDetail();
  history.replaceState(null, '', `#${id}`);
}

// ---------------------------------------------------------------- alerts + feed
function sms(a) {
  const head = LANG === 'fr' ? { boil: 'FAITES BOUILLIR', unsafe: 'NE PAS BOIRE', caution: 'PRUDENCE', safe: 'OK' } : { boil: 'BOIL WATER', unsafe: 'DO NOT DRINK', caution: 'CAUTION', safe: 'OK' };
  const why = a.drivers[0] ? (LANG === 'fr' ? a.drivers[0].fr : a.drivers[0].en) : '';
  const msg = `JalMaji ${a.site_id} ${a.city}: ${head[a.level]}. ${LANG === 'fr' ? 'Cause' : 'Why'}: ${why}. ${LANG === 'fr' ? 'Bouillir 1 min ou chlorer. Diarrhée = centre de santé.' : 'Boil 1 min or chlorinate. Diarrhoea = see a clinic.'}`;
  return msg.length > 160 ? msg.slice(0, 157) + '…' : msg;
}
function drawAlerts() {
  const box = $('#alerts');
  if (!alerts.length) { box.innerHTML = `<p class="empty">${t('No active alerts.')}</p>`; return; }
  box.innerHTML = alerts.map((a, i) => `<div class="alert-item">${levelBadge(a.level)}<b><a href="#${esc(a.site_id)}" data-go="${esc(a.site_id)}">${esc(a.city)}</a> · ${esc(a.site)}${a.anomaly ? ` <span class="badge b-bad">${t('anomaly')}</span>` : ''}</b>
    <p>${esc(a.drivers.map((x) => x[LANG]).join(' · '))}</p><p><button class="btn sm" data-sms="${i}">${t('Preview SMS')}</button></p><p id="sms-${i}" hidden></p></div>`).join('');
  $$('[data-go]', box).forEach((l) => (l.onclick = (e) => { e.preventDefault(); select(l.dataset.go); $('#detail').scrollIntoView({ behavior: 'smooth' }); }));
  $$('[data-sms]', box).forEach((b) => (b.onclick = () => { const p = $(`#sms-${b.dataset.sms}`); const m = sms(alerts[+b.dataset.sms]); p.hidden = !p.hidden; p.innerHTML = `<span class="sms">${esc(m)}</span><br><span class="hint">${m.length}/160 ${t('characters')}</span>`; }));
}
async function drawFeed() {
  const box = $('#feed');
  let r = [], c = [];
  try { [r, c] = await Promise.all([api('/api/field-readings'), api('/api/community-reports')]); } catch { /* offline */ }
  const KIND = { smell: t('Bad smell'), colour: t('Strange colour'), illness: t('People are sick'), broken: t('Broken pump / tap'), dry: t('Source is dry'), other: t('Other') };
  const items = [
    ...r.map((x) => ({ at: x.created_at, html: `${levelBadge(x.assessment.level)} <b>${esc(x.site_id)}</b> · ${t('field test')} · WQI ${num(x.assessment.wqi.score, 0)}` })),
    ...c.map((x) => ({ at: x.created_at, html: `<span class="badge b-warn">${t('report')}</span> <b>${esc(x.site_id)}</b> · ${esc(KIND[x.kind] || x.kind)}${x.note ? ` — ${esc(x.note)}` : ''}` })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
  box.innerHTML = items.length ? `<ul class="plain" style="list-style:none;padding:0;margin:0">${items.map((i) => `<li style="padding:.45rem 0;border-bottom:1px solid var(--line2)">${i.html}<br><span class="hint">${day(i.at)}</span></li>`).join('')}</ul>`
    : `<p class="empty">${t('Nothing yet. Submissions from the Field Kit and Community Alerts pages appear here.')}</p>`;
}

async function load() {
  try { [sites, summary] = await Promise.all([api('/api/sites'), api('/api/summary')]); alerts = await api(`/api/alerts?lang=${LANG}`); } catch (e) { $('#detail').innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  drawHead(); drawMap(); drawTable(); drawAlerts(); drawFeed();
  const want = location.hash.slice(1).toUpperCase();
  select(sites.find((s) => s.id === want)?.id || [...sites].sort((a, b) => a.score - b.score)[0]?.id);
}
$('#filter').onchange = drawTable;
onLang(() => { drawHead(); drawMap(); drawTable(); drawAlerts(); drawDetail(); drawFeed(); });
load();
