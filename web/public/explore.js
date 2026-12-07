// Explore: the JalMaji pipeline for any place on Earth, live. The globe is painted with World Bank / JMP
// data, GDACS floods and the model's training rivers; a click streams the real pipeline from the server
// (each public source lights up the moment it answers) and ends in one plain verdict you can hear or send.
import { $, $$, api, day, esc, guideCard, guideL as L2, initPage, LANG, levelBadge, levelName, num, onLang, t, announce } from '/common.js';
import { mountGlobe, rampColor } from '/globe.js';
import { animate, stagger } from '/vendor/anime.js';

initPage();
const isDark = () => document.documentElement.dataset.theme === 'dark';
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let globe = null, world = null, current = null, stream = null, lastResult = null;

// real places worth a look (water-stressed, cholera-affected, flood-prone, or the model's home ground)
const PICKS = [
  ['Douala, Cameroon', 4.05, 9.7, 'river'], ['Lake Chad · Bol', 13.46, 14.71, 'river'], ['Dhaka, Bangladesh', 23.81, 90.41, 'river'],
  ['Varanasi · Ganges', 25.32, 83.01, 'river'], ['Port-au-Prince, Haiti', 18.54, -72.34, 'tap'], ['Vaal River, South Africa', -26.7, 27.85, 'river'],
];

// ------------------------------------------------------------------ globe
async function initGlobe() {
  globe = await mountGlobe($('#globe'), { dark: isDark(), onPick: (p) => check(p.lat, p.lon), onHover: hover });
  if (!globe) { $('#globe-fallback').hidden = false; return; }
  try {
    world = await api('/api/live/world');
    globe.setAccess(world.water_basic_by_numeric || {});
    globe.setTraining(world.train_sites.map(([a, b]) => [a, b]));
    globe.setFloods(world.floods.map((f) => [f.lat, f.lon]));
    $('#n-floods').textContent = `(${num(world.floods.length)})`;
    $('#n-train').textContent = `(${num(world.train_sites.length)})`;
    drawTicker();
  } catch { /* the globe still works without layers */ }
  try { const s = await api('/api/sites'); globe.setPilot(s.map((x) => [x.lat, x.lon])); } catch { /* */ }
  globe.flyTo(8, 15, 4.4);
}
function hover(p, e) {
  const box = $('#hover');
  if (!p) { box.classList.remove('on'); return; }
  const c = globe.countryAt(p.lat, p.lon);
  box.innerHTML = `<b>${esc(c?.name || t('Ocean'))}</b> ${fmtLL(p.lat, p.lon)}${c?.access ? `<br>${t('{p}% have basic drinking water', { p: num(c.access.value) })} <span>(${c.access.year})</span>` : ''}`;
  const r = $('#globe').getBoundingClientRect();
  box.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 14}px)`; box.classList.add('on');
}
const fmtLL = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
function drawTicker() {
  const ob = world?.outbreaks || [];
  $('#who').innerHTML = ob.length ? `<b>${t('WHO water-borne outbreak news')}</b><div class="xp-tk"><div>${ob.concat(ob).map((o) => `<a href="${esc(o.url)}" target="_blank" rel="noopener">${esc(o.title)} <span>${day(o.date)}</span></a>`).join('')}</div></div>` : '';
}

// ------------------------------------------------------------------ search
function picks() {
  $('#picks').innerHTML = PICKS.map(([n, , , ], i) => `<button type="button" class="chip" data-pick="${i}">${esc(n)}</button>`).join('');
  $$('[data-pick]').forEach((b) => (b.onclick = () => { const [n, la, lo, src] = PICKS[+b.dataset.pick]; $('#src').value = src; check(la, lo, n); }));
}
$('#search').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('#q').value.trim(), ul = $('#results');
  if (q.length < 2) return;
  try {
    const r = await api(`/api/live/search?q=${encodeURIComponent(q)}`);
    ul.innerHTML = r.length ? r.map((x, i) => `<li role="option"><button type="button" data-r="${i}"><b>${esc(x.name)}</b> <span>${esc([x.admin1, x.country].filter(Boolean).join(', '))}${x.population ? ` · ${num(x.population)}` : ''}</span></button></li>`).join('')
      : `<li class="empty">${t('No place found.')}</li>`;
    ul.hidden = false;
    $$('[data-r]', ul).forEach((b) => (b.onclick = () => { const x = r[+b.dataset.r]; ul.hidden = true; check(x.lat, x.lon, `${x.name}${x.country ? `, ${x.country}` : ''}`); }));
  } catch (err) { $('#err').textContent = err.message; }
};
$('#locate').onclick = () => {
  if (!navigator.geolocation) { $('#err').textContent = t('Location is not available on this device.'); return; }
  navigator.geolocation.getCurrentPosition((p) => check(p.coords.latitude, p.coords.longitude, t('My location')), () => { $('#err').textContent = t('Location permission was refused.'); }, { timeout: 10000 });
};

// ------------------------------------------------------------------ the pipeline, streamed
function check(lat, lon, name = null) {
  stream?.close();
  current = { lat, lon, name: name || fmtLL(lat, lon) };
  $('#err').textContent = '';
  globe?.flyTo(lat, lon); globe?.mark(lat, lon);
  const pipe = $('#pipe'); pipe.hidden = false;
  $$('.st', pipe).forEach((s) => s.classList.remove('on', 'done'));
  $('#srcs').innerHTML = ''; $('#predict').innerHTML = $('#verify').innerHTML = $('#act').innerHTML = '';
  stage('sense');
  announce(t('Checking {p}…', { p: current.name }));
  waterPoints(lat, lon);
  const u = `/api/live/stream?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&src=${$('#src').value}&name=${encodeURIComponent(current.name)}`;
  stream = new EventSource(u);
  stream.addEventListener('source', (e) => source(JSON.parse(e.data)));
  stream.addEventListener('stage', (e) => { const d = JSON.parse(e.data); stage(d.stage); if (d.stage === 'verify' && d.chemistry) predict(d.chemistry); });
  stream.addEventListener('result', (e) => { stream.close(); result(JSON.parse(e.data)); });
  stream.addEventListener('failure', (e) => { stream.close(); $('#err').textContent = JSON.parse(e.data).error; });
  stream.onerror = () => { if (stream.readyState === EventSource.CLOSED) return; stream.close(); if (!lastResult || lastResult.lat !== lat) $('#err').textContent = t('Connection lost. Try again.'); };
  if (innerWidth < 900) pipe.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}
function stage(s) {
  const order = ['sense', 'predict', 'verify', 'act'], i = order.indexOf(s);
  $$('#pipe .st').forEach((el) => { const j = order.indexOf(el.dataset.st); el.classList.toggle('done', j < i); el.classList.toggle('on', j === i); });
}
function source(d) {
  let li = $(`#srcs [data-id="${d.id}"]`);
  if (!li) { li = document.createElement('li'); li.dataset.id = d.id; li.innerHTML = `<i></i><span>${esc(t(d.label))}</span><b></b>`; $('#srcs').append(li); if (!calm) animate(li, { opacity: [0, 1], translateX: [-10, 0], duration: 350, ease: 'outExpo' }); }
  if (d.state === 'done') { li.className = d.ok ? 'ok' : 'bad'; $('b', li).textContent = d.ok ? `${num(d.ms)} ms` : t('unavailable'); }
  else li.className = 'wait';
}
const PL = () => ({ alkalinity_mg_l: [t('Alkalinity'), 'mg/L'], conductivity_us_cm: [t('Conductivity'), 'µS/cm'], phosphorus_ug_l: [t('Phosphorus'), 'µg/L'] });
function predict(c) {
  const cr = c.credibility;
  $('#predict').innerHTML = `<div class="xp-chem">${Object.entries(PL()).map(([k, [l, u]]) => `<div><b data-v="${c[k]}">0</b><span>${esc(l)} <em>${u}</em></span></div>`).join('')}</div>
    <div class="xp-meter" title="${esc(t('Share of the model’s attention on live, in-range inputs'))}"><span>${t('Model support')}</span><i><u style="width:${Math.round(cr.support * 100)}%"></u></i><b>${Math.round(cr.support * 100)}%</b></div>`;
  $$('#predict [data-v]').forEach((el) => { const o = { v: 0 }, end = +el.dataset.v;
    if (calm) { el.textContent = num(end, 1); return; }
    animate(o, { v: end, duration: 1200, ease: 'outExpo', onUpdate: () => { el.textContent = num(o.v, 1); } }); });
}
async function waterPoints(lat, lon) {
  const box = $('#verify');
  box.innerHTML = `<p class="hint">${t('Looking for mapped water points nearby (OpenStreetMap)…')}</p>`;
  try {
    const w = await api(`/api/live/waterpoints?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&r=3000`);
    if (current?.lat !== lat) return;
    box.dataset.osm = JSON.stringify(w.slice(0, 5));
    box.dataset.n = w.length;
  } catch { box.dataset.osm = ''; box.dataset.n = '-1'; }
  if (lastResult?.lat === lat) drawVerify(lastResult);
}
const KIND = () => ({ drinking_water: t('drinking-water point'), water_well: t('well'), spring: t('spring'), water_tap: t('tap'), water_point: t('water point') });
function drawVerify(r) {
  const box = $('#verify'), n = +(box.dataset.n ?? -2), osm = box.dataset.osm ? JSON.parse(box.dataset.osm) : [];
  const ft = r.signals.field_test;
  box.innerHTML = `${ft ? `<p>${t('Community field test')}: ${day(ft.date)} · WQI ${num(ft.wqi?.score, 0)}</p>` : `<p>${t('No community field test here yet. A test with a strip kit outranks every model.')} <a href="/field">${t('Open the Field Kit')}</a></p>`}
    <p class="hint">${n === -2 ? t('Looking for mapped water points nearby (OpenStreetMap)…') : n < 0 ? t('OpenStreetMap did not answer.') : t('{n} mapped water points within 3 km (OpenStreetMap).', { n: num(n) })}</p>
    ${osm.length ? `<ul class="xp-osm">${osm.map((p) => `<li>${esc(p.name || KIND()[p.kind] || p.kind)} <span>${num(p.km, 2)} km</span></li>`).join('')}</ul>` : ''}`;
}

// ------------------------------------------------------------------ the verdict
const COL = { safe: '#2d8a5f', caution: '#d9a400', boil: '#e07b1a', unsafe: '#c0392b' };
function spark(fc) {
  if (!fc.length) return '';
  const W = 300, H = 70, X = (i) => 4 + (i / (fc.length - 1)) * (W - 8), Y = (v) => 6 + (1 - v / 100) * (H - 12);
  const band = `M${fc.map((f, i) => `${X(i)} ${Y(f.p90)}`).join(' L')} L${fc.map((f, i) => [i, f]).reverse().map(([i, f]) => `${X(i)} ${Y(f.p10)}`).join(' L')}Z`;
  return `<svg class="xp-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('16-day outlook'))}"><path d="${band}" class="b"/><path d="M${fc.map((f, i) => `${X(i)} ${Y(f.p50)}`).join(' L')}" class="m"/>
    <line x1="4" x2="${W - 4}" y1="${Y(58)}" y2="${Y(58)}" class="g"/><line x1="4" x2="${W - 4}" y1="${Y(40)}" y2="${Y(40)}" class="g"/></svg>
    <p class="hint">${t('16-day outlook from 31 rain-forecast runs: line = most likely, band = range.')}</p>`;
}
function result(r) {
  lastResult = r;
  stage('act'); $$('#pipe .st').forEach((el) => el.classList.add('done'));
  if (r.chemistry) predict({ ...r.chemistry, credibility: r.chemistry.credibility });
  const cr = r.chemistry?.credibility;
  if (cr) $('#predict').insertAdjacentHTML('beforeend', `<p class="hint">${t('Nearest river the model learned from: {k} km away.', { k: num(cr.nearest_training_km) })} ${cr.outside.length ? t('Outside its training range: {f}.', { f: cr.outside.join(', ') }) : ''}</p>`);
  drawVerify(r);
  const s = r.score, sg = r.signals, c = 2 * Math.PI * 52;
  const facts = [
    sg.rain_7d_mm != null && [t('Rain, last 7 days'), `${num(sg.rain_7d_mm)} mm`, `${t('normal')} ${num(sg.rain_norm_7d_mm)} mm`],
    sg.river && [t('River flow'), `${num(sg.river.discharge)} m³/s`, sg.river.high_now ? t('far above normal') : sg.river.flood_ahead ? t('flood peak ahead') : `${t('normal')} ${num(sg.river.normal)}`],
    sg.sanitation_used && [t('Basic sanitation'), `${num(sg.sanitation_used.value)}%`, `${t(sg.sanitation_used.scope)} · ${sg.sanitation_used.year}`],
    sg.water_basic && [t('Basic drinking water'), `${num(sg.water_basic.value)}%`, `${t('national')} · ${sg.water_basic.year}`],
    sg.outbreak_news?.length && [t('WHO outbreak news'), esc(sg.outbreak_news[0].title), day(sg.outbreak_news[0].date)],
    sg.floods_nearby?.length && [t('Flood alert'), esc(sg.floods_nearby[0].name || 'GDACS'), `${num(sg.floods_nearby[0].km)} km`],
  ].filter(Boolean);
  $('#act').innerHTML = `<div class="xp-verdict lv-${s.level}">
      <svg viewBox="0 0 120 120" class="xp-gauge" aria-hidden="true"><circle cx="60" cy="60" r="52" class="bg"/><circle cx="60" cy="60" r="52" class="fg" stroke="${COL[s.level]}" stroke-dasharray="0 ${c}"/><text x="60" y="66" text-anchor="middle">${Math.round(s.score)}</text></svg>
      <div><p class="xp-place">${esc(r.name || current?.name || '')} · ${esc(r.country?.name || '')}</p>${levelBadge(s.level)} <span class="badge b-info">${t('confidence')}: ${esc(t(s.confidence))}</span>
        <p class="xp-advice">${esc(s.advice[LANG] || s.advice.en)}</p></div></div>
    ${s.drivers.length ? `<p class="xp-why"><b>${t('Why')}:</b> ${s.drivers.map((d) => esc(d[LANG] || d.en)).join(' · ')}</p>` : ''}
    ${guideCard(r.guide)}
    <dl class="xp-facts">${facts.map(([a, b, c2]) => `<div><dt>${a}</dt><dd>${b}<span>${c2}</span></dd></div>`).join('')}</dl>
    ${spark(r.forecast)}
    <div class="xp-actions"><button class="btn" id="speak" type="button">${t('Hear it')}</button><a class="btn ghost" id="sms" href="#">${t('Send as SMS')}</a><a class="btn ghost" href="/call?lat=${r.lat}&lon=${r.lon}&name=${encodeURIComponent(r.name || current?.name || '')}">${t('Call simulation')}</a></div>
    <p class="hint">${t('Computed in {s} s from {n} live sources.', { s: num(r.generated_ms / 1000, 1), n: r.sources.filter((x) => x.ok).length })} ${esc(t(s.disclaimer))}</p>`;
  const fg = $('#act .fg'), end = (s.score / 100) * c;
  if (calm) fg.setAttribute('stroke-dasharray', `${end} ${c}`);
  else { const o = { v: 0 }; animate(o, { v: end, duration: 1400, ease: 'outExpo', onUpdate: () => fg.setAttribute('stroke-dasharray', `${o.v} ${c}`) });
    animate($$('#act .xp-facts > div'), { opacity: [0, 1], translateY: [8, 0], delay: stagger(70), duration: 500, ease: 'outExpo' }); }
  $('#sms').href = `sms:?body=${encodeURIComponent(smsText(r))}`;
  $('#speak').onclick = () => speak(sayText(r));
  announce(`${levelName(s.level)}. ${s.advice[LANG] || s.advice.en}`);
}
const smsText = (r) => `JalMaji ${r.name || ''}: ${r.guide ? L2(r.guide.sms) : `${levelName(r.score.level).toUpperCase()} (${Math.round(r.score.score)}/100). ${r.score.advice[LANG] || r.score.advice.en}`}`.slice(0, 300);
export const sayText = (r) => `${t('Water check for {p}.', { p: r.name || r.country?.name || '' })} ${levelName(r.score.level)}. ${r.score.drivers[0] ? `${t('Main reason')}: ${r.score.drivers[0][LANG] || r.score.drivers[0].en}. ` : ''}${r.score.advice[LANG] || r.score.advice.en}${r.guide ? ` ${(r.guide.voice[LANG] || r.guide.voice.en).slice(1).join(' ')}` : ''}`;
function speak(text) {
  if (!('speechSynthesis' in window)) { $('#err').textContent = t('Speech is not available in this browser.'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = LANG === 'fr' ? 'fr-FR' : 'en-GB'; u.rate = 0.95;
  const v = speechSynthesis.getVoices().find((x) => x.lang.startsWith(LANG)); if (v) u.voice = v;
  speechSynthesis.speak(u);
}

// ------------------------------------------------------------------ boot
$$('[data-layer]').forEach((c) => (c.onchange = () => globe?.toggle(c.dataset.layer, c.checked)));
picks();
initGlobe().then(() => {
  const q = new URLSearchParams(location.search), la = +q.get('lat'), lo = +q.get('lon');
  if (q.has('lat') && Number.isFinite(la) && Number.isFinite(lo)) check(la, lo, q.get('name'));
});
onLang(() => { globe?.setDark(isDark()); picks(); drawTicker(); if (lastResult) result(lastResult); });
$('.xp-ramp i').style.background = `linear-gradient(90deg, ${[30, 60, 85, 100].map((v) => `rgb(${rampColor(v).join(',')})`).join(',')})`;
