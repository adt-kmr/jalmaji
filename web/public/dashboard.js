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
