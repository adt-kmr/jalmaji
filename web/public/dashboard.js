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
