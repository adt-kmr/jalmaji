// Explore: the JalMaji pipeline for any place on Earth, live. The globe is painted with World Bank / JMP
// data, GDACS floods and the model's training rivers; a click streams the real pipeline from the server
// (each public source lights up the moment it answers) and ends in one plain verdict you can hear or send.
import { $, $$, api, day, esc, initPage, LANG, levelBadge, levelName, num, onLang, t, announce } from '/common.js';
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
