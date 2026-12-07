import { $, $$, LANG, api, esc, icon, initPage, levelBadge, levelName, num, onLang, t } from '/common.js';
import { animate, stagger } from '/vendor/anime.js';
import { scene } from '/scenes.js';

initPage();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const drawIcons = () => $$('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
$('#seal-drop').dataset.icon = 'drop';
drawIcons();

// ---------- header: transparent over the river, solid once you scroll ----------
const top = $('header.top');
const onScroll = () => top.classList.toggle('solid', scrollY > innerHeight * 0.55);
addEventListener('scroll', onScroll, { passive: true }); onScroll();

// ---------- hero: the living river (three.js, loaded after first paint) ----------
let river = null;
const isDark = () => document.documentElement.dataset.theme === 'dark';
requestAnimationFrame(async () => {
  try {
    const { mountRiver } = await import('/hero3d.js');
    river = mountRiver($('.hx-canvas'), { dark: isDark() });
  } catch (e) { console.warn('river fallback', e); }
  if (!river) $('.hx-canvas').hidden = true;     // CSS gradient fallback stays visible
});

// headline: letters rise out of the water, one after another
function splitTitle(play) {
  $$('[data-split]').forEach((el) => {
    const words = el.textContent.trim().split(/\s+/);
    el.innerHTML = words.map((w) => `<span class="w">${[...w].map((c) => `<span class="ch">${esc(c)}</span>`).join('')}</span>`).join(' ');
    el.setAttribute('aria-label', words.join(' '));
  });
  if (!play || calm) return;
  animate('.hx-title .ch', { translateY: ['110%', '0%'], rotate: [12, 0], opacity: [0, 1], duration: 900, delay: stagger(28, { start: 150 }), ease: 'outExpo' });
}
splitTitle(true);
if (!calm) {
  animate(['.hx-pill', '.hx-lead', '.hx-three', '.hx .l-cta', '.hx .seal-line'], { translateY: [24, 0], opacity: [0, 1], duration: 900, delay: stagger(110, { start: 700 }), ease: 'outQuart' });
  animate('.hx-live', { translateX: [40, 0], opacity: [0, 1], duration: 1100, delay: 1000, ease: 'outExpo' });
  animate('.hx .sticker', { scale: [0, 1], opacity: [0, 1], duration: 800, delay: stagger(140, { start: 1500 }), ease: 'outBack(2)' });
}

// magnetic buttons: drift toward the cursor a little
$$('.mag').forEach((b) => {
  b.addEventListener('pointermove', (e) => {
    if (calm || e.pointerType !== 'mouse') return;
    const r = b.getBoundingClientRect();
    b.style.transform = `translate(${((e.clientX - r.left) / r.width - 0.5) * 10}px, ${((e.clientY - r.top) / r.height - 0.5) * 8}px)`;
  });
  b.addEventListener('pointerleave', () => { b.style.transform = ''; });
});

// ---------- live ticker in the hero ----------
let sites = [], summary = null, tickIdx = 0, tickTimer = 0;
const ring = (s, l) => {
  const c = { safe: '#3ddc97', caution: '#f2c14e', boil: '#ffa04d', unsafe: '#ff6b6b' }[l] || '#ccc', len = 2 * Math.PI * 16;
  return `<span class="ring-s"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="none" stroke="rgba(255,255,255,.15)" stroke-width="4"/><circle cx="20" cy="20" r="16" fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(len * s / 100).toFixed(1)} ${len.toFixed(1)}"/></svg><b>${Math.round(s)}</b></span>`;
};
function drawTicker(animateIn) {
  const ul = $('#hx-ticker'); if (!ul || !sites.length) return;
  const pick = Array.from({ length: 4 }, (_, i) => sites[(tickIdx + i) % sites.length]);
  ul.innerHTML = pick.map((s) => `<li>${ring(s.score, s.level)}<span class="nm">${esc(s.city)}<small>${esc(s.name)}</small></span>${levelBadge(s.public_level || s.level)}</li>`).join('');
  if (animateIn && !calm) animate('#hx-ticker li', { translateY: [14, 0], opacity: [0, 1], duration: 600, delay: stagger(70), ease: 'outQuart' });
}
function startTicker() {
  clearInterval(tickTimer); drawTicker(true);
  if (!calm) tickTimer = setInterval(() => { tickIdx = (tickIdx + 1) % sites.length; drawTicker(true); }, 3600);
}

// ---------- the 3-tap phone demo, played with real pilot data ----------
const DEMO = ['YAO-MEF', 'LIM-CHP', 'MAR-TSA'];
const details = new Map();
const ph = { stage: $('.phone-stage'), home: $('.ph-home'), app: $('.ph-app'), input: $('.ph-input'), typed: $('.ph-typed'), btn: $('.ph-btn'),
  scan: $$('.ph-scan li'), result: $('.ph-result'), finger: $('.ph-finger'), steps: $$('#taps-steps li'), cap: $('#taps-cap') };
let demoOn = false, demoRun = 0;
const setStep = (n) => ph.steps.forEach((li) => { const k = +li.dataset.step; li.classList.toggle('on', k === n); li.classList.toggle('done', k < n); });
function fingerTo(el, dur = 700) {
  const sr = ph.finger.parentElement.getBoundingClientRect(), r = el.getBoundingClientRect();
  return animate(ph.finger, { left: `${r.left - sr.left + r.width / 2 - 21}px`, top: `${r.top - sr.top + r.height / 2 - 21}px`, opacity: 1, duration: dur, ease: 'inOutQuad' });
}
const tap = async () => { ph.finger.classList.remove('tap'); void ph.finger.offsetWidth; ph.finger.classList.add('tap'); await wait(260); };
function resultCard(d) {
  const sc = d.score, drivers = (sc.drivers || []).slice(0, 2).map((x) => x[LANG] || x.en);
  return `<div class="big"><b>${esc(levelName(sc.level))}</b><span class="sc">${Math.round(sc.score)}</span></div>
    <p class="why">${esc(d.city)} · ${drivers.length ? esc(t('Why')) + ': ' + esc(drivers.join(', ')) : esc(t('No major risk factors.'))}</p>
    <p class="do">${esc(sc.advice?.[LANG] || sc.advice?.en || '')}</p>`;
}
async function playOnce(run) {
  const id = DEMO[demoRun % DEMO.length], d = details.get(id);
  const alive = () => demoOn && run === demoRunToken;
  // reset
  ph.home.style.opacity = 1; ph.home.style.transform = ''; ph.app.style.opacity = 0; ph.app.style.transform = 'scale(.6)';
  ph.typed.textContent = ''; ph.input.classList.remove('focus'); ph.scan.forEach((li) => { li.classList.remove('ok'); li.style.opacity = 0; });
  ph.result.style.opacity = 0; ph.result.style.transform = 'translateY(40px) scale(.9)'; ph.finger.style.opacity = 0; setStep(0);
  ph.cap.textContent = d ? t('Live demo with today’s pilot data for {s}', { s: `${d.city} (${id})` }) : '';
  await wait(700); if (!alive()) return;
  // 1 — open
  setStep(1); fingerTo($('.ph-jm')); await wait(720); await tap(); if (!alive()) return;
  animate(ph.home, { opacity: 0, scale: 1.4, duration: 450, ease: 'inQuad' });
  animate(ph.app, { opacity: [0, 1], scale: [0.6, 1], duration: 600, ease: 'outBack(1.4)' });
  await wait(900); if (!alive()) return;
  // 2 — type the code
  setStep(2); fingerTo(ph.input); await wait(720); await tap(); ph.input.classList.add('focus');
  for (const c of id) { if (!alive()) return; ph.typed.textContent += c; await wait(c === '-' ? 200 : 140); }
  await wait(350); if (!alive()) return;
  // 3 — check, and watch everything JalMaji reads in a second
  setStep(3); fingerTo(ph.btn); await wait(720); ph.btn.classList.add('press'); await tap(); ph.btn.classList.remove('press'); ph.input.classList.remove('focus');
  animate(ph.finger, { opacity: 0, duration: 300 });
  for (const li of ph.scan) {
    if (!alive()) return;
    animate(li, { opacity: [0, 1], translateX: [-8, 0], duration: 250, ease: 'outQuad' });
    await wait(240); li.classList.add('ok');
  }
  if (!d || !alive()) return;
  ph.result.className = `ph-result l-${d.score.level}`; ph.result.innerHTML = resultCard(d);
  animate(ph.result, { opacity: [0, 1], translateY: [40, 0], scale: [0.9, 1], duration: 700, ease: 'outBack(1.6)' });
  await wait(4200);
}
let demoRunToken = 0;
async function demoLoop() {
  const run = ++demoRunToken;
  while (demoOn && run === demoRunToken) { await playOnce(run); demoRun++; }
}
async function loadDemo() {
  await Promise.all(DEMO.map(async (id) => { try { details.set(id, await api(`/api/sites/${id}`)); } catch { /* offline: demo shows the flow without data */ } }));
  if (calm) {   // a still frame: the answer, no motion
    const d = details.get(DEMO[0]); ph.home.style.opacity = 0; ph.app.style.opacity = 1; ph.app.style.transform = 'none';
    ph.typed.textContent = DEMO[0]; ph.scan.forEach((li) => { li.style.opacity = 1; li.classList.add('ok'); });
    if (d) { ph.result.className = `ph-result l-${d.score.level}`; ph.result.innerHTML = resultCard(d); ph.result.style.opacity = 1; ph.result.style.transform = 'none'; }
    return;
  }
  new IntersectionObserver(([e]) => { const was = demoOn; demoOn = e.isIntersecting; if (demoOn && !was) demoLoop(); }, { threshold: 0.35 }).observe(ph.stage);
}

// ---------- counters ----------
function countUp(el, instant = false) {
  if (el.dataset.done && !instant) return; el.dataset.done = '1';
  const end = +el.dataset.count, pre = el.dataset.prefix || '', suf = el.dataset.suffix || '';
  const show = (v) => { el.textContent = el.dataset.text && v >= end ? t(el.dataset.text) : pre + num(v) + suf; };
  if (calm || instant || !end) { show(end); return; }
  const o = { v: 0 };
  animate(o, { v: end, duration: 1800, ease: 'outExpo', onUpdate: () => show(Math.round(o.v)) });
}
const cio = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { countUp(e.target); cio.unobserve(e.target); } }), { threshold: 0.6 });
$$('[data-count]').forEach((el) => cio.observe(el));

// river through "how it works": draws itself when it scrolls into view
const hp = $('#how-path');
if (hp) {
  const L = hp.getTotalLength(); hp.style.strokeDasharray = L; hp.style.strokeDashoffset = calm ? 0 : L;
  new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); if (!calm) animate(hp, { strokeDashoffset: [L, 0], duration: 2200, ease: 'inOutQuart' }); } }, { threshold: 0.4 }).observe(hp);
}

// ---------- basins (illustrated) and live metrics ----------
const BASINS = [
  { key: 'Wouri', title: 'Wouri & Douala', tag: 'Littoral', desc: 'Estuary city of millions: tidal flooding, dense informal settlements and industrial discharges.' },
  { key: 'Sanaga', title: 'Sanaga', tag: 'Centre · West · East', desc: "Cameroon's longest river and its hydropower backbone, from the western highlands to Edéa." },
  { key: 'Nyong', title: 'Nyong & Yaoundé', tag: 'Centre', desc: "Forest rivers feeding the capital's fast-growing neighbourhoods." },
  { key: 'Benue', title: 'Benue', tag: 'Adamawa · North', desc: 'Savannah river and the Lagdo reservoir, shared by farms, fisheries and towns.' },
  { key: 'Lake Chad', title: 'Lake Chad basin', tag: 'Far North', desc: 'Sahel rivers and a shrinking lake, where drought and cholera meet.' },
  { key: 'other', title: 'Coast & highlands', tag: 'South · South-West · North-West', desc: 'Coastal springs, the Lobé at Kribi and the Mezam in Bamenda.' },
];
function drawBasins() {
  const box = $('#l-basins'); if (!box) return;
  if (!sites.length) { box.innerHTML = `<p class="empty">${t('Pilot data is not built yet. Run scripts/build_cameroon_demo.py.')}</p>`; return; }
  const known = new Set(BASINS.map((b) => b.key));
  box.innerHTML = BASINS.map((b) => {
    const pts = sites.filter((s) => (b.key === 'other' ? !known.has(s.basin) : s.basin === b.key));
    return `<article class="basin l-box reveal"><span class="basin-art">${scene(b.key)}<span class="count">${pts.length} ${esc(t('water points'))}</span></span><span class="basin-tag">${esc(b.tag)}</span>
      <h3>${esc(t(b.title))}</h3><p>${esc(t(b.desc))}</p>
      <ul class="pts">${pts.map((s) => `<li><span>${esc(s.city)} · <span class="hint">${esc(s.id)}</span></span>${levelBadge(s.public_level || s.level)}</li>`).join('')}</ul></article>`;
  }).join('');
}
function drawMetrics() {
  const box = $('#l-metrics'); if (!box || !summary) return;
  const cv = summary.model?.water_quality?.cv_by_location || {};
  const m = [
    [num(summary.summary?.sites), t('pilot water points')],
    [num(summary.summary?.population_covered), t('people live in the pilot towns (GeoNames)')],
    [cv.alkalinity_mg_l ? num(cv.alkalinity_mg_l.r2_log, 2) : '–', t('R² alkalinity on unseen rivers (log scale)')],
    [summary.sources ? `${num(summary.sources.ok)}/${num(summary.sources.calls)}` : '–', t('live public-data calls answered in the last refresh')],
  ];
  box.innerHTML = m.map(([b, s]) => `<div class="metric l-box reveal"><b>${b}</b><span>${esc(s)}</span></div>`).join('');
  $('#demo-note').textContent = summary.disclaimer ? `${t('Note')}: ${t(summary.disclaimer)}` : '';
}
async function planet() {   // live numbers on the "Explore the planet" card
  const box = $('#pl-live'); if (!box) return;
  try {
    const w = await api('/api/live/world');
    box.innerHTML = [[num(Object.keys(w.water_basic || {}).length), t('countries with live water-access data')], [num(w.floods.length), t('flood alerts active now')],
      [num(w.train_sites.length), t('rivers the AI learned from')]].map(([b, l]) => `<li><b>${b}</b><span>${esc(l)}</span></li>`).join('');
  } catch { box.innerHTML = ''; }
}
async function load() {
  try { [sites, summary] = await Promise.all([api('/api/sites'), api('/api/summary')]); } catch { sites = []; }
  sites.sort((a, b) => a.score - b.score);
  drawBasins(); drawMetrics(); startTicker(); loadDemo(); planet();
}
onLang(() => {
  splitTitle(false); drawBasins(); drawMetrics(); planet(); drawTicker(false); drawIcons();
  $$('[data-count][data-done]').forEach((el) => countUp(el, true));
  if (river) river.setDark(isDark());
});
load();
